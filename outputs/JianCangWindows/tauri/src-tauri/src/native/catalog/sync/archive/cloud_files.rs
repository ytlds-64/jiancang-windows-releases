//! Fail closed: Cloud Files must recognize this *handle* as an in-sync,
//! hydrated iCloud placeholder. No pin-state changes, shell commands or
//! delete fallback. Hold a share-none handle across hashing and dehydration.
use super::*;
use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
use windows_sys::Win32::Storage::CloudFilters::*;

fn provider(file: &fs::File) -> bool {
    let mut info = CF_SYNC_ROOT_PROVIDER_INFO::default();
    let result = unsafe {
        CfGetSyncRootInfoByHandle(
            file.as_raw_handle(),
            CF_SYNC_ROOT_INFO_PROVIDER,
            (&mut info as *mut CF_SYNC_ROOT_PROVIDER_INFO).cast(),
            size_of::<CF_SYNC_ROOT_PROVIDER_INFO>() as u32,
            std::ptr::null_mut(),
        )
    };
    if result != 0 {
        return false;
    }
    let end = info
        .ProviderName
        .iter()
        .position(|c| *c == 0)
        .unwrap_or(info.ProviderName.len());
    let name = String::from_utf16_lossy(&info.ProviderName[..end])
        .trim()
        .to_lowercase();
    matches!(
        name.as_str(),
        "icloud"
            | "icloud drive"
            | "apple icloud"
            | "apple icloud drive"
            | "icloud 云盘"
            | "icloud 雲碟"
    )
}

fn placeholder(file: &fs::File) -> Option<CF_PLACEHOLDER_STANDARD_INFO> {
    // Variable-length FileIdentity follows the fixed fields. Give it room and
    // ensure the scratch buffer meets the alignment of the Windows structure.
    let mut data = [0u64; 1024];
    let mut len = 0;
    let hr = unsafe {
        CfGetPlaceholderInfo(
            file.as_raw_handle(),
            CF_PLACEHOLDER_INFO_STANDARD,
            data.as_mut_ptr().cast(),
            size_of_val(&data) as u32,
            &mut len,
        )
    };
    if hr != 0 || (len as usize) < std::mem::offset_of!(CF_PLACEHOLDER_STANDARD_INFO, FileIdentity)
    {
        return None;
    }
    Some(unsafe { data.as_ptr().cast::<CF_PLACEHOLDER_STANDARD_INFO>().read() })
}
fn safe(info: &CF_PLACEHOLDER_STANDARD_INFO) -> bool {
    info.InSyncState == CF_IN_SYNC_STATE_IN_SYNC
        && info.ModifiedDataSize == 0
        && matches!(
            info.PinState,
            CF_PIN_STATE_UNPINNED | CF_PIN_STATE_UNSPECIFIED
        )
        && info.FileIdentityLength > 0
        && info.OnDiskDataSize > 0
}

pub(super) struct SourceCopy {
    path: PathBuf,
    file_id: i64,
    root_id: i64,
}

impl SourceCopy {
    pub(super) fn capture(path: &Path, file: &fs::File) -> Option<Self> {
        let info = placeholder(file)?;
        if !safe(&info) || !provider(file) {
            return None;
        }
        Some(Self {
            path: path.to_owned(),
            file_id: info.FileId,
            root_id: info.SyncRootFileId,
        })
    }
    pub(super) fn release(&self, ctx: &Context, root: &Path, key: &str, size: u64) -> R<bool> {
        let path = &self.path;
        if size == 0 || !local_copy(path) || inside(root, path, false).is_err() {
            return Ok(false);
        }
        let Ok(mut file) = fs::OpenOptions::new().read(true).share_mode(0).open(path) else {
            return Ok(false);
        };
        let unchanged = |info: CF_PLACEHOLDER_STANDARD_INFO| {
            safe(&info) && info.FileId == self.file_id && info.SyncRootFileId == self.root_id
        };
        if !provider(&file) || !placeholder(&file).is_some_and(unchanged) {
            return Ok(false);
        }
        if check_bytes(ctx, &mut file, key, size, |_| Ok(())).is_err() {
            checkpoint(ctx)?;
            return Ok(false);
        }
        checkpoint(ctx)?;
        if !placeholder(&file).is_some_and(unchanged) {
            return Ok(false);
        }
        let hr = unsafe {
            CfDehydratePlaceholder(
                file.as_raw_handle(),
                0,
                -1,
                CF_DEHYDRATE_FLAG_NONE,
                std::ptr::null_mut(),
            )
        };
        Ok(hr == 0 && placeholder(&file).is_some_and(|info| info.OnDiskDataSize == 0))
    }
}
