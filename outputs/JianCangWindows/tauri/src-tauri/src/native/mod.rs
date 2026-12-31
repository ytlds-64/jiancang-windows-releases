// Shared by the Tauri host and the headless integration harness.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
};
mod capture;
pub mod catalog;
mod clipboard;
mod cloud;
mod intake;
mod legacy;
pub mod media;
mod projects;
#[path = "../../../compute/src/similarity.rs"]
pub mod similarity;
pub mod smart;
mod update;

pub type Answer = Result<Value, String>;
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
pub fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
pub fn string(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
pub fn arg(a: &[Value], i: usize) -> &Value {
    a.get(i).unwrap_or(&Value::Null)
}
pub fn read_json(path: &Path) -> Answer {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let n = f.metadata().map_err(|e| e.to_string())?.len();
    if n > 256 * 1024 * 1024 {
        return Err("数据文件过大，请检查素材库。".into());
    }
    let mut bytes = Vec::with_capacity(n as usize);
    std::io::Read::read_to_end(&mut f, &mut bytes).map_err(|e| e.to_string())?;
    serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes))
        .map_err(|e| e.to_string())
}
pub fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let parent = path.parent().ok_or("保存位置无效")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    {
        let mut writer = std::io::BufWriter::new(temp.as_file_mut());
        serde_json::to_writer(&mut writer, value).map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())?;
    }
    temp.write_all(b"\n")
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let err = "路径超出素材库或无效。";
    if rel.is_empty()
        || rel.contains([':', '\0'])
        || rel.starts_with(['/', '\\'])
        || rel
            .split(['/', '\\'])
            .any(|p| p.trim_end_matches(' ').is_empty() || p.ends_with(['.', ' ']))
    {
        return Err(err.into());
    }
    let mut path = root.to_path_buf();
    for part in Path::new(&rel.replace('\\', "/")).components() {
        let Component::Normal(name) = part else {
            return Err(err.into());
        };
        path.push(name);
        match fs::symlink_metadata(&path) {
            Ok(m) if m.file_type().is_symlink() => return Err(err.into()),
            #[cfg(windows)]
            Ok(m)
                if m.is_dir()
                    && std::os::windows::fs::MetadataExt::file_attributes(&m) & 0x400 != 0
                    && !fs::canonicalize(&path)
                        .ok()
                        .zip(fs::canonicalize(root).ok())
                        .is_some_and(|(p, r)| p.starts_with(r)) =>
            {
                return Err(err.into())
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    Ok(path)
}
#[derive(Clone)]
pub struct Context {
    pub root: PathBuf,
    pub profile: PathBuf,
    pub installed: bool,
    pub production: bool,
    pub downloads: PathBuf,
    pub catalog: Arc<Mutex<catalog::Catalog>>,
    pub cache: Arc<Mutex<HashMap<String, Value>>>,
    pub(crate) visual_ranks: Arc<Mutex<smart::RankCache>>,
    pub stopping: Arc<AtomicBool>,
    pub version: String,
    pub intake_lock: Arc<Mutex<()>>,
    pub capture_lock: Arc<Mutex<()>>,
    pub cloud_lock: Arc<Mutex<()>>,
    archive_session: Arc<Mutex<catalog::sync::archive::Session>>,
    archive_lock: Arc<Mutex<()>>,
    archive_cancel: Arc<AtomicBool>,
    pub update_lock: Arc<Mutex<()>>,
}
impl Context {
    pub fn open(
        root: &Path,
        profile: &Path,
        installed: bool,
        downloads: Option<&Path>,
    ) -> Result<Self, String> {
        fs::create_dir_all(profile).map_err(|e| e.to_string())?;
        let production = read_json(&root.join("release-mode.json"))
            .ok()
            .is_some_and(|v| v["production"] == true);
        if installed && production {
            legacy::migrate(profile)?;
        }
        let catalog = catalog::Catalog::open(profile)?;
        let ctx = Self {
            root: root.into(),
            profile: profile.into(),
            downloads: downloads.unwrap_or(profile).into(),
            installed,
            production,
            version: env!("CARGO_PKG_VERSION").into(),
            catalog: Arc::new(Mutex::new(catalog)),
            cache: Default::default(),
            visual_ranks: Default::default(),
            stopping: Default::default(),
            intake_lock: Default::default(),
            capture_lock: Default::default(),
            cloud_lock: Default::default(),
            archive_session: Default::default(),
            archive_lock: Default::default(),
            archive_cancel: Default::default(),
            update_lock: Default::default(),
        };
        Ok(ctx)
    }
    pub fn start(&self) {
        catalog::start(self);
        update::start(self);
        media::start(self);
        intake::start(self);
        cloud::start(self);
        catalog::sync::archive::start(self);
        projects::start(self);
        capture::start(self);
    }
    pub fn library(&self) -> Result<MutexGuard<'_, catalog::Catalog>, String> {
        self.catalog
            .lock()
            .map_err(|_| "素材库已暂停写入，请重新打开见藏。".to_owned())
    }
    pub fn get(&self, k: &str) -> Value {
        self.cache
            .lock()
            .ok()
            .and_then(|v| v.get(k).cloned())
            .unwrap_or_default()
    }
    pub fn set(&self, k: &str, v: Value) {
        if let Ok(mut m) = self.cache.lock() {
            m.insert(k.into(), v);
        }
    }
    pub fn take(&self, k: &str) -> Value {
        self.cache
            .lock()
            .ok()
            .and_then(|mut v| v.remove(k))
            .unwrap_or_default()
    }
    pub fn stopped(&self) -> bool {
        self.stopping.load(Ordering::Acquire)
    }
    pub fn close(&self) {
        self.stopping.store(true, Ordering::Release)
    }
    pub fn call(&self, name: &str, a: &[Value]) -> Answer {
        if name.len() > 64 || a.len() > 16 || self.stopped() {
            return Err("未能处理操作，请重试。".into());
        }
        match name {
            "desktop:status" => {
                let update = update::status(self, arg(a, 0) == true)?;
                let rev = self.library()?.revision();
                let mut value = capture::handle(self, "browser-capture:worker-state", &[])?;
                value["libraryRevision"] = json!(rev);
                value["nasArchive"] = self.get("nas-archive-progress");
                for k in [
                    "inboxRevision",
                    "suggestionsRevision",
                    "searchRevision",
                    "duplicates",
                    "cloudRevisions",
                ] {
                    value[k] = self.get(k)
                }
                value["update"] = update;
                Ok(value)
            }
            "storage:offline-projects" | "sync-preview:backfill" => projects::handle(self, name, a),
            "presets:import-legacy" => legacy::presets(self),
            "asset:reference-info" => {
                let reg = string(arg(a, 1));
                let id = string(arg(a, 0));
                let l = self.library()?;
                let asset = l.asset(reg, id)?;
                if asset["kind"] != "image" && asset["extension"] != "livp" {
                    return Err("参考窗可打开图片。".into());
                }
                Ok(
                    json!({"assetId":id,"registrationId":reg,"name":asset["name"],"originalAvailable":l.original(reg,id).is_ok()}),
                )
            }
            "sync:configure-write" if arg(a, 1) == true => {
                let _guard = self.archive_lock.lock().map_err(|_| "归档状态暂不可用。")?;
                let mut catalog = self.library()?;
                let entry = catalog.entry(string(arg(a, 0)))?;
                catalog::sync::archive::check_write(self, entry)?;
                catalog.handle(name, a)
            }
            _ => match name.split(':').next().unwrap_or("") {
                "nas-archive" => catalog::sync::archive::handle(self, name, a),
                "library" | "local" | "eagle" | "sync" | "sync-conflicts" | "studio" => {
                    self.library()?.handle(name, a)
                }
                "browser-capture" => capture::handle(self, name, a),
                "inbox" | "local-import" => intake::handle(self, name, a),
                "storage" | "cloud-originals" | "sync-preview" | "offline-web" => {
                    cloud::handle(self, name, a)
                }
                "windows-update" => update::handle(self, name, a),
                "suggestion" | "natural-search" | "visual" | "curation" | "duplicates" | "edit" => {
                    smart::handle(self, name, a)
                }
                "asset" | "assets" | "file-transfer" | "poster" | "video-trim" | "board"
                | "image-conversion" | "local-backup" | "structured-export" => {
                    media::handle(self, name, a)
                }
                _ => Err(format!("无法识别操作 {name}")),
            },
        }
    }
}
