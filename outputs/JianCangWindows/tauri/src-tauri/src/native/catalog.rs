// On-disk compatibility with library.json, jiancang-local.json and the Apple
// directory-sync register log. Only projected records reach the renderer.
use super::{now, read_json, sha256, write_json};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

mod eagle;
mod local;
mod studio;
pub(crate) mod sync;
#[cfg(test)]
mod tests;

type R<T> = Result<T, String>;
const INVALID: &str = "素材库记录格式不正确，请先检查原件和索引。";
const STALE: &str = "素材库内容已变化，请刷新后重试。";
const UNSAFE: &str = "文件位于素材库外或路径已变化。";
const LIMIT: &str = "素材库超过本机安全读取上限。";
const LOCAL_BYTES: u64 = 256 * 1024 * 1024;
const MANIFEST: &str = "jiancang-local.json";
fn ids(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn arg(args: &[Value], idx: usize) -> &Value {
    args.get(idx).unwrap_or(&Value::Null)
}
fn id() -> String {
    Uuid::new_v4().to_string()
}
fn uuid(v: &str) -> bool {
    v.len() == 36 && Uuid::parse_str(v).is_ok()
}
fn hash(v: &str) -> bool {
    v.len() == 64
        && v.as_bytes()
            .iter()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn err(e: std::io::Error) -> String {
    format!("无法访问素材库文件（{e}）")
}
fn millis() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn date(ms: i64) -> Value {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|stamp| json!(stamp.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)))
        .unwrap_or(Value::Null)
}
fn childname(part: &str) -> bool {
    !part.is_empty() && !part.contains(['/', '\\', ':', '\0']) && !part.ends_with(['.', ' '])
}
fn checked_dir(path: &Path) -> R<PathBuf> {
    if !path.is_absolute() || !fs::symlink_metadata(path).map_err(err)?.is_dir() {
        return Err(UNSAFE.into());
    }
    Ok(path.to_path_buf())
}
fn inside(root: &Path, file: &Path, dir: bool) -> R<()> {
    let rel = file.strip_prefix(root).map_err(|_| UNSAFE)?;
    let mut cur = root.to_path_buf();
    checked_dir(root)?;
    for part in rel.components() {
        let std::path::Component::Normal(name) = part else {
            return Err(UNSAFE.into());
        };
        cur.push(name);
        let meta = fs::symlink_metadata(&cur).map_err(err)?;
        if meta.is_symlink()
            || (cur == file && (if dir { !meta.is_dir() } else { !meta.is_file() }))
        {
            return Err(UNSAFE.into());
        }
    }
    if !file
        .canonicalize()
        .map_err(err)?
        .starts_with(root.canonicalize().map_err(err)?)
    {
        return Err(UNSAFE.into());
    }
    Ok(())
}
fn folder(base: &Path, name: &str) -> R<PathBuf> {
    if !childname(name) {
        return Err(UNSAFE.into());
    }
    checked_dir(base)?;
    let path = base.join(name);
    if let Err(e) = fs::create_dir(&path) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(err(e));
        }
    }
    inside(base, &path, true)?;
    Ok(path)
}
fn load_json(root: &Path, p: &Path, limit: u64) -> R<Value> {
    inside(root, p, false)?;
    let mut data = vec![];
    fs::File::open(p)
        .map_err(err)?
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(err)?;
    if data.len() as u64 > limit {
        return Err(LIMIT.into());
    }
    serde_json::from_slice(data.strip_prefix(&[239, 187, 191]).unwrap_or(&data))
        .map_err(|_| INVALID.into())
}
fn stage(root: &Path, mut f: impl FnMut(&mut fs::File) -> R<()>) -> R<PathBuf> {
    checked_dir(root)?;
    let path = root.join(format!(".materialshelf-publish-{}", id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(err)?;
    let result = f(&mut file).and_then(|_| file.sync_all().map_err(err));
    drop(file);
    if let Err(e) = result {
        let _ = fs::remove_file(&path);
        return Err(e);
    }
    Ok(path)
}
fn publish(temp: &Path, path: &Path) -> R<()> {
    // Windows' rename replaces a destination, so use an immutable hard link
    // on NTFS/APFS. On Windows use MoveFile without replacement when needed.
    let result = fs::hard_link(temp, path);
    #[cfg(windows)]
    let result = result.or_else(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            return Err(e);
        }
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn MoveFileW(src: *const u16, dst: *const u16) -> i32;
        }
        let wide = |p: &Path| {
            p.as_os_str()
                .encode_wide()
                .chain(Some(0))
                .collect::<Vec<_>>()
        };
        let (a, b) = (wide(temp), wide(path));
        if unsafe { MoveFileW(a.as_ptr(), b.as_ptr()) } != 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    });
    let _ = fs::remove_file(temp);
    result.map_err(err)
}
fn save(root: &Path, name: &str, data: &Value, replace: bool) -> R<()> {
    if !childname(name) {
        return Err(UNSAFE.into());
    }
    let stage = stage(root, |file| {
        let mut writer = std::io::BufWriter::with_capacity(128 * 1024, &mut *file);
        serde_json::to_writer(&mut writer, data).map_err(|_| INVALID.to_string())?;
        writer.flush().map_err(err)?;
        drop(writer);
        if name == MANIFEST && file.metadata().map_err(err)?.len() > LOCAL_BYTES {
            return Err(LIMIT.into());
        }
        Ok(())
    })?;
    let target = root.join(name);
    if replace {
        let r = fs::rename(&stage, &target).map_err(err);
        if r.is_err() {
            let _ = fs::remove_file(stage);
        }
        r
    } else {
        publish(&stage, &target)
    }
}
fn digest_file(path: &Path, mut copy: Option<&mut fs::File>) -> R<(String, u64)> {
    let mut file = fs::File::open(path).map_err(err)?;
    let mut h = Sha256::new();
    let before = file.metadata().map_err(err)?;
    if !before.is_file() || before.len() > 16 * 1024 * 1024 * 1024 {
        return Err(LIMIT.into());
    }
    let mut bytes = 0;
    let mut buf = vec![0; 256 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(err)?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        if bytes > before.len() {
            return Err(STALE.into());
        }
        h.update(&buf[..n]);
        if let Some(dest) = copy.as_mut() {
            dest.write_all(&buf[..n]).map_err(err)?
        }
    }
    if bytes != before.len()
        || before.modified().ok() != file.metadata().map_err(err)?.modified().ok()
    {
        return Err(STALE.into());
    }
    Ok((format!("{:x}", h.finalize()), bytes))
}
fn purge_stamp(p: &Path) -> Option<String> {
    let m = p.symlink_metadata().ok()?;
    if !m.is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!(
            "{}:{}:{}:{}:{}",
            m.dev(),
            m.ino(),
            m.len(),
            m.mtime() as i128 * 1_000_000_000 + m.mtime_nsec() as i128,
            m.ctime() as i128 * 1_000_000_000 + m.ctime_nsec() as i128
        ))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Some(format!(
            "-1:-1:{}:{}:{}",
            m.len(),
            m.last_write_time(),
            m.creation_time()
        ))
    }
}
pub(super) fn media_stamp(p: &Path) -> Option<String> {
    purge_stamp(p)
}
fn media_kind(ext: &str) -> &'static str {
    for (kind,extensions) in [("image","jpg jpeg jpe jfif png gif webp heic heif avif bmp tiff tif ico svg psd psb ai eps raw dng cr2 cr3 nef arw orf raf livp"),("video","mp4 m4v mov webm ogv avi mkv wmv flv mpg mpeg mts m2ts 3gp"),("audio","mp3 m4a wav aiff aif ogg flac aac ape opus wma mid midi"),("pdf","pdf"),("link","url webloc website webpage")]{if extensions.split_whitespace().any(|e|e==ext){return kind}}
    "document"
}
#[derive(Default)]
struct Snapshot {
    log_cache: HashMap<PathBuf, (String, std::sync::Arc<sync::Op>)>,
    library: Value,
    originals: HashMap<String, PathBuf>,
    previews: HashMap<String, PathBuf>,
    candidates: HashMap<String, Vec<PathBuf>>,
    indexes: HashMap<String, usize>,
    rev: String,
    verified: std::sync::Mutex<HashMap<String, String>>,
}
impl Snapshot {
    fn prepare(&mut self) {
        let local = self.library["kind"] == "local";
        if let Some(assets) = self.library["assets"].as_array_mut() {
            assets.sort_by(|a, b| {
                s(&b["importedAt"])
                    .cmp(s(&a["importedAt"]))
                    .then_with(|| s(&a["id"]).cmp(s(&b["id"])))
            });
            for (i, a) in assets.iter_mut().enumerate() {
                let id = s(&a["id"]).to_owned();
                self.indexes.insert(id.clone(), i);
                let file = self.originals.get(&id);
                a["available"] = json!(file.is_some());
                a["thumbnailAvailable"] = json!(
                    self.previews.contains_key(&id)
                        || file.is_some()
                            && matches!(s(&a["kind"]), "image" | "video" | "audio" | "pdf")
                );
                a["mediaRevision"] = json!(file
                    .or_else(|| self.previews.get(&id))
                    .and_then(|p| media_stamp(p)));
                if local {
                    // Never rescan the originals on gallery load, or reuse a
                    // digest after a file changed outside of the application.
                    if let Some(fields) = a.as_object_mut() {
                        fields.remove("sha256");
                        if let Some(record) = fields.remove("contentDigest") {
                            if a["mediaRevision"].is_string()
                                && record["stamp"] == a["mediaRevision"]
                                && hash(s(&record["sha256"]))
                            {
                                a["sha256"] = record["sha256"].clone();
                            }
                        }
                    }
                }
            }
        }
        self.rev = sha256(self.library.to_string().as_bytes());
    }
}
pub struct Catalog {
    profile: PathBuf,
    registry: Value,
    current: HashMap<String, Snapshot>,
    errors: HashMap<String, String>,
    blocked: HashMap<String, String>,
    message: Value,
}
impl Catalog {
    pub fn profile(&self) -> &Path {
        &self.profile
    }
    pub fn open(profile: &Path) -> R<Self> {
        fs::create_dir_all(profile).map_err(err)?;
        let path = profile.join("library.json");
        let mut registry = if path.try_exists().map_err(err)? {
            load_json(profile, &path, 4 * 1024 * 1024)?
        } else {
            json!({"version":1,"entries":[],"selectedId":null})
        };
        if registry["version"] != 1 && registry["libraryId"].is_string() {
            let lib = &registry["libraryId"];
            let root = registry.get("root").unwrap_or(&registry["libraryRoot"]);
            registry = json!({"version":1,"selectedId":lib,"entries":[{"root":root,"name":"见藏","libraryId":lib,"id":lib,"kind":"jiancang"}]});
        }
        if registry["version"] != 1
            || !registry["entries"].is_array()
            || ids(&registry["entries"]).len() > 128
        {
            return Err(INVALID.into());
        }
        let mut this = Self {
            profile: profile.to_owned(),
            registry,
            current: HashMap::new(),
            errors: HashMap::new(),
            blocked: HashMap::new(),
            message: Value::Null,
        };
        for entry in this.entries().to_vec() {
            if entry["kind"] == "jiancang" && entry["syncWritable"] == true {
                let _ = this.resume(&entry);
            }
        }
        this.refresh_all();
        Ok(this)
    }
    fn resume(&mut self, e: &Value) -> R<bool> {
        let k = s(&e["id"]);
        if self.entries().iter().any(|v| {
            v["id"] != e["id"] && v["libraryId"] == e["libraryId"] && v["syncWritable"] == true
        }) {
            return Err("同一个库有多个写入位置，无法自动恢复。".into());
        }
        match sync::resume(&self.profile, e) {
            Ok(changed) => {
                self.blocked.remove(k);
                Ok(changed)
            }
            Err(error) => {
                self.blocked.insert(k.into(), error.clone());
                Err(error)
            }
        }
    }
    fn selected(&self, id: &str) -> String {
        if id.is_empty() {
            s(&self.registry["selectedId"]).into()
        } else {
            id.into()
        }
    }
    pub fn entry(&self, id: &str) -> R<&Value> {
        let id = self.selected(id);
        ids(&self.registry["entries"])
            .iter()
            .find(|e| e["id"] == id)
            .ok_or_else(|| "素材库已移除，请重新添加。".into())
    }
    pub fn root(&self, id: &str) -> R<PathBuf> {
        checked_dir(Path::new(s(&self.entry(id)?["root"])))
    }
    fn get(&self, id: &str) -> R<&Snapshot> {
        let id = self.selected(id);
        self.current
            .get(&id)
            .ok_or_else(|| self.errors.get(&id).cloned().unwrap_or(STALE.into()))
    }
    pub fn asset(&self, registration: &str, id: &str) -> R<Value> {
        let snap = self.get(registration)?;
        let i = snap.indexes.get(id).ok_or(STALE)?;
        Ok(snap.library["assets"][*i].clone())
    }
    pub fn assets(&self, registration: &str) -> &[Value] {
        self.get(registration)
            .ok()
            .map(|snap| ids(&snap.library["assets"]))
            .unwrap_or_default()
    }
    pub fn original_candidates(&self, registration: &str, id: &str) -> Vec<PathBuf> {
        let Ok(root) = self.root(registration) else {
            return vec![];
        };
        let Ok(snap) = self.get(registration) else {
            return vec![];
        };
        let mut result = vec![];
        for p in snap
            .originals
            .get(id)
            .into_iter()
            .chain(snap.candidates.get(id).into_iter().flatten())
        {
            if !result.contains(p) && inside(&root, p, false).is_ok() {
                result.push(p.clone())
            }
        }
        result
    }
    pub fn cheap_original(&self, registration: &str, id: &str) -> R<PathBuf> {
        let p = self
            .get(registration)?
            .originals
            .get(id)
            .ok_or("原件暂不可用，请刷新或取回云端原件。")?;
        inside(&self.root(registration)?, p, false)?;
        Ok(p.clone())
    }
    pub fn original(&self, registration: &str, id: &str) -> R<PathBuf> {
        let snap = self.get(registration)?;
        let asset = &snap.library["assets"][*snap.indexes.get(id).ok_or(STALE)?];
        for p in self.original_candidates(registration, id) {
            if p.metadata().ok().map(|m| m.len()) != asset["byteCount"].as_u64() {
                continue;
            }
            if snap.library["kind"] == "jiancang" {
                let Some(mark) = media_stamp(&p) else {
                    continue;
                };
                let stamp = format!("{}:{mark}", p.display());
                if snap.verified.lock().map_err(|_| STALE)?.get(id) != Some(&stamp) {
                    if !digest_file(&p, None).is_ok_and(|(hash, _)| hash == id)
                        || media_stamp(&p).as_ref() != Some(&mark)
                    {
                        continue;
                    }
                    snap.verified
                        .lock()
                        .map_err(|_| STALE)?
                        .insert(id.to_owned(), stamp);
                }
            }
            return Ok(p);
        }
        Err("原件暂不可用或校验失败，请刷新并检查同步状态。".into())
    }
    pub fn preview(&self, registration: &str, id: &str) -> Option<PathBuf> {
        let p = self.get(registration).ok()?.previews.get(id)?;
        inside(&self.root(registration).ok()?, p, false).ok()?;
        Some(p.clone())
    }
    pub fn thumbnail(&self, registration: &str, id: &str) -> R<PathBuf> {
        self.preview(registration, id)
            .map(Ok)
            .unwrap_or_else(|| self.original(registration, id))
    }
    pub fn snapshot_revision(&self, registration: &str) -> Option<&str> {
        self.get(registration).ok().map(|snap| snap.rev.as_str())
    }
    pub fn collections(&self, registration: &str) -> &[Value] {
        self.get(registration)
            .ok()
            .map(|snap| ids(&snap.library["collections"]))
            .unwrap_or_default()
    }
    pub fn entries(&self) -> &[Value] {
        ids(&self.registry["entries"])
    }
    pub fn revision(&self) -> String {
        let list: Vec<_> = self
            .entries()
            .iter()
            .map(|e| self.current.get(s(&e["id"])).map(|c| c.rev.as_str()))
            .collect();
        sha256(
            json!([self.registry, list, self.message, self.errors, self.blocked])
                .to_string()
                .as_bytes(),
        )
    }
    pub fn state(&self) -> Value {
        self.view(&Value::Null)
    }
    fn view(&self, opt: &Value) -> Value {
        let rev = self.revision();
        let compact = opt["compact"] == true;
        if compact && opt["knownRevision"] == rev {
            return json!({"notModified":true});
        }
        let mut libraries = vec![];
        let mut catalogs = vec![];
        for e in self.entries() {
            let k = s(&e["id"]);
            let mut row = e.clone();
            if let Some(c) = self.current.get(k) {
                row["name"] = c.library["directoryName"].clone();
                row["status"] = json!("available");
                row["format"] = c.library["format"].clone();
                row["syncLogIncomplete"] = c.library["logIncomplete"].clone();
                if compact
                    && ids(&opt["catalogVersions"])
                        .iter()
                        .any(|v| v[0] == k && v[1] == c.rev && v[2] == c.library["syncConflicts"])
                {
                    catalogs.push(json!({"libraryId":k,"revision":c.rev,"conflicts":c.library["syncConflicts"],"reused":true}));
                } else {
                    catalogs.push(json!({"libraryId":k,"library":c.library,"revision":c.rev}));
                }
            } else {
                row["status"] = json!("unavailable");
                row["message"] = json!(self.errors.get(k));
            }
            if row["kind"] == "eagle" {
                row["eagleWritable"] = json!(e["eagleWritable"] == true);
            }
            if row["kind"] == "jiancang" {
                row["syncWritable"] = json!(e["syncWritable"] == true);
                row["writeStatus"] = sync::status(&self.profile, e, self.current.get(k));
                if let Some(reason) = self.blocked.get(k) {
                    row["writeStatus"]["error"] = json!(reason);
                    row["writeStatus"]["pending"] = Value::Null;
                }
            }
            libraries.push(row)
        }
        let active = self.get("").ok();
        let mut value = json!({"activeLibraryId":active.map(|_|&self.registry["selectedId"]),"libraries":libraries,"catalogs":catalogs,"message":self.message,"libraryOpening":null,"libraryRevision":rev});
        if !compact {
            value["library"] = active.map(|v| v.library.clone()).unwrap_or_default()
        }
        value
    }
    fn save_registry(&mut self, r: Value) -> R<()> {
        if ids(&r["entries"]).len() > 128 || r.to_string().len() > 4 * 1024 * 1024 {
            return Err(LIMIT.into());
        }
        write_json(&self.profile.join("library.json"), &r)?;
        self.registry = r;
        self.message = Value::Null;
        Ok(())
    }
    fn load(root: &Path, kind: &str) -> R<Snapshot> {
        Self::load_cached(root, kind, None)
    }
    fn load_cached(root: &Path, kind: &str, previous: Option<&Snapshot>) -> R<Snapshot> {
        checked_dir(root)?;
        let mut snap = match kind {
            "local" => local::load(root)?,
            "jiancang" => sync::load(root, previous)?,
            "eagle" => eagle::load(root)?,
            "" if root.join(MANIFEST).exists() => local::load(root)?,
            "" if root.join("metadata.json").exists() => eagle::load(root)?,
            "" => sync::load(root, previous)?,
            _ => return Err(INVALID.into()),
        };
        snap.prepare();
        Ok(snap)
    }
    fn refresh(&mut self, key: &str) -> R<()> {
        let k = self.selected(key);
        let entry = self.entry(&k)?.clone();
        match Self::load_cached(
            Path::new(s(&entry["root"])),
            s(&entry["kind"]),
            self.current.get(&k),
        )
        .and_then(|snap| {
            if snap.library["libraryId"] == entry["libraryId"] {
                Ok(snap)
            } else {
                Err("这个文件夹包含另一份素材库，请重新定位。".into())
            }
        }) {
            Ok(mut snap) => {
                if snap.library["logIncomplete"] == true {
                    if let Some(old) = self
                        .current
                        .get_mut(&k)
                        .filter(|c| c.library["logIncomplete"] != true)
                    {
                        old.library["syncRead"] = snap.library["syncRead"].take();
                        old.library["logIncomplete"] = json!(true);
                        old.prepare();
                        self.message = json!("同步记录尚未到齐，暂时显示上次完整的素材库。");
                        return Ok(());
                    }
                }
                self.errors.remove(&k);
                self.current.insert(k, snap);
                Ok(())
            }
            Err(e) => {
                self.current.remove(&k);
                self.errors.insert(k, e.clone());
                Err(e)
            }
        }
    }
    fn refresh_all(&mut self) {
        self.message = Value::Null;
        for e in self.entries().to_owned() {
            let _ = self.refresh(s(&e["id"]));
        }
    }
    fn register(&mut self, dir: &Path, kind: &str, replacing: Option<&str>) -> R<()> {
        let snap = Self::load(dir, kind)?;
        let lib = &snap.library;
        let location = self
            .entries()
            .iter()
            .find(|e| Path::new(s(&e["root"])).canonicalize().ok() == dir.canonicalize().ok());
        let key = if let Some(k) = replacing {
            let prev = self.entry(k)?;
            if prev["kind"] != lib["kind"]
                || prev["libraryId"] != lib["libraryId"]
                    && !(prev["kind"] == "eagle" && prev["pathIndependentIdentity"] == false)
                || location.is_some_and(|e| e["id"] != k)
            {
                return Err(STALE.into());
            }
            k.into()
        } else {
            location.map(|e| s(&e["id"]).to_owned()).unwrap_or_else(id)
        };
        let mut r = self.registry.clone();
        let mut row = json!({"id":key,"name":lib["directoryName"],"root":dir,"kind":lib["kind"],"libraryId":lib["libraryId"],"pathIndependentIdentity":lib["pathIndependentIdentity"]!=false});
        if let Some(prev) = self
            .entries()
            .iter()
            .find(|e| e["id"] == key && e["libraryId"] == lib["libraryId"])
        {
            if prev["kind"] == "jiancang" && prev["syncWritable"] == true {
                row["syncWritable"] = json!(true)
            }
            if prev["kind"] == "eagle"
                && prev["eagleWritable"] == true
                && prev["root"] == row["root"]
            {
                row["eagleWritable"] = json!(true)
            }
        }
        let list = r["entries"].as_array_mut().ok_or(INVALID)?;
        if let Some(item) = list.iter_mut().find(|e| e["id"] == key) {
            *item = row
        } else {
            list.push(row)
        }
        r["selectedId"] = json!(key);
        self.save_registry(r)?;
        self.errors.remove(&key);
        self.current.insert(key.clone(), snap);
        if self.entry(&key)?["syncWritable"] == true
            && self.resume(&self.entry(&key)?.clone()).unwrap_or(false)
        {
            self.refresh(&key)?;
        }
        Ok(())
    }
    fn writable(&self, reg: &str) -> R<()> {
        let e = self.entry(reg)?;
        let c = self.get(reg)?;
        if let Some(reason) = self.blocked.get(s(&e["id"])) {
            return Err(reason.clone());
        }
        match s(&e["kind"]) {
            "local" => Ok(()),
            "eagle" if e["eagleWritable"] == true => Ok(()),
            "jiancang"
                if e["syncWritable"] == true
                    && c.library["format"] == 6
                    && c.library["logIncomplete"] != true =>
            {
                if self.entries().iter().any(|peer| {
                    peer["id"] != e["id"]
                        && peer["libraryId"] == e["libraryId"]
                        && peer["syncWritable"] == true
                }) {
                    return Err("同步库已在其他位置启用写入。".into());
                }
                Ok(())
            }
            _ => Err("请先检查同步记录并开启素材库写入权限。".into()),
        }
    }
    #[cfg(test)]
    pub fn import(&mut self, reg: &str, collection: Option<&str>, path: &Path) -> R<Value> {
        self.import_with(reg, collection, path, &Value::Null)
    }
    pub fn import_with(
        &mut self,
        reg: &str,
        collection: Option<&str>,
        path: &Path,
        metadata: &Value,
    ) -> R<Value> {
        self.import_with_receipt(reg, collection, path, metadata)
            .map(|(asset, _)| asset)
    }
    // Determine insertion in the same write transaction, before a concurrent
    // library refresh can make a new item look like a duplicate.
    pub fn import_with_receipt(
        &mut self,
        reg: &str,
        collection: Option<&str>,
        path: &Path,
        metadata: &Value,
    ) -> R<(Value, bool)> {
        self.writable(reg)?;
        let mut info = if metadata.is_object() {
            metadata.clone()
        } else {
            json!({})
        };
        if !info["filename"].is_string() {
            info["filename"] = json!(path.file_name().and_then(|p| p.to_str()).ok_or(UNSAFE)?)
        }
        super::smart::apply_rules(self, reg, &mut info)?;
        let metadata = &info;
        let collection = collection.or_else(|| arg(ids(&info["collectionIds"]), 0).as_str());
        let root = self.root(reg)?;
        let entry = self.entry(reg)?;
        if !path.is_absolute() || !path.symlink_metadata().map_err(err)?.is_file() {
            return Err(UNSAFE.into());
        }
        let (asset, added) = match s(&entry["kind"]) {
            "local" => local::import(&root, entry, collection, path, metadata)?,
            "jiancang" => sync::import(
                &self.profile,
                &root,
                entry,
                self.get(reg)?,
                collection,
                path,
                metadata,
            )?,
            _ => return Err("不能将素材直接写入 Eagle 库。".into()),
        };
        self.refresh(reg)?;
        Ok((self.asset(reg, &asset)?, added))
    }
    pub fn mutate(&mut self, reg: &str, cmd: &Value) -> R<Value> {
        self.writable(reg)?;
        let root = self.root(reg)?;
        let entry = self.entry(reg)?;
        let snap = self.get(reg)?;
        let mut result = match s(&entry["kind"]) {
            "local" => local::mutate(&root, entry, snap, cmd)?,
            "jiancang" => sync::mutate(&self.profile, &root, entry, snap, cmd)?,
            "eagle" => eagle::mutate(&root, snap, cmd)?,
            _ => return Err(INVALID.into()),
        };
        result["ok"] = json!(true);
        if cmd["action"] != "organizationHistory" {
            if !s(&cmd["action"]).starts_with("plan") {
                self.refresh(reg)?;
            }
            result["state"] = self.state();
        }
        Ok(result)
    }
    pub fn handle(&mut self, name: &str, args: &[Value]) -> R<Value> {
        let a = arg(args, 0);
        let b = arg(args, 1);
        let k = s(a);
        let field = if name.starts_with("eagle:") {
            "eagleWritable"
        } else {
            "syncWritable"
        };
        match name {
            "library:state" => return Ok(self.view(a)),
            "library:choose" | "library:relocate" => {
                let replacing = (name == "library:relocate").then_some(k);
                let kind = if replacing.is_some() {
                    s(&self.entry(k)?["kind"])
                } else {
                    k
                }
                .to_owned();
                if let Err(e) = self.register(Path::new(s(b)), &kind, replacing) {
                    self.message = json!(e)
                }
            }
            "library:cancel-open" => self.message = Value::Null,
            "library:switch" => {
                self.entry(k)?;
                if self.get(k).is_err() {
                    self.refresh(k)?
                }
                let mut r = self.registry.clone();
                r["selectedId"] = a.clone();
                self.save_registry(r)?;
            }
            "library:refresh" => {
                self.message = Value::Null;
                if self.entry(k).is_ok() {
                    if let Err(e) = self.refresh(k) {
                        self.message = json!(e)
                    }
                }
            }
            "library:refresh-all" => self.refresh_all(),
            "library:remove" => {
                self.entry(k)?;
                let mut r = self.registry.clone();
                r["entries"]
                    .as_array_mut()
                    .ok_or(INVALID)?
                    .retain(|e| e["id"] != k);
                if r["selectedId"] == k {
                    r["selectedId"] = r["entries"][0]["id"].clone()
                }
                self.save_registry(r)?;
                self.current.remove(k);
                self.errors.remove(k);
            }
            "library:reveal-path" | "library:reveal-open-path" => return Ok(json!(self.root(k)?)),
            "library:reveal-reading-path" => {
                let snap = self.get(k)?;
                if b != &snap.rev {
                    return Err(STALE.into());
                }
                let idx = arg(args, 2).as_u64().ok_or(STALE)? as usize;
                let p = self.root(k)?.join(s(
                    &snap.library["readingIssues"]["entries"][idx]["directory"]
                ));
                inside(&self.root(k)?, &p, true)?;
                return Ok(json!(p));
            }
            "local:create" => {
                let parent = checked_dir(Path::new(s(b)))?;
                let canonical = parent.canonicalize().map_err(err)?;
                if canonical.starts_with(self.profile.canonicalize().map_err(err)?)
                    || self.entries().iter().any(|e| {
                        Path::new(s(&e["root"]))
                            .canonicalize()
                            .is_ok_and(|r| canonical.starts_with(r))
                    })
                    || parent
                        .ancestors()
                        .any(|p| p.join(MANIFEST).exists() || p.join("library.json").exists())
                {
                    return Err("请选择现有素材库以外的文件夹。".into());
                }
                let dir = local::create(&parent, k)?;
                self.register(&dir, "local", None)?;
            }
            "local:mutate" => return self.mutate(k, b),
            "eagle:configure-write" | "sync:configure-write" => {
                let kind = if field == "eagleWritable" {
                    "eagle"
                } else {
                    "jiancang"
                };
                if self.entry(k)?["kind"] != kind || !b.is_boolean() {
                    return Err(INVALID.into());
                }
                if b == true {
                    self.refresh(k)?;
                    if kind == "eagle" {
                        eagle::check(&self.root(k)?)?
                    } else if self.get(k)?.library["format"] != 6
                        || self.entries().iter().any(|e| {
                            e["id"] != k
                                && e["libraryId"] == self.entry(k).unwrap()["libraryId"]
                                && e["syncWritable"] == true
                        })
                    {
                        return Err("同步库未升级至格式 6 或已有其他可写连接。".into());
                    }
                }
                let mut r = self.registry.clone();
                r["entries"]
                    .as_array_mut()
                    .ok_or(INVALID)?
                    .iter_mut()
                    .find(|e| e["id"] == k)
                    .ok_or(STALE)?[field] = b.clone();
                self.save_registry(r)?;
                if kind == "jiancang"
                    && b == true
                    && self.resume(&self.entry(k)?.clone()).unwrap_or(false)
                {
                    self.refresh(k)?;
                }
                return Ok(json!({"ok":true,"enabled":b,"state":self.state()}));
            }
            "eagle:edit" => {
                self.writable(k)?;
                eagle::edit(
                    &self.root(k)?,
                    self.get(k)?,
                    s(b),
                    arg(args, 2),
                    arg(args, 3),
                )?;
                self.refresh(k)?;
                return Ok(json!({"ok":true,"state":self.state()}));
            }
            "studio:list" | "studio:write" => {
                if name == "studio:write" {
                    self.writable(k)?;
                }
                let e = self.entry(k)?;
                if e["kind"] != "jiancang" || self.get(k)?.library["format"] != 6 {
                    return Err(INVALID.into());
                }
                if b == "video-note" {
                    let asset = self.asset(k, s(arg(args, 2)))?;
                    if asset["kind"] != "video"
                        || name == "studio:write" && asset["trashed"] == true
                    {
                        return Err(STALE.into());
                    }
                }
                return studio::command(&self.profile, &self.root(k)?, e, name, args);
            }
            _ if name.starts_with("sync:") || name.starts_with("sync-conflicts:") => {
                if self.entry(k)?["kind"] != "jiancang" {
                    return Err(INVALID.into());
                }
                if name == "sync:retry-write" {
                    let entry = self.entry(k)?.clone();
                    if entry["syncWritable"] != true {
                        return Err(INVALID.into());
                    }
                    self.resume(&entry)?;
                    self.refresh(k)?;
                    return Ok(json!({"ok":true,"pending":0,"state":self.state()}));
                }
                if matches!(
                    name,
                    "sync-conflicts:resolve" | "sync-conflicts:resolve-batch"
                ) {
                    self.writable(k)?
                }
                if name == "sync:check-originals" {
                    self.refresh(k)?;
                    let root = self.root(k)?;
                    let key = self.selected(k);
                    let audit = sync::audit(&root, self.current.get_mut(&key).ok_or(STALE)?)?;
                    return Ok(json!({"ok":true,"state":self.state(),"audit":audit}));
                }
                let mut result =
                    sync::command(&self.profile, &self.root(k)?, self.entry(k)?, name, b)?;
                if name == "sync:latest-record-path" || name == "sync-conflicts:list" {
                    return Ok(result);
                }
                self.refresh(k)?;
                result["state"] = self.state();
                return Ok(result);
            }
            _ => return Err("不支持的素材库操作。".into()),
        }
        Ok(self.state())
    }
}

// Compare only directory stamps in the common case. Rebuild on a worker and
// swap the result only if the registration and previous snapshot still match.
// A periodic full pass notices in-place Eagle edits and cloud hydration.
fn watch_stamp(entry: &Value) -> String {
    let base = Path::new(s(&entry["root"]));
    let mut marks = BTreeMap::new();
    let mut note = |path: PathBuf| {
        if let Ok(m) = path.symlink_metadata() {
            marks.insert(path, (m.len(), m.modified().ok()));
        }
    };
    note(base.to_owned());
    match s(&entry["kind"]) {
        "local" => {
            note(base.join(MANIFEST));
            note(base.join("originals"));
        }
        "eagle" => {
            note(base.join("metadata.json"));
            note(base.join("images"));
        }
        "jiancang" => {
            for item in [
                "library.json",
                "blobs",
                "blobs/.locations",
                "blobs/.incoming",
                "blobs/.studio/v1/previews",
                "changes",
            ] {
                note(base.join(item))
            }
            let dir = base.join("changes");
            if inside(base, &dir, true).is_ok() {
                if let Ok(entries) = fs::read_dir(dir) {
                    for e in entries.flatten().take(512) {
                        note(e.path());
                    }
                }
            }
        }
        _ => {}
    }
    sha256(format!("{marks:?}").as_bytes())
}
pub fn start(ctx: &super::Context) {
    let ctx = ctx.clone();
    std::thread::spawn(move || {
        let mut prior = HashMap::<String, String>::new();
        let mut tick = 0u64;
        loop {
            for _ in 0..18 {
                if ctx.stopped() {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(200))
            }
            tick = tick.wrapping_add(1);
            let entries = match ctx.library() {
                Ok(c) => c.entries().to_vec(),
                Err(_) => break,
            };
            prior.retain(|k, _| entries.iter().any(|e| e["id"] == *k));
            for e in entries {
                if ctx.stopped() {
                    return;
                }
                let key = s(&e["id"]);
                let root = Path::new(s(&e["root"]));
                if e["kind"] == "local"
                    && (!prior.contains_key(key) || tick % 1000 == 0)
                    && ctx.get("intake-ready") == true
                {
                    let Ok(mut c) = ctx.library() else { return };
                    if c.entry(key) == Ok(&e)
                        && !c.errors.contains_key(key)
                        && c.current.get(key).is_some_and(|snap| {
                            local::maintain_trash(root, &e, snap, chrono::Utc::now())
                                .unwrap_or(false)
                        })
                    {
                        let _ = c.refresh(key);
                    }
                }
                let stamp = watch_stamp(&e);
                let rev = match ctx.library() {
                    Ok(c) => c.snapshot_revision(key).map(str::to_owned),
                    Err(_) => return,
                };
                if tick % 20 != 0 && prior.get(key) == Some(&stamp) && rev.is_some() {
                    continue;
                }
                let fresh = Catalog::load(root, s(&e["kind"]));
                let Ok(mut c) = ctx.library() else { return };
                if c.entry(key) != Ok(&e) || c.snapshot_revision(key) != rev.as_deref() {
                    continue;
                }
                match fresh {
                    Ok(mut next) if next.library["libraryId"] == e["libraryId"] => {
                        if next.library["logIncomplete"] == true && c.current.contains_key(key) {
                            if let Some(old) = c.current.get_mut(key) {
                                old.library["syncRead"] = next.library["syncRead"].take();
                                old.library["logIncomplete"] = json!(true);
                                old.prepare();
                            }
                            continue;
                        }
                        prior.insert(key.to_owned(), stamp);
                        c.errors.remove(key);
                        if Some(next.rev.as_str()) != rev.as_deref() {
                            c.current.insert(key.to_owned(), next);
                        }
                    }
                    Ok(_) => {
                        c.current.remove(key);
                        c.errors.insert(key.to_owned(), STALE.into());
                    }
                    Err(error) => {
                        if !root.is_dir() {
                            c.current.remove(key);
                            c.errors.insert(key.to_owned(), error);
                        }
                    }
                }
            }
        }
    });
}
