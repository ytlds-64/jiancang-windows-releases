use super::*;
use std::{collections::HashSet, io::Read, time::Duration};
const ERR: &str = "未找到原件任务，请刷新后重试。";
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn file(c: &Context) -> PathBuf {
    c.profile.join("native-cloud-v1.json")
}
fn previous(c: &Context) -> Answer {
    let mut v = json!({});
    let db = c.profile.join("cloud-originals-v1/queue.sqlite");
    for r in legacy::read(
        &db,
        "SELECT registration_id,library_id,paused FROM libraries",
    )? {
        v[&r[0]] = json!({"library":r[1],"paused":r[2]=="1","tasks":[]})
    }
    for r in legacy::read(
        &db,
        "SELECT registration_id,id,name,byte_count,status,code FROM tasks ORDER BY position",
    )? {
        v[&r[0]]["tasks"].as_array_mut().ok_or(ERR)?.push(json!({"id":r[1],"name":r[2],"byteCount":r[3].parse::<u64>().unwrap_or(0),"status":r[4],"code":r[5],"message":if r[4]=="failed"{"请重试取回原件"}else{""}}))
    }
    Ok(v)
}
fn persist(c: &Context, db: Value, reg: &str) -> Result<(), String> {
    write_json(&file(c), &db)?;
    let mut revisions = c.get("cloudRevisions");
    revisions[reg] = json!(id());
    c.set("cloudRevisions", revisions);
    c.set("cloud", db);
    Ok(())
}
pub fn start(c: &Context) {
    let previous = if file(c).exists() {
        read_json(&file(c))
    } else {
        previous(c)
    };
    let mut db = match previous {
        Ok(v) if v.is_object() => v,
        _ => {
            c.set("cloud-error", json!(true));
            return;
        }
    };
    for q in db.as_object_mut().unwrap().values_mut() {
        if let Some(tasks) = q["tasks"].as_array_mut() {
            for t in tasks {
                if t["status"] == "running" {
                    t["status"] = json!("pending")
                }
            }
        }
    }
    c.set("cloud", db);
    let c = c.clone();
    std::thread::spawn(move || {
        while !c.stopped() {
            if !matches!(take_one(&c), Ok(true)) {
                std::thread::sleep(Duration::from_millis(700))
            }
        }
    });
}
fn take_one(c: &Context) -> Result<bool, String> {
    let (reg, lib, task) = {
        let _g = c.cloud_lock.lock().map_err(|_| ERR)?;
        let m = c.cache.lock().map_err(|_| ERR)?;
        let d = m.get("cloud").and_then(|v| v.as_object()).ok_or(ERR)?;
        let Some((reg, lib, t)) =
            d.iter()
                .filter(|(_, q)| q["paused"] != true)
                .find_map(|(r, q)| {
                    rows(&q["tasks"])
                        .iter()
                        .find(|t| t["status"] == "pending")
                        .map(|t| (r.clone(), q["library"].clone(), t.clone()))
                })
        else {
            return Ok(false);
        };
        drop(m);
        let mut db = c.get("cloud");
        let list = db[&reg]["tasks"].as_array_mut().ok_or(ERR)?;
        list.iter_mut().find(|v| v["id"] == t["id"]).ok_or(ERR)?["status"] = json!("running");
        c.set("cloud", db);
        (reg, lib, t)
    };
    let result = (|| -> Result<(), String> {
        let k = string(&task["id"]);
        let (paths, sha) = {
            let l = c.library()?;
            let e = l.entry(&reg)?;
            if e["libraryId"] != lib {
                return Err("素材库已变化".into());
            }
            (l.original_candidates(&reg, k), e["kind"] == "jiancang")
        };
        let mut problem = "未找到原件，请刷新并检查云盘状态。".to_string();
        for p in paths {
            let verify = (|| -> Result<(), String> {
                let mut f = fs::File::open(p).map_err(|e| e.to_string())?;
                let mut buf = vec![0u8; 512 * 1024];
                let mut digest = Sha256::new();
                let mut len = 0;
                loop {
                    if c.stopped() {
                        return Err("暂停".into());
                    }
                    let n = f.read(&mut buf).map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    len += n as u64;
                    if sha {
                        digest.update(&buf[..n])
                    }
                }
                if len != task["byteCount"].as_u64().unwrap_or(0)
                    || sha && format!("{:x}", digest.finalize()) != k
                {
                    return Err("原件校验失败，请等待同步后重试。".into());
                }
                Ok(())
            })();
            match verify {
                Ok(()) => return Ok(()),
                Err(e) => problem = e,
            }
        }
        Err(problem)
    })();
    if c.stopped() {
        return Ok(false);
    }
    let g = c.cloud_lock.lock().map_err(|_| ERR)?;
    let mut db = c.get("cloud");
    let list = db[&reg]["tasks"].as_array_mut().ok_or(ERR)?;
    let Some(t) = list.iter_mut().find(|t| t["id"] == task["id"]) else {
        return Ok(false);
    };
    match result {
        Ok(()) => {
            t["status"] = json!("done");
            t["code"] = Value::Null;
            t["message"] = Value::Null;
        }
        Err(e) => {
            t["status"] = json!("failed");
            t["code"] = json!("READ_FAILED");
            t["message"] = json!(e);
        }
    }
    let finish = !list.iter().any(|v| v["status"] == "pending");
    persist(c, db, &reg)?;
    drop(g);
    if finish {
        let _ = c.library()?.handle("library:refresh", &[json!(reg)]);
    }
    Ok(true)
}
fn status(q: &Value, opts: &Value) -> Value {
    let mut out = json!({"ok":true,"total":rows(&q["tasks"]).len(),"paused":q["paused"]==true,"done":0,"running":0,"pending":0,"failed":0});
    let mut total = 0u64;
    let mut downloaded = 0u64;
    let mut tasks = vec![];
    for t in rows(&q["tasks"]) {
        let st = string(&t["status"]);
        out[st] = json!(out[st].as_u64().unwrap_or(0) + 1);
        let n = t["byteCount"].as_u64().unwrap_or(0);
        total = total.saturating_add(n);
        if st == "done" {
            downloaded = downloaded.saturating_add(n)
        }
        let f = string(&opts["filter"]);
        if f.is_empty() || f == "all" || f == st {
            tasks.push(t)
        }
    }
    let limit = (opts["limit"].as_u64().unwrap_or(50) as usize).clamp(1, 200);
    let offset = opts["offset"].as_u64().unwrap_or_default() as usize;
    let offset = if offset >= tasks.len() {
        tasks.len().saturating_sub(1) / limit * limit
    } else {
        offset
    };
    out["totalBytes"] = json!(total);
    out["downloadedBytes"] = json!(downloaded);
    out["offset"] = json!(offset);
    out["limit"] = json!(limit);
    out["filteredTotal"] = json!(tasks.len());
    out["tasks"] = json!(tasks
        .into_iter()
        .skip(offset)
        .take(if opts["includeTasks"] == false {
            0
        } else {
            limit
        })
        .map(|t| {
            let mut row = t.clone();
            row["downloadedBytes"] = if row["status"] == "done" {
                row["byteCount"].clone()
            } else {
                json!(0)
            };
            row
        })
        .collect::<Vec<_>>());
    out
}
fn storage(c: &Context, clear: bool) -> Answer {
    let mut count = 0;
    let mut bytes = 0u64;
    let mut removed = 0;
    let p = safe_join(&c.profile, "native-thumbnails-v1")?;
    if p.exists() {
        for e in fs::read_dir(p).map_err(|e| e.to_string())?.flatten() {
            let f = e.path();
            if f.extension().and_then(|x| x.to_str()) != Some("thumb") {
                continue;
            }
            let Ok(m) = f.symlink_metadata() else {
                continue;
            };
            if !m.is_file() {
                continue;
            }
            if clear && fs::remove_file(&f).is_ok() {
                removed += 1;
                continue;
            }
            bytes += m.len();
            count += 1
        }
    }
    let snap = c.library()?.state();
    let mut libraries = vec![];
    for e in rows(&snap["libraries"]) {
        let Some(cat) = rows(&snap["catalogs"])
            .iter()
            .find(|cat| cat["libraryId"] == e["id"])
        else {
            libraries.push(json!({"id":e["id"],"kind":e["kind"],"name":e["name"],"loaded":false}));
            continue;
        };
        let mut n = 0;
        let mut originals = 0;
        let mut size = 0u64;
        let mut health =
            json!({"links":0,"missing":0,"cloud":0,"mismatch":0,"unchecked":0,"reconnected":0});
        for t in rows(&cat["library"]["assets"])
            .iter()
            .filter(|v| v["trashed"] != true)
        {
            let k = if t["kind"] == "link" {
                "links"
            } else {
                if t["available"] == true {
                    originals += 1
                }
                match string(&t["originalHealth"]) {
                    "cloud" => "cloud",
                    "mismatch" => "mismatch",
                    "reconnected" => "reconnected",
                    "unchecked" | "oversized" => "unchecked",
                    _ if t["available"] != true => "missing",
                    _ => "",
                }
            };
            if !k.is_empty() {
                health[k] = json!(health[k].as_u64().unwrap_or(0) + 1)
            }
            n += 1;
            size += t["byteCount"].as_u64().unwrap_or(0)
        }
        libraries.push(json!({"id":e["id"],"name":e["name"],"kind":e["kind"],"loaded":true,"count":n,"originals":originals,"bytes":size,"health":health}))
    }
    Ok(
        json!({"ok":true,"cache":{"bytes":bytes,"files":count,"count":count,"removed":removed},"libraries":libraries}),
    )
}
fn webpage(c: &Context, name: &str, x: &Value, y: &Value) -> Answer {
    let key = format!("offline-web:{}", string(x));
    if name.ends_with("-cancel") {
        c.take(&key);
        return Ok(json!({"ok":true}));
    }
    let finishing = name.ends_with("-finish");
    let work = if finishing {
        c.take(&key)
    } else {
        json!({"reference":x})
    };
    let reference = &work["reference"];
    let r = reference["registrationId"].as_str().ok_or(ERR)?;
    let k = reference["id"].as_str().ok_or(ERR)?;
    let asset = c.library()?.asset(r, k)?;
    let url = intake::web_url(string(&asset["sourceURL"]))?;
    if asset["kind"] != "link" {
        return Err("请选择网页素材".into());
    }
    let path = safe_join(
        &c.profile,
        &format!(
            "offline-web-v1/{}.json",
            sha256(format!("{r}\0{k}").as_bytes())
        ),
    )?;
    match name {
        "offline-web:get" => {
            if !path.exists() {
                return Ok(Value::Null);
            }
            let v = read_json(&path)?;
            if v["sourceURL"] == url.as_str() && v["id"] == k && v["registrationId"] == r {
                return Ok(v);
            }
            Ok(Value::Null)
        }
        "offline-web:open" => Ok(json!({"url":url.as_str()})),
        "offline-web:remove" => {
            if path.exists() {
                fs::remove_file(path).map_err(|e| e.to_string())?
            }
            Ok(json!({"ok":true}))
        }
        "offline-web:capture-start" => {
            let (data, mime) = intake::download(url.as_str(), 4 * 1024 * 1024)?;
            if !(mime.starts_with("text/") || mime.starts_with("application/xhtml")) {
                return Err("无法提取此网页正文。".into());
            }
            let token = id();
            let html = String::from_utf8_lossy(&data);
            let html = if mime.starts_with("text/plain") {
                format!(
                    "<pre>{}</pre>",
                    html.replace('&', "&amp;").replace('<', "&lt;")
                )
            } else {
                html.to_string()
            };
            c.set(
                &format!("offline-web:{token}"),
                json!({"reference":x,"url":url.as_str()}),
            );
            Ok(json!({"token":token,"html":html,"finalURL":url.as_str()}))
        }
        "offline-web:capture-finish" => {
            if work["url"] != url.as_str() {
                return Err("素材网址发生变化".into());
            }
            let blocks:Vec<_>=rows(&y["blocks"]).iter().filter(|v|matches!(string(&v["kind"]),"paragraph"|"heading"|"quote"|"code"|"item")&&v["text"].is_string()).take(4096).map(|v|json!({"kind":v["kind"],"text":string(&v["text"]).chars().take(24000).collect::<String>(),"level":v["level"].as_u64().unwrap_or(2).clamp(1,6)})).collect();
            if blocks.is_empty() || y.to_string().len() > 4 * 1024 * 1024 {
                return Err("未提取到有效的网页正文".into());
            }
            let links: Vec<_> = rows(&y["links"])
                .iter()
                .filter_map(|v| {
                    let u = intake::web_url(url.join(string(&v["url"])).ok()?.as_str()).ok()?;
                    Some(json!({"url":u.as_str(),"label":v["label"]}))
                })
                .take(512)
                .collect();
            let v = json!({"version":1,"id":k,"registrationId":r,"sourceURL":url.as_str(),"finalURL":url.as_str(),"capturedAt":now(),"title":y["title"].as_str().unwrap_or(string(&asset["name"])),"byline":string(&y["byline"]),"blocks":blocks,"links":links,"truncated":y["truncated"]==true});
            write_json(&path, &v)?;
            Ok(v)
        }
        _ => Err(ERR.into()),
    }
}
pub fn handle(c: &Context, name: &str, a: &[Value]) -> Answer {
    let x = arg(a, 0);
    let y = arg(a, 1);
    let reg = string(x);
    if name.starts_with("offline-web:") {
        return webpage(c, name, x, y);
    }
    if name.starts_with("storage:") {
        return storage(c, name == "storage:clear-thumbnails");
    }
    if c.get("cloud-error") == true {
        return Err("原件记录读取失败，请关闭旧版后再试。".into());
    }
    let _g = c.cloud_lock.lock().map_err(|_| ERR)?;
    let mut db = c.get("cloud");
    if name == "cloud-originals:status" {
        return Ok(status(&db[reg], y));
    }
    let lib = c.library()?.entry(reg)?.clone();
    if !matches!(string(&lib["kind"]), "jiancang" | "eagle") {
        return Err("请选择同步库或 Eagle 库".into());
    }
    if db[reg].is_null() {
        db[reg] = json!({"library":lib["libraryId"],"tasks":[],"paused":false})
    }
    let q = &mut db[reg];
    if q["library"] != lib["libraryId"] {
        return Err("素材库已变化".into());
    }
    let tasks = q["tasks"].as_array_mut().ok_or(ERR)?;
    let out = match name {
        "cloud-originals:start" => {
            let library = c.library()?;
            let wanted = y["ids"]
                .as_array()
                .or_else(|| y["assetIds"].as_array())
                .map(|v| v.iter().filter_map(Value::as_str).collect::<HashSet<_>>());
            let mut indexes: HashMap<String, usize> = tasks
                .iter()
                .enumerate()
                .map(|(i, t)| (string(&t["id"]).to_owned(), i))
                .collect();
            let mut added = 0usize;
            let mut already = 0;
            for asset in library.assets(reg) {
                let k = string(&asset["id"]);
                if asset["trashed"] == true
                    || asset["kind"] == "link"
                    || wanted.as_ref().is_some_and(|v| !v.contains(k))
                {
                    continue;
                }
                let task = json!({"id":k,"name":asset["name"],"byteCount":asset["byteCount"],"status":"pending"});
                if let Some(&i) = indexes.get(k) {
                    if matches!(string(&tasks[i]["status"]), "running" | "pending") {
                        already += 1;
                        continue;
                    }
                    tasks[i] = task
                } else {
                    indexes.insert(k.into(), tasks.len());
                    tasks.push(task)
                }
                added += 1;
            }
            if added + already == 0 {
                return Err("当前范围没有可取回的原件".into());
            }
            json!({"ok":true,"total":tasks.len(),"added":added,"alreadyQueued":already,"unavailable":wanted.map(|v|v.len().saturating_sub(added+already)).unwrap_or(0)})
        }
        "cloud-originals:retry" => {
            let mut n = 0;
            for t in tasks {
                if t["status"] == "failed" && (!y["id"].is_string() || t["id"] == y["id"]) {
                    t["status"] = json!("pending");
                    n += 1
                }
            }
            json!({"ok":true,"count":n})
        }
        "cloud-originals:remove-task" => {
            let i = tasks.iter().position(|t| t["id"] == *y).ok_or(ERR)?;
            json!({"ok":true,"removedStatus":tasks.remove(i)["status"]})
        }
        "cloud-originals:history-clear" => {
            let n = tasks.len();
            tasks.retain(|t| t["status"] != "done");
            json!({"ok":true,"count":n-tasks.len()})
        }
        "cloud-originals:pause" => {
            q["paused"] = json!(y == true);
            json!({"ok":true,"paused":q["paused"]})
        }
        "cloud-originals:copy-failures" => {
            let list: Vec<_> = tasks
                .iter()
                .filter(|t| t["status"] == "failed")
                .map(|t| format!("{}\t{}", string(&t["name"]), string(&t["message"])))
                .collect();
            return Ok(json!({"ok":true,"count":list.len(),"text":list.join("\r\n")}));
        }
        _ => return Err(ERR.into()),
    };
    persist(c, db, reg)?;
    Ok(out)
}

#[test]
fn synced_original_and_offline_document() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let c = Context::open(&base, &base.join("profile"), false, None).unwrap();
    let folder = base.join("sync");
    fs::create_dir_all(folder.join("changes")).unwrap();
    fs::create_dir_all(folder.join("blobs")).unwrap();
    write_json(&folder.join("library.json"),&json!({"libraryID":uuid::Uuid::new_v4().to_string(),"namingDeviceID":uuid::Uuid::new_v4().to_string(),"createdAt":777,"version":6,"format":"com.materialshelf.directory-sync"})).unwrap();
    let reg = c
        .call("library:choose", &[json!("jiancang"), json!(folder)])
        .unwrap()["activeLibraryId"]
        .clone();
    c.call("sync:configure-write", &[reg.clone(), json!(true)])
        .unwrap();
    let path = base.join("图片.jpg");
    fs::write(&path, b"same-id").unwrap();
    let k = c
        .library()
        .unwrap()
        .import(string(&reg), None, &path)
        .unwrap()["id"]
        .clone();
    c.set("cloud", json!({}));
    let run = |name: &str, options: Value| handle(&c, name, &[reg.clone(), options]).unwrap();
    assert_eq!(run("cloud-originals:start", json!({"ids":[k]}))["added"], 1);
    run("cloud-originals:pause", json!(true));
    assert!(!take_one(&c).unwrap());
    run("cloud-originals:pause", json!(false));
    assert!(take_one(&c).unwrap());
    assert_eq!(run("cloud-originals:status", Value::Null)["done"], 1);
    let original = c
        .library()
        .unwrap()
        .original(string(&reg), string(&k))
        .unwrap();
    fs::write(&original, b"corrupt").unwrap();
    run("cloud-originals:start", json!({"ids":[k]}));
    assert!(take_one(&c).unwrap());
    assert_eq!(run("cloud-originals:status", Value::Null)["failed"], 1);
    assert_eq!(
        run("cloud-originals:copy-failures", Value::Null)["count"],
        1
    );
    fs::write(&original, b"same-id").unwrap();
    assert_eq!(run("cloud-originals:retry", json!({"id":k}))["count"], 1);
    assert!(take_one(&c).unwrap());
    assert_eq!(run("cloud-originals:status", Value::Null)["done"], 1);
    let library = c
        .call("local:create", &[json!("网页"), json!(base)])
        .unwrap()["activeLibraryId"]
        .clone();
    let link=intake::do_import(&c,&json!({"id":id(),"targetId":library,"source":{"kind":"url","url":"https://example.com/article"}})).unwrap();
    let reference = json!({"id":link["id"],"registrationId":library});
    let token = id();
    c.set(
        &format!("offline-web:{token}"),
        json!({"reference":reference,"url":link["sourceURL"]}),
    );
    let snap=webpage(&c,"offline-web:capture-finish",&json!(token),&json!({"title":"离线文章","blocks":[{"kind":"paragraph","text":"正文"}],"links":[{"url":"javascript:bad()"},{"url":"https://example.com"}]})).unwrap();
    assert_eq!(rows(&snap["links"]).len(), 1);
    assert_eq!(
        webpage(&c, "offline-web:get", &reference, &Value::Null).unwrap(),
        snap
    );
    webpage(&c, "offline-web:remove", &reference, &Value::Null).unwrap();
    assert_eq!(
        webpage(&c, "offline-web:get", &reference, &Value::Null).unwrap(),
        Value::Null
    );
}
