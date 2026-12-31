// Local to a running client. No persistent trust and no changes to either library.
use super::*;
use std::time::Instant;

#[derive(Default)]
pub(crate) struct Session {
    route: (String, String),
    generation: String,
    proofs: HashMap<String, Proof>,
    issues: Vec<Issue>,
    by_reason: HashMap<&'static str, Vec<usize>>,
}
struct Proof {
    path: PathBuf,
    stamp: Option<Stamp>,
    checked: Instant,
    at: i64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Issue {
    id: String,
    name: String,
    reason: &'static str,
    last_confirmed: Option<i64>,
    has_file: bool,
    #[serde(skip)]
    path: Option<PathBuf>,
}
#[derive(PartialEq, Eq)]
struct Stamp {
    volume: u64,
    object: u128,
    change: i128,
    size: u64,
    modified: std::time::SystemTime,
}

fn stamp(file: &fs::File) -> Option<Stamp> {
    let meta = file.metadata().ok()?;
    #[cfg(unix)]
    let (volume, object, change) = {
        use std::os::unix::fs::MetadataExt;
        (
            meta.dev(),
            meta.ino() as u128,
            meta.ctime() as i128 * 1_000_000_000 + meta.ctime_nsec() as i128,
        )
    };
    #[cfg(windows)]
    let (volume, object, change) = {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::*;
        let mut info = FILE_ID_INFO::default();
        let mut basic = FILE_BASIC_INFO::default();
        // Both structures are fixed-size Win32 outputs for the same open handle.
        unsafe {
            if GetFileInformationByHandleEx(
                file.as_raw_handle(),
                FileIdInfo,
                (&mut info as *mut FILE_ID_INFO).cast(),
                std::mem::size_of_val(&info) as u32,
            ) == 0
                || GetFileInformationByHandleEx(
                    file.as_raw_handle(),
                    FileBasicInfo,
                    (&mut basic as *mut FILE_BASIC_INFO).cast(),
                    std::mem::size_of_val(&basic) as u32,
                ) == 0
            {
                return None;
            }
        }
        (
            info.VolumeSerialNumber,
            u128::from_le_bytes(info.FileId.Identifier),
            basic.ChangeTime as i128,
        )
    };
    if volume == 0 || object == 0 || change <= 0 || !meta.is_file() {
        return None;
    }
    Some(Stamp {
        volume,
        object,
        change,
        size: meta.len(),
        modified: meta.modified().ok()?,
    })
}

fn session(ctx: &Context) -> std::sync::MutexGuard<'_, Session> {
    ctx.archive_session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}
pub(super) fn clear(ctx: &Context) {
    *session(ctx) = Session::default();
}
pub(super) fn begin(ctx: &Context, plan: &Plan, p: &mut Progress, source: &Store) {
    let mut state = session(ctx);
    let route = (plan.source_id.clone(), plan.target_id.clone());
    if state.route != route {
        state.proofs.clear();
        state.route = route;
    }
    state.proofs.retain(|k, _| source.assets.contains_key(k));
    state.issues.clear();
    state.by_reason.clear();
    state.generation = id();
    p.generation = state.generation.clone();
}

// Only used to count existing copies. New copies and any release always
// require a full digest on the held destination handle.
pub(super) fn verify(
    ctx: &Context,
    root: &Path,
    path: &Path,
    key: &str,
    size: u64,
    allow_reuse: bool,
) -> R<(fs::File, bool)> {
    let mut file = open_copy(root, path)?;
    let before = stamp(&file);
    if allow_reuse
        && before.as_ref().is_some_and(|v| v.size == size)
        && session(ctx).proofs.get(key).is_some_and(|proof| {
            proof.path == path
                && proof.stamp == before
                && proof.checked.elapsed() < Duration::from_secs(900)
        })
    {
        return Ok((file, true));
    }
    check_bytes(ctx, &mut file, key, size, |_| Ok(()))?;
    let after = stamp(&file);
    if before != after {
        return Err(STALE.into());
    }
    session(ctx).proofs.insert(
        key.into(),
        Proof {
            path: path.into(),
            stamp: after,
            checked: Instant::now(),
            at: millis(),
        },
    );
    Ok((file, false))
}

pub(super) fn issue(
    ctx: &Context,
    p: &mut Progress,
    source: &Store,
    key: &str,
    reason: &'static str,
    path: Option<&PathBuf>,
) {
    let mut state = session(ctx);
    let last_confirmed = state.proofs.get_mut(key).map(|proof| {
        proof.stamp = None;
        proof.at
    });
    let name = s(&source.data["assets"][key]["name"])
        .chars()
        .take(180)
        .collect();
    let index = state.issues.len();
    state.by_reason.entry(reason).or_default().push(index);
    state.issues.push(Issue {
        id: key.into(),
        name,
        reason,
        last_confirmed,
        has_file: path.is_some(),
        path: path.cloned(),
    });
    p.pending += 1;
}
pub(super) fn page(ctx: &Context, input: &Value) -> Value {
    let state = session(ctx);
    let reason = s(&input["reason"]);
    let indices = state
        .by_reason
        .get(reason)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let total = if reason.is_empty() {
        state.issues.len()
    } else {
        indices.len()
    };
    let offset = input["offset"]
        .as_u64()
        .unwrap_or_default()
        .min(total as u64) as usize;
    let rows: Vec<_> = (offset..(offset + 24).min(total))
        .map(|i| &state.issues[if reason.is_empty() { i } else { indices[i] }])
        .collect();
    let counts: HashMap<_, _> = state.by_reason.iter().map(|(k, v)| (*k, v.len())).collect();
    json!({"generation":state.generation,"total":total,"rows":rows,"counts":counts})
}

// Never accept an arbitrary path from the renderer.
pub(super) fn location(ctx: &Context, plan: &Plan, input: &Value) -> R<Value> {
    let item = {
        let state = session(ctx);
        if state.generation != s(&input["generation"])
            || state.route.0 != plan.source_id
            || state.route.1 != plan.target_id
        {
            return Err(WRONG.into());
        }
        state
            .issues
            .iter()
            .find(|v| v.id == s(&input["id"]))
            .cloned()
            .ok_or(STALE)?
    };
    let (path, expected) = if item.reason.starts_with("target") {
        (&plan.target, &plan.target_id)
    } else {
        (&plan.source, &plan.source_id)
    };
    let root = canonical(Path::new(path))?;
    inspect(&root, Some(expected))?;
    if let Some(path) = item.path.filter(|path| inside(&root, path, false).is_ok()) {
        return Ok(json!({"path":path,"file":true}));
    }
    Ok(json!({"path":root,"file":false}))
}
