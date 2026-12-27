//! Offline project membership is derived from the catalog. Only files pinned
//! by this profile, with matching file identity, may have a pin removed.
use super::{arg, read_json, safe_join, string as s, write_json, Answer, Context};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
const RECORDS: &str = "offline-projects-v1.json";
const JOBS: &str = "cloud-preview-backfill-v1.json";
const ERR: &str = "本机离线记录无法读取，已保留现有副本。";
const MISSING: &str = "未找到原件，请检查同步文件夹";
const STALE: &str = "原件路径或素材库已变化，请刷新";
const RETAIN: &str = "无法设置离线标记，请检查云盘支持情况";
const SIZE: &str = "原件大小与记录不符，请检查同步进度";
const READ: &str = "无法读取，请检查文件夹权限";
const PLACEHOLDER: &str = "云端原件尚未下载完成，请检查网络和云盘登录状态";
const NOT_LOCAL: u32 = 0x441000;
const PINNED: u32 = 0x80000;
const CLOUD: u32 = 0x400 | PINNED | 0x100000 | NOT_LOCAL;
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn count(v: &Value) -> u64 {
    v.as_u64().unwrap_or_default()
}
fn key_ok(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn inc(v: &mut Value, k: &str, by: u64) {
    v[k] = json!(count(&v[k]).saturating_add(by))
}
fn load(c: &Context, name: &str, fallback: Value) -> Answer {
    let path = safe_join(&c.profile, name)?;
    if !path.try_exists().map_err(|_| ERR)? {
        return Ok(fallback);
    }
    read_json(&path).map_err(|_| ERR.to_string())
}
fn persist(c: &Context, name: &str, v: &Value) -> Result<(), String> {
    write_json(&safe_join(&c.profile, name)?, v)
}
fn pairs(v: &Value) -> Result<BTreeMap<String, Value>, String> {
    let mut result = BTreeMap::new();
    for pair in v.as_array().ok_or(ERR)? {
        if list(pair).len() != 2 || !pair[0].is_string() {
            return Err(ERR.into());
        }
        result.insert(s(&pair[0]).to_owned(), pair[1].clone());
    }
    Ok(result)
}
type Records = BTreeMap<String, Value>;
struct Project {
    key: String,
    category: &'static str,
    title: String,
    library: String,
    refs: BTreeSet<String>,
    missing: u64,
}
fn project(key: Value, category: &'static str, title: &str, name: &str) -> Project {
    Project {
        key: key.to_string(),
        category,
        title: title.chars().take(80).collect(),
        library: name.into(),
        refs: Default::default(),
        missing: 0,
    }
}
fn rows(c: &Context, boards: &Value, pins: &Records) -> Result<(Vec<Project>, Records), String> {
    let mut rows = vec![];
    let mut items = Records::new();
    let mut live = HashMap::new();
    let mut catalog = c.library()?;
    let entries = catalog.entries().to_vec();
    for e in entries {
        if !matches!(s(&e["kind"]), "jiancang" | "eagle") {
            continue;
        }
        let r = s(&e["id"]);
        let lid = s(&e["libraryId"]);
        let name = s(&e["name"]);
        if catalog.snapshot_revision(r).is_none() {
            continue;
        }
        live.insert(r.to_owned(), lid.to_owned());
        let mut tree = HashMap::new();
        for folder in catalog.collections(r) {
            let id = s(&folder["id"]);
            tree.insert(id, (rows.len(), s(&folder["parentId"])));
            rows.push(project(
                json!([r, lid, "collection", id]),
                "集合",
                s(&folder["name"]),
                name,
            ));
        }
        for item in catalog.assets(r) {
            if item["trashed"] == true || item["kind"] == "link" {
                continue;
            }
            let key = json!([r, lid, item["id"]]).to_string();
            let mut seen = HashSet::new();
            for id in list(&item["collectionIds"]) {
                let mut next = s(id);
                while let Some((i, parent)) = tree.get(next) {
                    if !seen.insert(next) {
                        break;
                    }
                    rows[*i].refs.insert(key.clone());
                    next = parent;
                }
            }
            items.insert(key,json!({"name":item["name"],"available":item["available"],
                "byteCount":item["byteCount"],"cloud":item["originalHealth"] == "cloud",
                "preview":item["syncPreview"] == "present" || item["thumbnailAvailable"] == true}));
        }
        if e["kind"] != "jiancang" {
            continue;
        }
        for (kind, category) in [("shortlist", "选片清单"), ("board", "灵感板")] {
            let Ok(docs) = catalog.handle("studio:list", &[json!(r), json!(kind), Value::Null])
            else {
                continue;
            };
            for doc in list(&docs) {
                let Ok(payload) = serde_json::from_str::<Value>(s(&doc["payload"])) else {
                    continue;
                };
                if !payload["title"].is_string() || !payload["entries"].is_array() {
                    continue;
                }
                let mut row = project(
                    json!([r, lid, kind, doc["id"]]),
                    category,
                    s(&payload["title"]),
                    name,
                );
                for card in list(&payload["entries"]) {
                    let key = json!([r, lid, card["assetID"]]).to_string();
                    if items.contains_key(&key) {
                        row.refs.insert(key);
                    } else {
                        row.missing += 1
                    }
                }
                rows.push(row);
            }
        }
    }
    drop(catalog);
    for board in list(boards).iter().take(24) {
        let id = s(&board["id"]);
        if !(1..=128).contains(&id.len())
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || !board["name"].is_string()
            || !board["entries"].is_array()
        {
            continue;
        }
        let mut row = project(
            json!(["local-board", id]),
            "灵感板",
            s(&board["name"]),
            "本机",
        );
        for card in list(&board["entries"]).iter().take(80) {
            let r = s(&card["registrationId"]);
            let Some(lid) = live.get(r) else {
                row.missing += 1;
                continue;
            };
            let key = json!([r, lid, card["id"]]).to_string();
            if (!card["libraryId"].is_null() && card["libraryId"] != *lid)
                || !items.contains_key(&key)
            {
                row.missing += 1
            } else {
                row.refs.insert(key);
            }
        }
        rows.push(row);
    }
    for (key, title) in pins {
        if !rows.iter().any(|r| r.key == *key) {
            rows.push(Project {
                key: key.to_string(),
                category: "暂不可用",
                title: s(title).into(),
                library: "".into(),
                refs: Default::default(),
                missing: 1,
            })
        }
    }
    Ok((rows, items))
}
fn totals() -> Value {
    json!({"ready":0,"failed":0,"missing":0,"bytes":0,"needed":0,"total":0,"pending":0})
}
#[derive(Default)]
struct Offline {
    projects: Vec<Project>,
    items: Records,
    pins: Records,
    receipts: Records,
    checked: HashMap<String, String>,
    errors: Records,
    issue: String,
}
impl Offline {
    fn load(c: &Context, boards: &Value) -> Result<Self, String> {
        let saved = load(c, RECORDS, json!({"version":1,"pins":[],"receipts":[]}))?;
        if saved["version"] != 1 {
            return Err(ERR.into());
        }
        let pins = pairs(&saved["pins"])?;
        let receipts = pairs(&saved["receipts"])?;
        let (projects, items) = rows(c, boards, &pins)?;
        Ok(Self {
            projects,
            items,
            pins,
            receipts,
            ..Default::default()
        })
    }
    fn save(&self, c: &Context) -> Result<(), String> {
        let entries = |map: &Records| map.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>();
        persist(
            c,
            RECORDS,
            &json!({"version":1,"pins":entries(&self.pins),"receipts":entries(&self.receipts)}),
        )
    }
    fn active_keys(&self) -> BTreeSet<String> {
        self.projects.iter().filter(|p| self.pins.contains_key(&p.key))
            .flat_map(|p| p.refs.iter().cloned()).collect()
    }
    // A retry is scoped to a previous failure that still belongs to a pinned
    // project. Never accept a path or a new asset out of the request body.
    fn retry_keys(&self, key: Option<&str>) -> Result<BTreeSet<String>, String> {
        let mut keys = self.active_keys();
        keys.retain(|k| self.errors.contains_key(k) && key.is_none_or(|target| target == k));
        if keys.is_empty() {
            return Err("该项已处理或已移出离线项目，请重新检查。".into());
        }
        Ok(keys)
    }
    fn snapshot(&self, busy: bool) -> Value {
        let mut retained = totals();
        let mut issues = vec![];
        let mut seen = HashSet::new();
        let mut rows = vec![];
        for p in &self.projects {
            let active = self.pins.contains_key(&p.key);
            let mut row = json!({"key":p.key,"category":p.category,"title":p.title,"library":p.library,"missing":p.missing,"total":p.refs.len(),"ready":0,"failed":0,"bytes":0,"needed":0,"pending":0,"active":active});
            if active {
                inc(&mut retained, "missing", p.missing)
            }
            for k in &p.refs {
                let item = &self.items[k];
                let size = count(&item["byteCount"]);
                let error = self.errors.get(k);
                let ready = error.is_none() && self.checked.contains_key(k);
                let placeholder = !ready && (item["cloud"] == true || error.is_some_and(|e| e == PLACEHOLDER));
                let update = |v: &mut Value| {
                    inc(v, "bytes", size);
                    if error.is_some() {
                        inc(v, "failed", 1)
                    }
                    if ready {
                        inc(v, "ready", 1)
                    } else if placeholder || item["available"] != true {
                        if placeholder {
                            inc(v, "cloud", 1)
                        } else if item["preview"] == true {
                            inc(v, "previewOnly", 1)
                        }
                        inc(v, "needed", size);
                        inc(v, "pending", 1)
                    }
                };
                update(&mut row);
                if active && seen.insert(k) {
                    inc(&mut retained, "total", 1);
                    update(&mut retained);
                    if let Some(err) = error.filter(|_| issues.len() < 50) {
                        issues.push(json!({"key":k,"title":p.title,"name":item["name"],
                            "bytes":size,"cloud":placeholder,"reason":err}));
                    }
                }
            }
            rows.push(row);
        }
        json!({"ok":true,"rows":rows,"retained":retained,"issues":issues,"busy":busy,"progress":if busy{"正在检查离线项目"}else{""},"issue":self.issue,"copies":self.receipts.len()})
    }
    fn process(&mut self, c: &Context, release: bool, targets: Option<BTreeSet<String>>) -> Result<(), String> {
        if release && self.projects.iter().any(|p| self.pins.contains_key(&p.key) && p.missing != 0) {
            self.issue = "有离线项目尚未同步，已保留全部副本。".into();
            return Ok(());
        }
        let retry = targets.is_some();
        let keys = targets.unwrap_or_else(|| self.active_keys());
        let mut touched = HashSet::new();
        for (i, key) in keys.iter().enumerate() {
            if c.stopped() || c.get("offline-stop") == true {
                return Ok(());
            }
            if i % 8 == 0 {
                c.set(
                    "offline-progress",
                    json!(format!("正在核对 {} / {}", i + 1, keys.len())),
                )
            }
            match verify(c, key, release) {
                Ok((file, stamp, pinned, refresh)) => {
                    self.errors.remove(key);
                    if pinned {
                        self.receipts
                            .insert(key.clone(), json!({"file":file,"stamp":stamp}));
                        self.save(c)?;
                    }
                    if let Some(r) = refresh {
                        touched.insert(r);
                    }
                    if pinned && file.symlink_metadata().is_ok_and(|md| attributes(&md) & NOT_LOCAL != 0) {
                        self.errors.insert(key.clone(), json!(PLACEHOLDER));
                    } else {
                        self.checked.insert(key.clone(), stamp);
                    }
                }
                Err(e) => {
                    self.errors.insert(key.clone(), json!(e));
                }
            }
        }
        for r in touched {
            let _ = c.library()?.handle("library:refresh", &[json!(r)]);
        }
        if retry {
            let failed = keys.iter().filter(|k| self.errors.contains_key(*k)).count();
            self.issue = format!("重试完成，已核对 {} 项，仍有 {} 项失败。", keys.len() - failed, failed);
        }
        if !release {
            return Ok(());
        }
        if !self.errors.is_empty() {
            self.issue = "有离线项目尚未核验，已保留全部副本。".into();
            return Ok(());
        }
        let protected: HashSet<_> = self.checked.values().cloned().collect();
        for key in self.receipts.keys().cloned().collect::<Vec<_>>() {
            if c.stopped() || c.get("offline-stop") == true {
                return Ok(());
            }
            let entry = &self.receipts[&key];
            if keys.contains(&key) || protected.contains(s(&entry["stamp"])) {
                continue;
            }
            if release_one(c, &key, entry).is_ok() {
                self.receipts.remove(&key);
                self.save(c)?;
            } else {
                self.issue = "部分副本无法确认来源，已保留。".into()
            }
        }
        if self.issue.is_empty() {
            self.issue = "已取消闲置副本的离线标记。空间由 Windows 按需回收。".into()
        }
        Ok(())
    }
}
#[cfg(windows)]
fn attributes(md: &fs::Metadata) -> u32 {
    std::os::windows::fs::MetadataExt::file_attributes(md)
}
#[cfg(not(windows))]
fn attributes(_: &fs::Metadata) -> u32 {
    0
}
#[cfg(windows)]
fn pin(path: &Path, keep: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or(RETAIN)?;
    let file = path.to_str().ok_or(RETAIN)?;
    let expanded = file
        .strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{rest}"));
    let file = expanded
        .as_deref()
        .unwrap_or_else(|| file.strip_prefix(r"\\?\").unwrap_or(file));
    if file.contains(['?', '*']) || !Path::new(file).is_absolute() {
        return Err(RETAIN.into());
    }
    let mut cmd = std::process::Command::new(root.join("System32").join("attrib.exe"));
    if keep {
        cmd.args(["+P", "-U"]);
    } else {
        cmd.arg("-P");
    }
    let mut child = cmd
        .arg(file)
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|_| RETAIN)?;
    let start = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(None) if start.elapsed().as_secs() < 15 => {
                std::thread::sleep(Duration::from_millis(80))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(RETAIN.into());
            }
        }
    }
    if (attributes(&path.symlink_metadata().map_err(|_| RETAIN)?) & PINNED != 0) != keep {
        return Err(RETAIN.into());
    }
    Ok(())
}
#[cfg(not(windows))]
fn pin(_: &Path, _: bool) -> Result<(), String> {
    Err(RETAIN.into())
}
#[cfg(windows)]
fn stamp(file: &File) -> Result<String, String> {
    use std::{ffi::c_void, os::windows::io::AsRawHandle};
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(file: *mut c_void, details: *mut u32) -> i32;
    }
    // BY_HANDLE_FILE_INFORMATION is 13 DWORDs on 32- and 64-bit Windows.
    let mut details = [0u32; 13];
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), details.as_mut_ptr()) } == 0 {
        return Err(READ.into());
    }
    let combine = |h: u32, l: u32| (u64::from(h) << 32) | u64::from(l);
    let modified = (i128::from(combine(details[6], details[5])) - 116444736000000000i128) * 100;
    Ok(format!(
        "{}:{}:{}:{}",
        details[7],
        combine(details[11], details[12]),
        combine(details[8], details[9]),
        modified
    ))
}
#[cfg(unix)]
fn stamp(file: &File) -> Result<String, String> {
    use std::os::unix::fs::MetadataExt;
    let md = file.metadata().map_err(|_| READ)?;
    Ok(format!(
        "{}:{}:{}:{}",
        md.dev(),
        md.ino(),
        md.len(),
        i128::from(md.mtime()) * 1000000000 + i128::from(md.mtime_nsec())
    ))
}
struct Spec {
    path: PathBuf,
    id: String,
    registration: String,
    cloud: bool,
    size: u64,
}
fn resolve(c: &Context, key: &str) -> Result<Spec, String> {
    let key: Value = serde_json::from_str(key).map_err(|_| STALE)?;
    let (r, id) = (s(&key[0]), s(&key[2]));
    let guard = c.library()?;
    let e = guard.entry(r).map_err(|_| STALE)?;
    if e["libraryId"] != key[1] || !matches!(s(&e["kind"]), "jiancang" | "eagle") {
        return Err(STALE.into());
    }
    let path = guard.cheap_original(r, id).map_err(|_| MISSING)?;
    let cloud = e["kind"] == "jiancang";
    let dir = safe_join(&guard.root(r)?, if cloud { "blobs" } else { "images" })?;
    let canonical = path.canonicalize().map_err(|_| MISSING)?;
    if !canonical.starts_with(dir.canonicalize().map_err(|_| MISSING)?) {
        return Err(STALE.into());
    }
    let size = count(&guard.asset(r, id).map_err(|_| MISSING)?["byteCount"]);
    let md = path.symlink_metadata().map_err(|_| MISSING)?;
    if !md.is_file() || md.len() != size {
        return Err(SIZE.into());
    }
    Ok(Spec {
        path,
        id: id.into(),
        registration: r.into(),
        cloud,
        size,
    })
}
fn verify(
    c: &Context,
    key: &str,
    release: bool,
) -> Result<(PathBuf, String, bool, Option<String>), String> {
    let spec = resolve(c, key)?;
    let path = &spec.path;
    let flags = attributes(&path.symlink_metadata().map_err(|_| MISSING)?);
    if release && flags & NOT_LOCAL != 0 {
        return Err(MISSING.into());
    }
    let cloud = flags & NOT_LOCAL != 0;
    let read_error = if cloud { PLACEHOLDER } else { READ };
    if cloud {
        c.set("offline-progress", json!("正在请求云盘下载占位原件…"));
    }
    let mut file = File::open(path).map_err(|_| read_error)?;
    let fingerprint = stamp(&file)?;
    let cache = format!("offline-verified:{key}");
    if c.get(&cache) != fingerprint || flags & NOT_LOCAL != 0 {
        let mut hash = Sha256::new();
        let mut total = 0;
        let mut buf = vec![0; 512 * 1024];
        let mut last_progress = std::time::Instant::now();
        loop {
            if c.stopped() || c.get("offline-stop") == true {
                return Err("本次核对已中止。".into());
            }
            let n = file.read(&mut buf).map_err(|_| read_error)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if cloud && last_progress.elapsed() >= Duration::from_millis(300) {
                let percent = total.saturating_mul(100) / spec.size.max(1);
                c.set("offline-progress", json!(format!("正在下载并核对云端原件 {}%", percent.min(100))));
                last_progress = std::time::Instant::now();
            }
            if total > spec.size {
                return Err(SIZE.into());
            }
            if spec.cloud {
                hash.update(&buf[..n]);
            }
        }
        if total != spec.size {
            return Err(SIZE.into());
        }
        if spec.cloud && format!("{:x}", hash.finalize()) != spec.id {
            return Err("原件内容与记录不符，请核对源文件".into());
        }
        if fingerprint != stamp(&file)? || resolve(c, key)?.path != *path {
            return Err(STALE.into());
        }
        c.set(&cache, json!(fingerprint));
    }
    if cloud && flags & PINNED != 0 && attributes(&path.symlink_metadata().map_err(|_| MISSING)?) & NOT_LOCAL != 0 {
        return Err(PLACEHOLDER.into());
    }
    let pinned = !release
        && flags & CLOUD != 0
        && flags & PINNED == 0
        && attributes(&path.symlink_metadata().map_err(|_| MISSING)?) & PINNED == 0;
    if pinned {
        if stamp(&File::open(path).map_err(|_| READ)?)? != fingerprint {
            return Err(STALE.into());
        }
        pin(path, true)?
    }
    Ok((
        path.clone(),
        fingerprint,
        pinned,
        (flags & NOT_LOCAL != 0).then_some(spec.registration),
    ))
}
fn release_one(c: &Context, key: &str, receipt: &Value) -> Result<(), String> {
    let spec = resolve(c, key)?;
    if Path::new(s(&receipt["file"])).canonicalize().ok() != spec.path.canonicalize().ok() {
        return Err(STALE.into());
    }
    let attrs = attributes(&spec.path.symlink_metadata().map_err(|_| MISSING)?);
    if attrs & NOT_LOCAL != 0
        || stamp(&File::open(&spec.path).map_err(|_| READ)?)? != receipt["stamp"]
    {
        return Err(STALE.into());
    }
    if attrs & PINNED != 0 {
        pin(&spec.path, false)?
    }
    Ok(())
}
fn status(c: &Context) -> Value {
    let mut v = c.get("offline-status");
    if v.is_null() {
        v = Offline::default().snapshot(false)
    }
    let p = c.get("offline-progress");
    if v["busy"] == true && p.is_string() {
        v["progress"] = p
    }
    v
}
fn offline(c: &Context, action: &str, detail: &Value) -> Answer {
    static SERIAL: Mutex<()> = Mutex::new(());
    let _lock = SERIAL.lock().map_err(|_| ERR)?;
    if action == "status" {
        return Ok(status(c));
    }
    let retry = matches!(action, "retry" | "retry-failed");
    if !retry && !matches!(action, "refresh" | "tick" | "toggle" | "release") {
        return Err("未知离线操作。".into());
    }
    if status(c)["busy"] == true {
        if retry {
            return Err("正在核对离线项目，请稍后重试。".into());
        }
        if action != "toggle" {
            return Ok(status(c));
        }
        // A changing pin list must not race the receipt of an in-flight
        // Windows retention request. Finish that file before persisting it.
        c.set("offline-stop", json!(true));
        let since = std::time::Instant::now();
        while status(c)["busy"] == true {
            if c.stopped() || since.elapsed().as_secs() > 20 {
                return Err("离线项目正在同步，请稍后重试。".into());
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    }
    c.take("offline-stop");
    if action == "tick" && list(&load(c, RECORDS, json!({}))?["pins"]).is_empty() {
        return Ok(json!({"ok":true}));
    }
    let mut state = Offline::load(c, &detail["boards"])?;
    if action == "toggle" {
        let key = s(&detail["key"]);
        let row = state
            .projects
            .iter()
            .find(|row| row.key == key)
            .ok_or(STALE)?;
        if state.pins.remove(key).is_none() {
            state.pins.insert(key.into(), json!(row.title));
        }
        state.save(c)?;
    }
    let targets = if retry {
        let previous = c.get("offline-failures");
        for key in state.active_keys() {
            if let Some(error) = previous.get(&key).filter(|v| v.is_string()) {
                state.errors.insert(key, error.clone());
            } else if let Some(stamp) = c.get(&format!("offline-verified:{key}")).as_str() {
                if state.items[&key]["available"] == true && state.items[&key]["cloud"] != true {
                    state.checked.insert(key, stamp.into());
                }
            }
        }
        Some(state.retry_keys((action == "retry").then(|| s(&detail["key"])))?)
    } else {
        None
    };
    let release = action == "release";
    let result = state.snapshot(true);
    c.set("offline-status", result.clone());
    c.take("offline-progress");
    let ctx = c.clone();
    std::thread::spawn(move || {
        if state.process(&ctx, release, targets).is_err() {
            state.issue = "暂时无法完成离线检查，请稍后重试。".into()
        }
        ctx.set("offline-failures", json!(&state.errors));
        ctx.set("offline-status", state.snapshot(false));
    });
    Ok(result)
}

const PREVIEWS: &str = "blobs/.studio/v1/previews";
const UNAVAILABLE: &str = "请选择已开启写入的见藏同步库。";
const BUSY: &str = "预览补齐任务正在更新。";
static JOB_LOCK: Mutex<()> = Mutex::new(());
fn eligible(asset: &Value) -> bool {
    asset["trashed"] != true
        && key_ok(s(&asset["id"]))
        && matches!(s(&asset["kind"]), "image" | "video")
        && matches!(
            s(&asset["extension"]),
            "jpg"
                | "jpeg"
                | "png"
                | "gif"
                | "webp"
                | "avif"
                | "bmp"
                | "heic"
                | "heif"
                | "mp4"
                | "m4v"
                | "mov"
                | "webm"
                | "ogv"
                | "mkv"
                | "avi"
                | "mts"
                | "m2ts"
                | "ts"
                | "wmv"
                | "flv"
                | "mpeg"
                | "mpg"
                | "3gp"
        )
}
fn jpeg(bytes: &[u8]) -> bool {
    if bytes.len() > 1024 * 1024
        || !bytes.starts_with(&[255, 216])
        || !super::media::dimensions(bytes).is_some_and(|(w, h)| w <= 1024 && h <= 1024)
    {
        return false;
    }
    let mut at = 2;
    let mut scan = false;
    let mut saw = false;
    while at < bytes.len() {
        if scan {
            while at < bytes.len() && bytes[at] != 255 {
                at += 1
            }
        }
        if bytes.get(at) != Some(&255) {
            return false;
        }
        while bytes.get(at) == Some(&255) {
            at += 1
        }
        let Some(&code) = bytes.get(at) else {
            return false;
        };
        at += 1;
        if scan && (code == 0 || (208..=215).contains(&code)) {
            continue;
        }
        if code == 217 {
            return saw && at == bytes.len();
        }
        if code < 192 || (208..=216).contains(&code) || at + 2 > bytes.len() {
            return false;
        }
        let len = u16::from_be_bytes([bytes[at], bytes[at + 1]]) as usize;
        if len < 2 || at + len > bytes.len() {
            return false;
        }
        scan = code == 218;
        saw |= scan;
        at += len;
    }
    false
}
fn validate(c: &Context, r: &str, lid: &str) -> Result<PathBuf, String> {
    let guard = c.library()?;
    let entry = guard.entry(r)?;
    if entry["kind"] != "jiancang" || entry["syncWritable"] != true || entry["libraryId"] != lid {
        return Err(UNAVAILABLE.into());
    }
    let dir = guard.root(r)?;
    drop(guard);
    let header = read_json(&safe_join(&dir, "library.json")?)?;
    if header["version"] != 6 || !s(&header["libraryID"]).eq_ignore_ascii_case(lid) {
        return Err(UNAVAILABLE.into());
    }
    Ok(dir)
}
fn present(root: &Path, id: &str) -> Result<bool, String> {
    for rel in [
        format!("{PREVIEWS}/{id}.jpg"),
        format!("{PREVIEWS}/.{id}.jpg.icloud"),
    ] {
        let p = safe_join(root, &rel)?;
        if p.try_exists().map_err(|_| READ)? {
            if !p.is_file() {
                return Err(STALE.into());
            }
            return Ok(true);
        }
    }
    Ok(false)
}
fn publish(c: &Context, r: &str, lid: &str, id: &str, data: &[u8]) -> Result<&'static str, String> {
    if !key_ok(id) || !jpeg(data) || c.stopped() {
        return Err(STALE.into());
    }
    let root = validate(c, r, lid)?;
    if present(&root, id)? {
        return Ok("present");
    }
    let mut parent = root.clone();
    for part in PREVIEWS.split('/') {
        if parent.join(format!(".{part}.icloud")).exists() {
            return Err(STALE.into());
        }
        let child = safe_join(&parent, part)?;
        if !child.exists() && part != "blobs" {
            match fs::create_dir(&child) {
                Ok(_) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                _ => return Err(STALE.into()),
            }
        }
        if !child.is_dir()
            || !child
                .canonicalize()
                .is_ok_and(|p| root.canonicalize().is_ok_and(|base| p.starts_with(base)))
        {
            return Err(STALE.into());
        }
        parent = child;
    }
    let mut temp = tempfile::Builder::new()
        .prefix(".materialshelf-publish-")
        .tempfile_in(&parent)
        .map_err(|_| READ)?;
    temp.write_all(data).map_err(|_| READ)?;
    temp.as_file().sync_all().map_err(|_| READ)?;
    if validate(c, r, lid)? != root || !eligible(&c.library()?.asset(r, id)?) || c.stopped() {
        return Err(STALE.into());
    }
    if present(&root, id)? {
        return Ok("present");
    }
    match temp.persist_noclobber(safe_join(&root, &format!("{PREVIEWS}/{id}.jpg"))?) {
        Ok(_) => Ok("written"),
        Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => Ok("present"),
        _ => Err(READ.into()),
    }
}
pub(super) fn offer(c: &Context, r: &str, id: &str, bytes: &[u8]) {
    if !key_ok(id) || bytes.len() > 1024 * 1024 || !bytes.starts_with(&[255, 216]) {
        return;
    }
    let Ok(guard) = c.library() else { return };
    let Ok(entry) = guard.entry(r) else { return };
    if entry["kind"] != "jiancang"
        || entry["syncWritable"] != true
        || guard.preview(r, id).is_some()
        || !guard.asset(r, id).is_ok_and(|v| eligible(&v))
    {
        return;
    }
    let lid = s(&entry["libraryId"]).to_owned();
    drop(guard);
    type Item = (Context, String, String, String, Vec<u8>);
    static QUEUE: std::sync::OnceLock<std::sync::mpsc::SyncSender<Item>> =
        std::sync::OnceLock::new();
    let tx = QUEUE.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel::<Item>(32);
        std::thread::spawn(move || {
            while let Ok((c, r, lid, id, data)) = rx.recv() {
                let _ = publish(&c, &r, &lid, &id, &data);
            }
        });
        tx
    });
    let _ = tx.try_send((c.clone(), r.into(), lid, id.into(), bytes.to_vec()));
}
fn scheduled(c: &Context) -> Result<Vec<Value>, String> {
    let records = load(c, JOBS, json!([]))?;
    if !records.is_array() {
        return Err(BUSY.into());
    }
    Ok(list(&records)
        .iter()
        .filter(|v| {
            list(v).len() == 2
                && v[0].is_string()
                && v[1].is_object()
                && (v[1]["cursor"].is_null() || key_ok(s(&v[1]["cursor"])))
        })
        .take(128)
        .cloned()
        .collect())
}
fn backfill(c: &Context, action: &str, r: &str) -> Answer {
    let _guard = JOB_LOCK.lock().map_err(|_| BUSY)?;
    let mut records = scheduled(c)?;
    let e = c.library()?.entry(r)?.clone();
    let pos = records.iter().position(|item| item[0] == r);
    let mut job = pos
        .map(|p| records[p][1].clone())
        .filter(|j| j["libraryId"] == e["libraryId"])
        .unwrap_or_default();
    match action {
        "status" => {}
        "pause" | "start" => {
            if action == "start" {
                validate(c, r, s(&e["libraryId"]))?;
                if job.is_null() || job["finished"] == true {
                    job = json!({"libraryId":e["libraryId"],"active":true,"finished":false,"cursor":null,"checked":0,"written":0,"unavailable":0,"failed":0})
                }
            }
            if job.is_object() {
                job["active"] = json!(action == "start");
                if let Some(p) = pos {
                    records.remove(p);
                }
                if records.len() >= 128 {
                    records.remove(0);
                }
                records.push(json!([r, job]));
                persist(c, JOBS, &json!(records))?;
            }
        }
        _ => return Err("未知预览补齐操作。".into()),
    }
    Ok(json!({"ok":true,"job":job}))
}
fn next_batch(c: &Context) -> Result<(), String> {
    let (r, mut job) = {
        let _guard = JOB_LOCK.lock().map_err(|_| BUSY)?;
        let mut records = scheduled(c)?;
        let Some(pos) = records.iter().position(|v| v[1]["active"] == true) else {
            return Ok(());
        };
        let item = records.remove(pos);
        let r = s(&item[0]).to_owned();
        let job = item[1].clone();
        records.push(item);
        persist(c, JOBS, &json!(records))?;
        (r, job)
    };
    let lid = s(&job["libraryId"]).to_owned();
    let remaining = {
        let guard = c.library()?;
        if !guard.entry(&r).is_ok_and(|e| {
            e["libraryId"] == lid && e["kind"] == "jiancang" && e["syncWritable"] == true
        }) {
            None
        } else if guard.snapshot_revision(&r).is_none() {
            return Ok(());
        } else {
            let mut ids = guard
                .assets(&r)
                .iter()
                .filter(|v| eligible(v) && s(&v["id"]) > s(&job["cursor"]))
                .map(|v| s(&v["id"]))
                .collect::<Vec<_>>();
            ids.sort_unstable();
            Some(
                ids.into_iter()
                    .take(9)
                    .map(str::to_owned)
                    .collect::<Vec<_>>(),
            )
        }
    };
    let update = |job: &Value, cursor: &Value| -> Result<bool, String> {
        let _guard = JOB_LOCK.lock().map_err(|_| BUSY)?;
        let mut records = scheduled(c)?;
        let Some(record) = records.iter_mut().find(|v| {
            v[0] == r
                && v[1]["libraryId"] == lid
                && v[1]["active"] == true
                && v[1]["cursor"] == *cursor
        }) else {
            return Ok(false);
        };
        record[1] = job.clone();
        persist(c, JOBS, &json!(records))?;
        Ok(true)
    };
    let Some(ids) = remaining else {
        job["active"] = json!(false);
        update(&job, &job["cursor"])?;
        return Ok(());
    };
    let root = validate(c, &r, &lid)?;
    for id in ids.iter().take(8) {
        if c.stopped() {
            return Ok(());
        }
        let outcome = (|| -> Result<&str, String> {
            if present(&root, id)? {
                return Ok("present");
            }
            let local = {
                let catalog = c.library()?;
                catalog
                    .cheap_original(&r, id)
                    .ok()
                    .and_then(|p| p.symlink_metadata().ok())
                    .is_some_and(|m| {
                        m.is_file()
                            && (1..=512 * 1024 * 1024).contains(&m.len())
                            && attributes(&m) & NOT_LOCAL == 0
                    })
            };
            if !local {
                return Ok("unavailable");
            }
            let data = super::media::shared_thumbnail(c, &r, id)?;
            {
                let _guard = JOB_LOCK.lock().map_err(|_| BUSY)?;
                if !scheduled(c)?.iter().any(|v| v[0] == r && v[1] == job) {
                    return Err(BUSY.into());
                }
            }
            publish(c, &r, &lid, id, &data)
        })()
        .unwrap_or("failed");
        if c.stopped() {
            return Ok(());
        }
        let previous = job["cursor"].clone();
        job["cursor"] = json!(id);
        inc(&mut job, "checked", 1);
        if outcome != "present" {
            inc(&mut job, outcome, 1)
        }
        if !update(&job, &previous)? {
            return Ok(());
        }
    }
    if ids.len() <= 8 {
        job["active"] = json!(false);
        job["finished"] = json!(true);
        update(&job, &job["cursor"])?;
    }
    Ok(())
}
pub fn start(c: &Context) {
    let c = c.clone();
    std::thread::spawn(move || {
        while !c.stopped() {
            std::thread::sleep(Duration::from_millis(1800));
            if !c.stopped() && c.profile.join(JOBS).exists() {
                let _ = next_batch(&c);
            }
        }
    });
}
pub fn handle(c: &Context, name: &str, args: &[Value]) -> Answer {
    let action = s(arg(args, 0));
    let v = arg(args, 1);
    match name {
        "storage:offline-projects" => offline(c, action, v),
        "sync-preview:backfill" => backfill(c, action, s(v)),
        _ => Err("未知离线项目操作。".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_count_deduplicates() {
        let mut state = Offline::default();
        state
            .items
            .insert("item".into(), json!({"available":false,"byteCount":100}));
        for i in 0..2 {
            let mut row = project(json!(["group", i]), "集合", "collection", "lib");
            row.refs.insert("item".into());
            state.pins.insert(row.key.clone(), json!("collection"));
            state.projects.push(row);
        }
        let v = state.snapshot(false);
        assert_eq!(v["retained"]["pending"], 1);
        assert_eq!(v["retained"]["bytes"], 100);
        assert_eq!(v["rows"][1]["total"], 1);
    }
    #[test]
    fn targeted_retry_excludes_unpinned_and_healthy_files() {
        let mut state = Offline::default();
        let mut project = project(json!(["folder", 1]), "集合", "素材", "同步库");
        for id in ["waiting", "local", "missing"] {
            project.refs.insert(id.to_string());
            state.items.insert(id.to_string(), json!({"available":id!="missing",
                "byteCount":100,"cloud":id=="waiting","preview":true}));
        }
        state.checked.insert("local".into(), "ok".into());
        for id in ["waiting", "missing", "removed"] {
            state.errors.insert(id.into(), json!("unavailable"));
        }
        state.pins.insert(project.key.clone(), json!("素材"));
        state.projects.push(project);
        let result = state.snapshot(false);
        assert_eq!(result["retained"]["ready"], 1);
        assert_eq!(result["retained"]["needed"], 200);
        assert_eq!(result["retained"]["cloud"], 1);
        assert_eq!(result["retained"]["previewOnly"], 1);
        assert_eq!(result["issues"].as_array().unwrap().len(), 2);
        assert_eq!(state.retry_keys(None).unwrap().len(), 2);
        assert_eq!(state.retry_keys(Some("waiting")).unwrap(), BTreeSet::from(["waiting".into()]));
        assert!(state.retry_keys(Some("local")).is_err());
        assert!(state.retry_keys(Some("removed")).is_err());
        state.pins.clear();
        assert!(state.retry_keys(None).is_err());
    }
    #[test]
    fn strict_previews() {
        let mut bytes = vec![
            255, 216, 255, 192, 0, 11, 8, 0, 2, 0, 1, 1, 0, 0, 0, 255, 218, 0, 2, 77, 255, 217,
        ];
        assert!(jpeg(&bytes));
        bytes.push(0);
        assert!(!jpeg(&bytes));
    }
}

#[cfg(test)]
#[test]
fn sync_jobs_and_offline_references() {
    let Some(video) = std::env::var_os("JIANCANG_QA_VIDEO").map(PathBuf::from) else {
        return;
    };
    let d = tempfile::tempdir().unwrap();
    let base = d.path().canonicalize().unwrap();
    let c = Context::open(&base.join("app"), &base.join("profile"), false, None).unwrap();
    let root = base.join("sync");
    fs::create_dir_all(root.join("changes")).unwrap();
    fs::create_dir_all(root.join("blobs")).unwrap();
    let lid = uuid::Uuid::new_v4().to_string();
    let header = json!({"libraryID":lid,"namingDeviceID":uuid::Uuid::new_v4().to_string(),"createdAt":777,"version":6,"format":"com.materialshelf.directory-sync"});
    write_json(&root.join("library.json"), &header).unwrap();
    let reg = c
        .library()
        .unwrap()
        .handle("library:choose", &[json!("jiancang"), json!(root)])
        .unwrap()["activeLibraryId"]
        .clone();
    let r = s(&reg);
    assert!(!r.is_empty());
    c.library()
        .unwrap()
        .handle("sync:configure-write", &[reg.clone(), json!(true)])
        .unwrap();
    let folder = c
        .library()
        .unwrap()
        .mutate(r, &json!({"action":"createCollection","name":"视频"}))
        .unwrap()["id"]
        .clone();
    let asset = c
        .library()
        .unwrap()
        .import(r, folder.as_str(), &video)
        .unwrap();
    let id = s(&asset["id"]);
    let mut state = Offline::load(&c, &json!([])).unwrap();
    let key = state.projects[0].key.clone();
    state.pins.insert(key, json!("视频"));
    state.process(&c, false, None).unwrap();
    assert_eq!(state.snapshot(false)["retained"]["ready"], 1);
    assert_eq!(backfill(&c, "start", r).unwrap()["job"]["active"], true);
    next_batch(&c).unwrap();
    let result = backfill(&c, "status", r).unwrap();
    assert_eq!(result["job"]["written"], 1, "{result}");
    assert!(present(&root, id).unwrap());
    backfill(&c, "start", r).unwrap();
    next_batch(&c).unwrap();
    assert_eq!(backfill(&c, "status", r).unwrap()["job"]["written"], 0);
}
