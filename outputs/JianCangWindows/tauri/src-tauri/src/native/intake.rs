use super::*;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::{
    io::Read,
    net::{IpAddr, ToSocketAddrs},
    time::{Duration, Instant},
};
const BUSY: &str = "导入任务忙，请重试。";
const INVALID: &str = "文件数据无效，请重新选择。";
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn db(c: &Context) -> PathBuf {
    c.profile.join("native-imports-v1.json")
}
fn queue(c: &Context) -> Answer {
    let q = c.get("intake");
    if q["tasks"].is_array() && q["watches"].is_array() {
        Ok(q)
    } else {
        Err(string(&c.get("intake-error")).to_owned())
    }
}
// Under intake_lock the cached queue is authoritative. After a terminal
// write fails, the next successful queue write also commits that result.
const DEFERRED: &str = "intake:deferred-completion";
fn persist(c: &Context, q: &mut Value) -> Result<(), String> {
    q["revision"] = json!(id());
    write_json(&db(c), q)?;
    if let Some(path) = c.take(DEFERRED)["cleanup"].as_str() {
        let _ = fs::remove_file(path);
    }
    Ok(())
}
fn save(c: &Context, mut q: Value) -> Result<(), String> {
    persist(c, &mut q)?;
    c.set("intake", q);
    Ok(())
}
pub fn start(c: &Context) {
    let q = if db(c).exists() {
        read_json(&db(c))
    } else {
        legacy::queue(&c.profile)
    };
    match q.and_then(|mut q| {
        for task in q["tasks"].as_array_mut().ok_or(INVALID)? {
            if !task.is_object() {
                return Err(INVALID.into());
            }
            if task["status"] == "running" {
                task["status"] = json!("pending")
            }
        }
        save(c, q)
    }) {
        Err(e) => {
            c.set("intake-error", json!(e));
            return;
        }
        Ok(()) => (),
    }
    c.set("intake-ready", json!(true));
    let c = c.clone();
    std::thread::spawn(move || {
        let mut tick = Instant::now();
        while !c.stopped() {
            if tick.elapsed() > Duration::from_secs(10) {
                tick = Instant::now();
                for w in rows(&c.get("intake")["watches"]) {
                    if w["paused"] != true {
                        let _ = scan(&c, string(&w["id"]));
                    }
                }
                discard_expired(&c);
            }
            if !matches!(run_next(&c), Ok(true)) {
                std::thread::sleep(Duration::from_millis(350))
            }
        }
    });
}
fn public(t: &Value) -> Value {
    let mut v = t.clone();
    v.as_object_mut().unwrap().remove("source");
    v["progress"] = json!(if t["status"] == "done" { 1 } else { 0 });
    v
}
// A completed task can bridge a visible import to its new catalog item.
// Older SQLite queues also contain receipts with no result ID. Those rows
// belong in the queue history only, including after migration to JSON.
fn inline_task(task: &Value, collections: &Value) -> bool {
    let eligible = match string(&task["status"]) {
        "pending" | "running" => true,
        "done" => !string(&task["resultId"]).trim().is_empty(),
        _ => false,
    };
    eligible && (!collections.is_array() || rows(collections).contains(&task["collectionId"]))
}
fn run_next(c: &Context) -> Result<bool, String> {
    run_with(c, import_outcome)
}
fn run_with(
    c: &Context,
    import: impl FnOnce(&Context, &Value) -> Result<(Value, bool), String>,
) -> Result<bool, String> {
    let task = {
        let _g = c.intake_lock.lock().map_err(|_| BUSY)?;
        if !c.get(DEFERRED).is_null() {
            // Retry persistence only. Re-importing would turn a new asset
            // into a duplicate, and could repeat a network download.
            save(c, queue(c)?)?;
            return Ok(true);
        }
        // Idle polling checks the cached queue without copying the catalog or watch history.
        if !c
            .cache
            .lock()
            .map_err(|_| BUSY)?
            .get("intake")
            .is_some_and(|q| {
                rows(&q["tasks"]).iter().any(|t| {
                    t["status"] == "pending" && q["paused"][string(&t["targetId"])] != true
                })
            })
        {
            return Ok(false);
        }
        let mut q = queue(c)?;
        let i = rows(&q["tasks"])
            .iter()
            .position(|t| t["status"] == "pending" && q["paused"][string(&t["targetId"])] != true)
            .ok_or(BUSY)?;
        q["tasks"][i]["status"] = json!("running");
        let t = q["tasks"][i].clone();
        save(c, q)?;
        t
    };
    let result = import(c, &task);
    let _g = c.intake_lock.lock().map_err(|_| BUSY)?;
    let mut q = queue(c)?;
    let list = q["tasks"].as_array_mut().ok_or(INVALID)?;
    let t = list
        .iter_mut()
        .find(|v| v["id"] == task["id"])
        .ok_or(INVALID)?;
    let mut remove = None;
    let mut completed = None;
    match result {
        Ok((asset, added)) => {
            completed = Some((asset["id"].clone(), added));
            t["resultId"] = asset["id"].clone();
            t["status"] = json!("done");
            t["error"] = Value::Null;
            c.set(
                &format!(
                    "import-thumbnail:{}:{}",
                    string(&t["targetId"]),
                    string(&t["id"])
                ),
                asset["id"].clone(),
            );
            if let Some(p) = t["source"]["path"].as_str() {
                if Path::new(p).parent() == Some(&spool(c)) {
                    remove = Some(p.to_owned())
                }
            }
            t["source"] = Value::Null
        }
        Err(e) => {
            t["status"] = json!("failed");
            t["error"] = json!(e);
        }
    }
    let mut total = 0;
    list.reverse();
    list.retain(|v| {
        if v["status"] == "done" && v["targetId"] == task["targetId"] {
            total += 1;
            total <= 100
        } else {
            true
        }
    });
    list.reverse();
    let written = persist(c, &mut q);
    if written.is_err() {
        c.set(
            DEFERRED,
            json!({"targetId":task["targetId"],"cleanup":remove}),
        );
    }
    // An import has already finished. Expose its real outcome exactly once,
    // but retain staged input until the terminal status is durable.
    c.set("intake", q);
    if let Some((asset_id, added)) = completed {
        record_completion(c, &task, asset_id, added);
    }
    written?;
    if let Some(p) = remove {
        let _ = fs::remove_file(p);
    }
    Ok(true)
}
fn spool(c: &Context) -> PathBuf {
    c.profile.join("native-staging")
}
fn stage(c: &Context, name: &str) -> Result<PathBuf, String> {
    let ext = Path::new(name)
        .extension()
        .and_then(|x| x.to_str())
        .filter(|s| s.len() <= 12 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .ok_or(INVALID)?;
    fs::create_dir_all(spool(c)).map_err(|e| e.to_string())?;
    safe_join(&spool(c), &format!("{}.{}", id(), ext))
}
pub(super) fn web_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| INVALID)?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host_str().is_none()
        || raw.len() > 8192
        || raw.chars().any(char::is_control)
    {
        return Err(INVALID.into());
    }
    Ok(url)
}
fn internet(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_broadcast()
                && !v.is_multicast()
                && !v.is_documentation()
                && v.octets()[0] != 0
                && v.octets()[0] < 224
                && !(v.octets()[0] == 100 && (64..128).contains(&v.octets()[1]))
        }
        IpAddr::V6(v) => v.segments()[0] & 0xe000 == 0x2000 && v.segments()[0] != 0x2002,
    }
}
pub(super) fn download(raw: &str, limit: usize) -> Result<(Vec<u8>, String), String> {
    let mut url = web_url(raw)?;
    for _ in 0..5 {
        let host = url.host_str().ok_or(INVALID)?;
        let addr = (host, url.port_or_known_default().ok_or(INVALID)?)
            .to_socket_addrs()
            .map_err(|e| e.to_string())?
            .find(|a| internet(a.ip()))
            .ok_or("只允许公网地址")?;
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .resolve(host, addr)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| e.to_string())?;
        let response = client
            .get(url.clone())
            .send()
            .map_err(|_| "下载失败，请确认链接有效")?;
        if response.status().is_redirection() {
            let next = url
                .join(
                    response
                        .headers()
                        .get("location")
                        .and_then(|v| v.to_str().ok())
                        .ok_or(INVALID)?,
                )
                .map_err(|_| INVALID)?;
            url = web_url(next.as_str())?;
            continue;
        }
        if !response.status().is_success() {
            return Err("无法下载此资源".into());
        }
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        let mut data = vec![];
        response
            .take(limit as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|e| e.to_string())?;
        if data.is_empty() || data.len() > limit {
            return Err("文件为空或过大".into());
        }
        return Ok((data, mime));
    }
    Err("链接跳转次数过多".into())
}
pub(super) fn image_ext(bytes: &[u8]) -> Result<&'static str, String> {
    Ok(if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(&[255, 216, 255]) {
        "jpg"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.starts_with(b"BM") {
        "bmp"
    } else if bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else if bytes.get(4..12) == Some(b"ftypavif") {
        "avif"
    } else {
        return Err(INVALID.into());
    })
}
pub(super) fn do_import(c: &Context, t: &Value) -> Answer {
    import_outcome(c, t).map(|(asset, _)| asset)
}
fn import_outcome(c: &Context, t: &Value) -> Result<(Value, bool), String> {
    let reg = string(&t["targetId"]);
    let src = &t["source"];
    let mut col = t["collectionId"].as_str().map(str::to_owned);
    let mut meta = src["meta"].clone();
    if !meta.is_object() {
        meta = json!({})
    }
    meta["jobId"] = t["id"].clone();
    meta["undoGroup"] = t["batchId"].clone();
    if src["sourceURL"].is_string() {
        meta["sourceURL"] = src["sourceURL"].clone()
    }
    let mut tmp = None;
    let p = match string(&src["kind"]) {
        "catalog" => {
            let r = string(&src["registrationId"]);
            let k = string(&src["assetId"]);
            let l = c.library()?;
            let orig = l.original(r, k)?;
            let a = l.asset(r, k)?;
            for field in [
                "name",
                "kind",
                "createdAt",
                "width",
                "height",
                "duration",
                "tags",
                "note",
                "rating",
                "favorite",
                "sourceURL",
                "postPosition",
            ] {
                meta[field] = a[field].clone()
            }
            meta["filename"] = json!(format!("asset.{}", string(&a["extension"])));
            orig
        }
        "image-url" | "url" => {
            let url = web_url(string(&src["url"]))?;
            let (data, ext) = if src["kind"] == "url" {
                meta["kind"] = json!("link");
                meta["sourceURL"] = json!(url.as_str());
                if !meta["name"].is_string() {
                    meta["name"] = json!(url.host_str())
                }
                (
                    format!("[InternetShortcut]\r\nURL={}\r\n", url).into_bytes(),
                    "url",
                )
            } else {
                let (data, _) = download(url.as_str(), 32 * 1024 * 1024)?;
                let ext = image_ext(&data)?;
                if meta["sourceURL"].is_null() {
                    meta["sourceURL"] = json!(url.as_str())
                }
                (data, ext)
            };
            let file = tempfile::Builder::new()
                .suffix(&format!(".{ext}"))
                .tempfile_in(&c.profile)
                .map_err(|e| e.to_string())?;
            let p = file.path().to_owned();
            fs::write(&p, data).map_err(|e| e.to_string())?;
            tmp = Some(file);
            meta["filename"] = json!(format!("{}.{ext}", url.host_str().unwrap_or("网页")));
            p
        }
        _ => {
            let p = PathBuf::from(src["path"].as_str().ok_or(INVALID)?);
            if let Some(r) = src["root"].as_str() {
                if !fs::canonicalize(&p)
                    .map_err(|e| e.to_string())?
                    .starts_with(fs::canonicalize(r).map_err(|e| e.to_string())?)
                {
                    return Err(INVALID.into());
                }
            }
            meta["filename"] = t["name"].clone();
            p
        }
    };
    media::enrich(c, &p, &mut meta);
    let mut l = c.library()?;
    if src["targetLibraryId"].is_string() && l.entry(reg)?["libraryId"] != src["targetLibraryId"] {
        return Err("目标库已更改".into());
    }
    for name in rows(&src["collectionPaths"][0]) {
        if let Some(v) = l
            .collections(reg)
            .iter()
            .find(|v| v["name"] == *name && v["parentId"].as_str() == col.as_deref())
        {
            col = v["id"].as_str().map(str::to_owned)
        } else {
            let r = l.mutate(
                reg,
                &json!({"action":"createCollection","name":name,"parentId":col}),
            )?;
            col = Some(r["id"].as_str().ok_or(INVALID)?.into())
        }
    }
    let answer = l.import_with_receipt(reg, col.as_deref(), &p, &meta);
    drop(tmp);
    answer
}
fn files(
    path: &Path,
    root: &Path,
    deep: bool,
    folders: bool,
    output: &mut Vec<Value>,
) -> Result<(), String> {
    if output.len() >= 10000 {
        return Err("每批最多导入 10000 项".into());
    }
    let m = path.symlink_metadata().map_err(|e| e.to_string())?;
    if m.file_type().is_symlink() || path.components().count() > 96 {
        return Ok(());
    }
    #[cfg(windows)]
    if m.is_dir()
        && std::os::windows::fs::MetadataExt::file_attributes(&m) & 0x400 != 0
        && !fs::canonicalize(path)
            .ok()
            .zip(fs::canonicalize(root).ok())
            .is_some_and(|(p, r)| p.starts_with(r))
    {
        return Ok(());
    }
    if m.is_dir() {
        for e in fs::read_dir(path).map_err(|e| e.to_string())?.flatten() {
            if e.file_name().to_string_lossy().starts_with('.') || (!deep && e.path().is_dir()) {
                continue;
            }
            files(&e.path(), root, deep, folders, output)?;
        }
    } else if m.is_file() && m.len() > 0 && path.extension().is_some() {
        let mut src =
            json!({"path":path,"name":path.file_name().unwrap().to_string_lossy(),"root":root});
        if folders {
            if let Ok(dir) = path.parent().unwrap().strip_prefix(root) {
                let parts: Vec<_> = dir
                    .components()
                    .map(|p| p.as_os_str().to_string_lossy().into_owned())
                    .collect();
                src["collectionPaths"] = json!([parts]);
            }
        }
        output.push(src)
    }
    Ok(())
}
fn selected(paths: &Value, preserve: bool) -> Result<Vec<Value>, String> {
    let mut out = vec![];
    for path in rows(paths) {
        let p = Path::new(path.as_str().ok_or(INVALID)?);
        if !p.is_absolute() {
            return Err(INVALID.into());
        }
        files(
            p,
            p.parent().ok_or(INVALID)?,
            true,
            preserve && p.is_dir(),
            &mut out,
        )?;
    }
    Ok(out)
}
fn append(q: &mut Value, reg: &str, col: &Value, lib: &Value, items: Vec<Value>) -> Answer {
    if items.is_empty() || items.len() > 10000 {
        return Err("没有可导入的文件，或数量超过限制".into());
    }
    let batch = id();
    let mut tasks = Vec::new();
    let list = q["tasks"].as_array_mut().ok_or(INVALID)?;
    for mut src in items {
        let tid = id();
        let asset = sha256(format!("{}\0{}", string(lib), tid).as_bytes());
        src["targetLibraryId"] = lib.clone();
        let t = json!({"id":tid,"assetId":asset,"targetId":reg,"batchId":batch,"collectionId":col,"name":src["name"],"status":"pending","source":src,"error":null});
        tasks.push(public(&t));
        list.push(t)
    }
    Ok(json!({"ok":true,"queued":tasks.len(),"skipped":0,"batchId":batch,"tasks":tasks}))
}

// Session-only receipts complement the 100-row queue history. No source paths
// or extra catalog snapshots are retained. Callers serialize with intake_lock.
const RECEIPTS: &str = "intake:receipts:v1";
fn begin_receipt(c: &Context, reg: &str, batch: &Value, total: &Value, lib: &Value) {
    let Ok(mut cache) = c.cache.lock() else {
        return;
    };
    let value = cache.entry(RECEIPTS.into()).or_insert_with(|| json!([]));
    let Some(recent) = value.as_array_mut() else {
        return;
    };
    if recent.len() >= 12 {
        recent.remove(0);
    }
    recent.push(
        json!({"targetId":reg,"batchId":batch,"total":total,"libraryId":lib,
        "newIds":[],"duplicates":0}),
    );
}
fn record_completion(c: &Context, t: &Value, asset: Value, added: bool) {
    let Ok(mut cache) = c.cache.lock() else {
        return;
    };
    let Some(recent) = cache.get_mut(RECEIPTS).and_then(Value::as_array_mut) else {
        return;
    };
    let Some(receipt) = recent
        .iter_mut()
        .find(|r| r["targetId"] == t["targetId"] && r["batchId"] == t["batchId"])
    else {
        return;
    };
    if added {
        if let Some(ids) = receipt["newIds"].as_array_mut() {
            ids.push(asset);
        }
    } else {
        receipt["duplicates"] = json!(receipt["duplicates"].as_u64().unwrap_or(0) + 1);
    }
}
fn receipt(c: &Context, reg: &str, batch: &str) -> Answer {
    let _guard = c.intake_lock.lock().map_err(|_| BUSY)?;
    let cache = c.cache.lock().map_err(|_| BUSY)?;
    let Some(receipt) = cache
        .get(RECEIPTS)
        .and_then(Value::as_array)
        .and_then(|recent| {
            recent
                .iter()
                .find(|r| r["targetId"] == reg && r["batchId"] == batch)
        })
    else {
        return Ok(json!({"ok":false,"expired":true}));
    };
    let queue = cache.get("intake").ok_or(INVALID)?;
    let mut pending = 0;
    let mut failed = 0;
    let mut failed_ids = Vec::new();
    for task in rows(&queue["tasks"])
        .iter()
        .filter(|v| v["targetId"] == reg && v["batchId"] == batch)
    {
        match string(&task["status"]) {
            "pending" | "running" => pending += 1,
            "failed" => {
                failed += 1;
                if let Some(id) = task["id"].as_str() {
                    failed_ids.push(id);
                }
            }
            _ => (),
        }
    }
    Ok(
        json!({"ok":true,"targetId":reg,"batchId":batch,"libraryId":receipt["libraryId"],
        "total":receipt["total"],"pending":pending,"failed":failed,"failedIds":failed_ids,"paused":queue["paused"][reg]==true,
        "duplicates":receipt["duplicates"],"added":rows(&receipt["newIds"]).len(),
        "newIds":if pending==0 { &receipt["newIds"] } else { &Value::Null }}),
    )
}
pub(super) fn enqueue(c: &Context, reg: &str, col: &Value, items: Vec<Value>) -> Answer {
    let lib = c.library()?.entry(reg)?["libraryId"].clone();
    let _g = c.intake_lock.lock().map_err(|_| BUSY)?;
    let mut q = queue(c)?;
    let out = append(&mut q, reg, col, &lib, items)?;
    save(c, q)?;
    begin_receipt(c, reg, &out["batchId"], &out["queued"], &lib);
    Ok(out)
}
pub(super) fn buffered(c: &Context, bytes: &[u8], name: &str) -> Answer {
    if bytes.len() > 32 * 1024 * 1024 {
        return Err(INVALID.into());
    }
    let ext = image_ext(bytes)?;
    let stem = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("图片");
    let filename = format!("{stem}.{ext}");
    let p = stage(c, &filename)?;
    fs::write(&p, bytes).map_err(|e| e.to_string())?;
    Ok(json!({"name":filename,"path":p}))
}

fn watch_view(v: &Value) -> Value {
    let mut w = v.clone();
    if let Some(obj) = w.as_object_mut() {
        obj.remove("known");
        obj.remove("initial");
    }
    w["status"] = json!(if w["paused"] == true {
        "paused"
    } else if w["error"].is_string() {
        "error"
    } else {
        "watching"
    });
    w
}
fn scan(c: &Context, key: &str) -> Answer {
    let snapshot = queue(c)?;
    let old = rows(&snapshot["watches"])
        .iter()
        .find(|v| v["id"] == key)
        .ok_or(INVALID)?;
    if old["paused"] == true {
        return Ok(watch_view(old));
    }
    let path = Path::new(string(&old["sourcePath"]));
    let reg = string(&old["targetId"]);
    let lib = c.library()?.entry(reg)?["libraryId"].clone();
    let mut items = vec![];
    let result = files(path, path, old["recursive"] == true, false, &mut items);
    let mut ready = vec![];
    let mut next = json!({});
    let mut waiting = 0;
    for file in items {
        let p = Path::new(string(&file["path"]));
        let Ok(meta) = p.metadata() else { continue };
        let stamp = format!("{}:{:?}", meta.len(), meta.modified());
        let hash = sha256(p.to_string_lossy().as_bytes());
        let before = &old["known"][&hash];
        let stable = before[0] == stamp;
        let done = old["initial"] == true || stable && before[1] == true;
        next[&hash] = json!([stamp, done || stable]);
        if !done {
            if stable {
                ready.push(file)
            } else {
                waiting += 1
            }
        }
    }
    let _g = c.intake_lock.lock().map_err(|_| BUSY)?;
    let mut q = queue(c)?;
    let i = rows(&q["watches"])
        .iter()
        .position(|v| v == old)
        .ok_or(BUSY)?;
    if let Err(e) = result {
        q["watches"][i]["error"] = json!(e)
    } else {
        let n = ready.len();
        if n > 0 {
            append(&mut q, reg, &old["collectionId"], &lib, ready)?;
        }
        let w = &mut q["watches"][i];
        w["error"] = Value::Null;
        w["initial"] = json!(false);
        w["known"] = next;
        w["waiting"] = json!(waiting);
        w["queued"] = json!(old["queued"].as_u64().unwrap_or_default() + n as u64);
    }
    q["watches"][i]["lastScan"] = json!(chrono::Utc::now().timestamp_millis());
    let answer = watch_view(&q["watches"][i]);
    save(c, q)?;
    c.set("inboxRevision", json!(id()));
    Ok(answer)
}
fn inbox(c: &Context, name: &str, x: &Value, y: &Value) -> Answer {
    if name == "inbox:scan" {
        return scan(c, string(x));
    }
    if name == "inbox:list" {
        return Ok(json!(rows(&queue(c)?["watches"])
            .iter()
            .map(watch_view)
            .collect::<Vec<_>>()));
    }
    let fresh = if name == "inbox:add" {
        let path = fs::canonicalize(y.as_str().ok_or(INVALID)?).map_err(|e| e.to_string())?;
        let l = c.library()?;
        l.entry(string(&x["targetId"]))?;
        if !path.is_dir()
            || l.entries()
                .iter()
                .filter_map(|v| fs::canonicalize(string(&v["root"])).ok())
                .chain(fs::canonicalize(&c.profile).ok())
                .any(|p| p.starts_with(&path) || path.starts_with(&p))
        {
            return Err("请选择素材库和工作目录以外的文件夹".into());
        }
        Some(
            json!({"sourcePath":path,"targetId":x["targetId"],"collectionId":x["collectionId"],"recursive":x["recursive"]==true,"id":id(),"initial":x["includeExisting"]!=true,"known":{},"waiting":0,"queued":0,"paused":false}),
        )
    } else {
        None
    };
    let g = c.intake_lock.lock().map_err(|_| BUSY)?;
    let mut q = queue(c)?;
    let watches = q["watches"].as_array_mut().ok_or(INVALID)?;
    let out = if let Some(w) = fresh {
        if watches.iter().any(|s| s["sourcePath"] == w["sourcePath"]) {
            return Err("此文件夹已在监控中".into());
        }
        watches.push(w.clone());
        watch_view(&w)
    } else {
        let i = watches.iter().position(|v| v["id"] == *x).ok_or(INVALID)?;
        if name == "inbox:remove" {
            watches.remove(i);
            json!({"ok":true})
        } else {
            watches[i]["paused"] = json!(y == true);
            watch_view(&watches[i])
        }
    };
    save(c, q)?;
    drop(g);
    c.set("inboxRevision", json!(id()));
    if name == "inbox:add" {
        return scan(c, string(&out["id"]));
    }
    Ok(out)
}
fn discard_expired(c: &Context) {
    let t = chrono::Utc::now().timestamp();
    if let Ok(mut m) = c.cache.lock() {
        m.retain(|k, v| {
            if !(k.starts_with("drop:") || k.starts_with("paste:"))
                || v["expires"].as_i64().unwrap_or(0) > t
            {
                return true;
            }
            for f in rows(&v["images"]) {
                if let Some(p) = f["path"].as_str() {
                    if Path::new(p).parent() == Some(&spool(c)) {
                        let _ = fs::remove_file(p);
                    }
                }
            }
            false
        })
    }
}
fn payload(c: &Context, mut out: Vec<Value>, info: &Value) -> Result<Vec<Value>, String> {
    for f in rows(&info["images"]).iter().take(32) {
        let enc = string(&f["bytes"]);
        if enc.len() > 3_000_000 {
            return Err(INVALID.into());
        }
        out.push(buffered(
            c,
            &B64.decode(enc).map_err(|_| INVALID)?,
            string(&f["name"]),
        )?);
    }
    if out.is_empty() {
        if let Some(url) = rows(&info["imageURL"]).iter().find_map(|x| x.as_str()) {
            if let Some((_, enc)) = url
                .split_once(";base64,")
                .filter(|_| url.starts_with("data:image/") && url.len() <= 3_000_000)
            {
                out.push(buffered(
                    c,
                    &B64.decode(enc).map_err(|_| INVALID)?,
                    "拖入图片",
                )?)
            } else {
                out.push(json!({"kind":"image-url","url":web_url(url)?.as_str(),"name":"网页图片"}))
            }
        } else if let Some(link) = info["link"].as_str() {
            let url = web_url(link)?;
            out.push(json!({"kind":"url","url":url.as_str(),"name":url.host_str()}))
        }
    }
    if let Some(url) = info["sourceURL"].as_str().and_then(|u| web_url(u).ok()) {
        for src in &mut out {
            src["sourceURL"] = json!(url.as_str())
        }
    }
    Ok(out)
}
fn drops(c: &Context, name: &str, a: &[Value]) -> Answer {
    let x = arg(a, 0);
    let y = arg(a, 1);
    let info = arg(a, 2);
    if name == "local-import:drop-items" {
        return enqueue(c, string(x), y, payload(c, vec![], info)?);
    }
    let guard = c.intake_lock.lock().map_err(|_| BUSY)?;
    if name == "local-import:drop-begin" {
        let token = id();
        let mut images = vec![];
        if rows(&info["images"]).len() > 32 {
            return Err(INVALID.into());
        }
        for f in rows(&info["images"]) {
            let n = f["byteCount"].as_u64().ok_or(INVALID)?;
            if n == 0
                || n > if f["kind"] == "video" {
                    4 * 1024 * 1024 * 1024u64
                } else {
                    32 * 1024 * 1024
                }
            {
                return Err(INVALID.into());
            }
            let filename = string(&f["name"]);
            let p = stage(c, filename)?;
            images.push(json!({"name":filename,"path":p,"length":n,"received":0,"video":f["kind"]=="video"}));
        }
        let mut data = info.clone();
        data["images"] = json!([]);
        c.set(&format!("drop:{token}"),json!({"reg":x,"col":y,"images":images,"info":data,"expires":chrono::Utc::now().timestamp()+300}));
        return Ok(json!({"token":token}));
    }
    let key = format!("drop:{}", string(x));
    let mut job = c.get(&key);
    if name == "local-import:drop-discard" {
        for f in rows(&job["images"]) {
            let _ = fs::remove_file(string(&f["path"]));
        }
        c.take(&key);
        return Ok(json!({"ok":true}));
    }
    if job.is_null() {
        return Err(INVALID.into());
    }
    if name == "local-import:drop-append" {
        let i = y.as_u64().ok_or(INVALID)? as usize;
        let f = job["images"].get_mut(i).ok_or(INVALID)?;
        if f["received"] != *info {
            return Err(INVALID.into());
        }
        let s = string(arg(a, 3));
        if s.len() > 1024 * 1024 {
            return Err(INVALID.into());
        }
        let data = B64.decode(s).map_err(|_| INVALID)?;
        let len = info.as_u64().ok_or(INVALID)? + data.len() as u64;
        if len > f["length"].as_u64().unwrap_or(0) {
            return Err(INVALID.into());
        }
        let mut file = fs::OpenOptions::new()
            .create_new(info == 0)
            .append(true)
            .open(string(&f["path"]))
            .map_err(|e| e.to_string())?;
        file.write_all(&data).map_err(|e| e.to_string())?;
        f["received"] = json!(len);
        job["expires"] = json!(chrono::Utc::now().timestamp() + 300);
        c.set(&key, job);
        return Ok(json!({"ok":true}));
    }
    if name != "local-import:drop-finish" {
        return Err(INVALID.into());
    }
    let meta = &job["info"];
    let mut src = selected(&meta["paths"], meta["preserveFolderHierarchy"] == true)?;
    for f in rows(&job["images"]) {
        if f["length"] != f["received"] {
            return Err(INVALID.into());
        }
        let mut f = f.clone();
        if f["video"] != true {
            let mut magic = [0; 16];
            let mut file = fs::File::open(string(&f["path"])).map_err(|e| e.to_string())?;
            file.read_exact(&mut magic).map_err(|_| INVALID)?;
            let ext = image_ext(&magic)?;
            f["name"] = json!(format!(
                "{}.{}",
                Path::new(string(&f["name"]))
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy(),
                ext
            ))
        }
        src.push(f)
    }
    let src = payload(c, src, meta)?;
    c.take(&key);
    drop(guard);
    enqueue(c, string(&job["reg"]), &job["col"], src)
}
pub fn handle(c: &Context, name: &str, a: &[Value]) -> Answer {
    let x = arg(a, 0);
    let y = arg(a, 1);
    let z = arg(a, 2);
    let reg = string(x);
    if name.starts_with("inbox:") {
        return inbox(c, name, x, y);
    }
    if name.starts_with("local-import:drop-") {
        return drops(c, name, a);
    }
    match name {
        "local-import:choose" => return enqueue(c, reg, y, selected(z, arg(a, 3) == true)?),
        "local-import:copy-assets" | "local-import:copy-eagle" => {
            let mut src = vec![];
            let l = c.library()?;
            for item in rows(z) {
                let r = string(&item["registrationId"]);
                let k = string(&item["id"]);
                let asset = l.asset(r, k)?;
                let mut v =
                    json!({"kind":"catalog","assetId":k,"registrationId":r,"name":asset["name"]});
                if arg(a, 3) == true {
                    let mut parent = &asset["collectionIds"][0];
                    let mut parts = vec![];
                    for _ in 0..32 {
                        if let Some(p) = l.collections(r).iter().find(|p| p["id"] == *parent) {
                            parts.push(p["name"].clone());
                            parent = &p["parentId"]
                        } else {
                            break;
                        }
                    }
                    parts.reverse();
                    v["collectionPaths"] = json!([parts]);
                }
                src.push(v)
            }
            drop(l);
            return enqueue(c, reg, y, src);
        }
        "local-import:capture-paste" => {
            let mut data = super::clipboard::read()?;
            let token = id();
            data["expires"] = json!(chrono::Utc::now().timestamp() + 300);
            c.set(&format!("paste:{token}"), data);
            return Ok(json!({"ok":true,"token":token}));
        }
        "local-import:release-paste" => {
            c.take(&format!("paste:{reg}"));
            return Ok(json!({"ok":true}));
        }
        "local-import:paste" => {
            let data = if let Some(token) = arg(a, 3).as_str() {
                c.take(&format!("paste:{token}"))
            } else if !string(z).trim().is_empty() {
                json!({"text":z})
            } else {
                super::clipboard::read()?
            };
            let mut src = selected(&data["paths"], arg(a, 4) == true)?;
            if let Some(img) = data["image"].as_str() {
                src.push(buffered(
                    c,
                    &B64.decode(img).map_err(|_| INVALID)?,
                    "粘贴图片.png",
                )?)
            }
            for s in string(&data["text"]).split_whitespace().take(50) {
                if let Ok(url) = web_url(s) {
                    src.push(json!({"name":url.host_str(),"kind":"url","url":url.as_str()}))
                }
            }
            return enqueue(c, reg, y, src);
        }
        "local-import:list" => {
            if let Some(batch) = y["batchReceipt"].as_str() {
                return receipt(c, reg, batch);
            }
            let q = queue(c)?;
            let mut tasks = vec![];
            let mut summary = json!({"pending":0,"running":0,"failed":0,"done":0});
            let mut count = 0;
            for t in rows(&q["tasks"]).iter().filter(|v| v["targetId"] == *x) {
                let k = string(&t["status"]);
                summary[k] = json!(summary[k].as_u64().unwrap_or(0) + 1);
                if k != "done" {
                    count += 1
                }
                if y == false
                    || y["knownRevision"] == q["revision"]
                    || y["inline"] == true && !inline_task(t, &y["collectionIds"])
                {
                    continue;
                }
                if k == "pending" || k == "running" {
                    let src = &t["source"];
                    if let Some(p) = src["path"].as_str() {
                        c.set(&format!("import-thumbnail:{reg}:{}",string(&t["id"])),json!({"path":p,"kind":"image","extension":Path::new(p).extension().and_then(|s|s.to_str())}))
                    }
                }
                tasks.push(public(t))
            }
            tasks.sort_by_key(|v| v["status"] == "done");
            if y["preview"] == true {
                tasks.truncate(100)
            }
            let rev = c.library()?.snapshot_revision(reg).map(str::to_owned);
            return Ok(
                json!({"ok":true,"removed":if y["knownRevision"]==q["revision"]{json!([])}else{Value::Null},"tasks":tasks,"summary":summary,"paused":q["paused"][reg]==true,"refreshPending":c.get(DEFERRED)["targetId"] == *x,"catalogRevision":rev,"previewCount":count,"inlineRevision":q["revision"]}),
            );
        }
        _ => (),
    }
    let _g = c.intake_lock.lock().map_err(|_| BUSY)?;
    let mut q = queue(c)?;
    let mut n = 0;
    match name {
        "local-import:set-paused" => q["paused"][reg] = json!(y == true),
        "local-import:retry" | "local-import:retry-failed" => {
            for t in q["tasks"].as_array_mut().ok_or(INVALID)? {
                if t["targetId"] == *x
                    && t["status"] == "failed"
                    && (name.ends_with("-failed") || t["id"] == *y)
                {
                    t["status"] = json!("pending");
                    t["error"] = Value::Null;
                    n += 1
                }
            }
        }
        "local-import:cancel" | "local-import:cancel-pending" => {
            q["tasks"].as_array_mut().ok_or(INVALID)?.retain(|t| {
                if t["targetId"] == *x
                    && (t["status"] == "pending"
                        || !name.ends_with("-pending") && t["status"] == "failed")
                    && (name.ends_with("-pending") || t["id"] == *y)
                {
                    n += 1;
                    false
                } else {
                    true
                }
            })
        }
        _ => return Err(INVALID.into()),
    }
    save(c, q)?;
    Ok(json!({"ok":true,"retried":n,"canceled":n,"cancelled":n,"paused":y==true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, Context, Value) {
        let d = tempfile::tempdir().unwrap();
        let base = d.path().canonicalize().unwrap();
        let c = Context::open(&base, &base.join("profile"), false, None).unwrap();
        let reg = c
            .call("local:create", &[json!("相册"), json!(base)])
            .unwrap()["activeLibraryId"]
            .clone();
        c.set("intake", legacy::queue(&c.profile).unwrap());
        (d, c, reg)
    }
    #[test]
    fn retries_terminal_write_without_reimport_or_early_staging_cleanup() {
        let (_d, c, reg) = fixture();
        let path = stage(&c, "test.jpg").unwrap();
        fs::write(&path, b"jpeg").unwrap();
        let source = json!({"kind":"file","name":"test.jpg","path":path});
        let queued = enqueue(&c, string(&reg), &Value::Null, vec![source]).unwrap();
        let backup = db(&c).with_extension("backup");
        let result = run_with(&c, |c, task| {
            let imported = import_outcome(c, task).unwrap();
            assert!(imported.1);
            // Block atomic replacement only after the running state is durable.
            assert_eq!(read_json(&db(c)).unwrap()["tasks"][0]["status"], "running");
            fs::rename(db(c), &backup).unwrap();
            fs::create_dir(db(c)).unwrap();
            Ok(imported)
        });
        assert!(result.is_err());
        let list = || c.call("local-import:list", &[reg.clone()]).unwrap();
        assert_eq!(list()["refreshPending"], true);
        assert_eq!(list()["summary"]["running"], 0);
        assert_eq!(list()["summary"]["done"], 1);
        assert!(run_next(&c).is_err());
        assert!(path.exists());
        fs::remove_dir(db(&c)).unwrap();
        fs::rename(backup, db(&c)).unwrap();
        assert!(run_with(&c, |_, _| panic!("re-imported a completed task")).unwrap());
        assert!(!run_next(&c).unwrap());
        assert!(!path.exists());
        assert_eq!(list()["refreshPending"], false);
        let task = read_json(&db(&c)).unwrap()["tasks"][0].clone();
        assert_eq!(task["status"], "done");
        assert_eq!(task["resultId"], queued["tasks"][0]["assetId"]);
        let receipt = receipt(&c, string(&reg), string(&queued["batchId"])).unwrap();
        assert_eq!(receipt["newIds"], json!([task["resultId"]]));
        assert_eq!(receipt["duplicates"], 0);
        assert_eq!(
            rows(&c.library().unwrap().state()["library"]["assets"]).len(),
            1
        );
    }
    #[test]
    fn receipt_survives_history_limit_and_rejects_other_targets() {
        let (_d, c, reg) = fixture();
        let batch = json!("test-batch");
        begin_receipt(&c, string(&reg), &batch, &json!(154), &json!("library-a"));
        let task = json!({"targetId":reg,"batchId":batch});
        for index in 0..150 {
            record_completion(&c, &task, json!(index.to_string()), true);
        }
        record_completion(&c, &task, json!("13"), false);
        c.set(
            "intake",
            json!({"tasks":[
                {"targetId":reg,"batchId":batch,"status":"pending"},
                {"targetId":reg,"batchId":batch,"status":"failed","id":"first"},
                {"targetId":reg,"batchId":"other","status":"failed","id":"second"}
            ]}),
        );
        let read = || {
            c.call(
                "local-import:list",
                &[reg.clone(), json!({"batchReceipt":batch})],
            )
            .unwrap()
        };
        let waiting = read();
        assert_eq!(waiting["pending"], 1);
        assert_eq!(waiting["failed"], 1);
        assert_eq!(waiting["failedIds"], json!(["first"]));
        assert_eq!(waiting["duplicates"], 1);
        assert!(waiting["newIds"].is_null());
        c.set("intake", json!({"tasks":[]}));
        let done = read();
        assert_eq!(done["added"], 150);
        assert_eq!(done["newIds"][149], "149");
        assert_eq!(receipt(&c, "other", "test-batch").unwrap()["expired"], true);
    }
    #[test]
    fn gallery_excludes_unlinked_history_after_restart() {
        let (_d, c, reg) = fixture();
        let tasks = json!([
            {"id":"old", "targetId":reg, "status":"done", "resultId":null, "assetId":"moved"},
            {"id":"blank", "targetId":reg, "status":"done", "resultId":" ", "collectionId":"photos"},
            {"id":"missing", "targetId":reg, "status":"done"},
            {"id":"failed", "targetId":reg, "status":"failed"},
            {"id":"new", "targetId":reg, "status":"done", "resultId":"new-asset"},
            {"id":"active", "targetId":reg, "status":"running", "collectionId":"photos"},
            {"id":"waiting", "targetId":reg, "status":"pending"},
            {"id":"other", "targetId":"elsewhere", "status":"pending"}
        ]);
        save(&c, json!({"tasks":tasks, "watches":[], "paused":{}})).unwrap();
        let reopened = Context::open(&c.root, &c.profile, false, None).unwrap();
        reopened.set("intake", read_json(&db(&reopened)).unwrap());
        let list = |options| {
            reopened
                .call("local-import:list", &[reg.clone(), options])
                .unwrap()
        };
        let all = list(json!({"inline":true}));
        assert_eq!(
            rows(&all["tasks"])
                .iter()
                .map(|t| string(&t["id"]))
                .collect::<Vec<_>>(),
            ["active", "waiting", "new"]
        );
        let photos = list(json!({"inline":true,"collectionIds":["photos"]}));
        assert_eq!(rows(&photos["tasks"]).len(), 1);
        assert_eq!(photos["tasks"][0]["id"], "active");
        let history = list(json!(true));
        assert_eq!(rows(&history["tasks"]).len(), 7);
        assert_eq!(
            history["summary"],
            json!({"done":4,"failed":1,"running":1,"pending":1})
        );
        assert_eq!(read_json(&db(&reopened)).unwrap()["tasks"], tasks);
    }
    #[test]
    fn queued_folder_restart_pause_retry() {
        let (_d, c, reg) = fixture();
        let base = c.root.join("原件/旅行");
        fs::create_dir_all(&base).unwrap();
        let f = base.join("拍照.jpg");
        fs::write(&f, b"jpeg").unwrap();
        c.call("local-import:set-paused", &[reg.clone(), json!(true)])
            .unwrap();
        let pending = c
            .call(
                "local-import:choose",
                &[
                    reg.clone(),
                    Value::Null,
                    json!([base.parent()]),
                    json!(true),
                ],
            )
            .unwrap();
        assert_eq!(pending["queued"], 1);
        assert!(!run_next(&c).unwrap());
        let c = Context::open(&c.root, &c.profile, false, None).unwrap();
        c.set("intake", read_json(&db(&c)).unwrap());
        fs::remove_file(&f).unwrap();
        c.call("local-import:set-paused", &[reg.clone(), json!(false)])
            .unwrap();
        assert!(run_next(&c).unwrap());
        assert_eq!(
            c.call("local-import:list", &[reg.clone()]).unwrap()["summary"]["failed"],
            1
        );
        fs::write(&f, b"jpeg").unwrap();
        assert_eq!(
            c.call("local-import:retry-failed", &[reg.clone()]).unwrap()["retried"],
            1
        );
        assert!(run_next(&c).unwrap());
        let task = c.call("local-import:list", &[reg.clone()]).unwrap()["tasks"][0].clone();
        assert_eq!(task["status"], "done", "{task}");
        assert_eq!(task["resultId"], pending["tasks"][0]["assetId"]);
        let lib = c.library().unwrap().state()["library"].clone();
        assert_eq!(rows(&lib["assets"]).len(), 1);
        assert_eq!(rows(&lib["collections"]).len(), 2);
        assert!(task.get("source").is_none());
        assert!(f.exists());
    }
    #[test]
    fn drop_offsets_staging_cleanup_and_source_safety() {
        let (_d, c, reg) = fixture();
        let data=B64.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=").unwrap();
        let tok = c
            .call(
                "local-import:drop-begin",
                &[
                    reg.clone(),
                    Value::Null,
                    json!({"images":[{"byteCount":data.len(),"name":"图片.png"}]}),
                ],
            )
            .unwrap()["token"]
            .clone();
        assert!(c
            .call(
                "local-import:drop-append",
                &[tok.clone(), json!(0), json!(1), json!(B64.encode(&data))]
            )
            .is_err());
        c.call(
            "local-import:drop-append",
            &[tok.clone(), json!(0), json!(0), json!(B64.encode(&data))],
        )
        .unwrap();
        let done = c.call("local-import:drop-finish", &[tok.clone()]).unwrap();
        c.call("local-import:drop-discard", &[tok]).unwrap();
        assert_eq!(done["queued"], 1);
        assert!(run_next(&c).unwrap());
        let l = c.library().unwrap();
        let a = l
            .asset(string(&reg), string(&done["tasks"][0]["assetId"]))
            .unwrap();
        assert_eq!(a["width"], 1);
        assert_eq!(
            fs::read(l.original("", string(&a["id"])).unwrap()).unwrap(),
            data
        );
        assert_eq!(fs::read_dir(spool(&c)).unwrap().count(), 0);
        drop(l);
        assert!(c
            .call(
                "local-import:drop-items",
                &[reg, Value::Null, json!({"paths":[c.profile]})]
            )
            .is_err());
        for url in [
            "file:///etc/passwd",
            "http://127.0.0.1",
            "http://192.168.1.1/",
            "http://[::1]",
            "http://169.254.169.254",
        ] {
            assert!(download(url, 20).is_err())
        }
    }
    #[test]
    fn watched_folder_stable_files_only() {
        let (_d, c, reg) = fixture();
        let dir = c.root.join("监控");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("1.jpg"), b"a").unwrap();
        let w = c
            .call(
                "inbox:add",
                &[json!({"targetId":reg,"includeExisting":false}), json!(dir)],
            )
            .unwrap();
        let k = string(&w["id"]);
        assert_eq!(scan(&c, k).unwrap()["queued"], 0);
        fs::write(dir.join("2.jpg"), b"b").unwrap();
        assert_eq!(scan(&c, k).unwrap()["waiting"], 1);
        assert_eq!(scan(&c, k).unwrap()["queued"], 1);
        assert_eq!(scan(&c, k).unwrap()["queued"], 1);
        assert!(run_next(&c).unwrap());
        assert!(!run_next(&c).unwrap());
        assert!(c
            .call("inbox:add", &[json!({"targetId":reg}), json!(c.root)])
            .is_err());
    }
    #[test]
    #[ignore = "Requires Node 24 to create an old SQLite sample"]
    fn old_queue_done_empty_source_and_pending() {
        let (_d, c, _) = fixture();
        let dir = c.profile.join("local-imports-v1");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("queue.sqlite");
        assert!(std::process::Command::new("node").args(["-e",r#"
   const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);
   db.exec("PRAGMA journal_mode=WAL;CREATE TABLE tasks(id,asset_id,batch_id,target_id,collection_id,name,source_json,status,error,result_id,position); CREATE TABLE paused_targets(target_id); INSERT INTO paused_targets VALUES('lib');");
   const stmt=db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?,?)');
   stmt.run("t","asset","batch","lib",null,"完成","","done",null,"result",1);
   stmt.run("u","asset2","batch","lib",null,"等待",JSON.stringify({kind:"file",path:"demo.png"}),"pending",null,null,2);
   stmt.run("v","moved","batch","lib",null,"旧照片.jpg","","done",null,null,3);db.close();
  "#]).arg(&path).status().unwrap().success());
        let old = fs::read(&path).unwrap();
        let q = legacy::queue(&c.profile).unwrap();
        assert_eq!(q["tasks"][0]["resultId"], "result");
        assert_eq!(q["paused"]["lib"], true);
        assert_eq!(q["tasks"][1]["source"]["path"], "demo.png");
        assert!(inline_task(&q["tasks"][0], &Value::Null));
        assert!(inline_task(&q["tasks"][1], &Value::Null));
        assert!(!inline_task(&q["tasks"][2], &Value::Null));
        assert_eq!(old, fs::read(path).unwrap())
    }
}
