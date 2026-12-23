//! Version 1 local backup archives. Originals in undo and redo histories are
//! part of the archive, even after a picture has been replaced.
use super::super::{safe_join, write_json};
use super::*;
use chrono::{Local, NaiveTime, SecondsFormat, TimeZone, Utc};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
const MANIFEST: &str = "jiancang-local.json";
const FULL: &str = "jiancang-local-backup";
const INCREMENTAL: &str = "jiancang-local-backup-snapshot";
const GROUP: &str = "jiancang-local-backup-group";
const GROUP_FILE: &str = "backup-group.json";
const INVALID: &str = "备份不完整或校验失败，请重新选择完整的见藏备份文件夹。";
const CHANGED: &str = "备份期间源文件发生变化，请重试。";
const PLANS: &str = "local-backup-plans.json";
const LOCAL: &str = "请选择一个见藏本地库。";
const BAD_PLAN: &str = "请检查增量备份的时间与存放位置。";
const LIMIT: u64 = 128 * MIB;
fn parse(bytes: &[u8]) -> Res<Value> {
    serde_json::from_slice(bytes).map_err(|_| INVALID.into())
}
fn read(root: &Path, rel: &str) -> Res<Value> {
    parse(&bounded(&safe_join(root, rel)?, LIMIT)?)
}
fn write(root: &Path, rel: &str, value: &Value) -> Res<()> {
    let data = serde_json::to_vec(value).map_err(|_| INVALID)?;
    if data.len() > LIMIT as usize {
        return Err(INVALID.into());
    }
    export::save(&safe_join(root, rel)?, &data)
}
fn digest(v: &str) -> bool {
    v.len() == 64
        && v.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn uuid(v: &Value) -> bool {
    s(v).len() == 36 && Uuid::parse_str(s(v)).is_ok()
}
fn references(m: &Value) -> Res<BTreeMap<String, u64>> {
    if m["version"] != 1
        || !uuid(&m["libraryId"])
        || s(&m["name"]).trim().is_empty()
        || !m["collections"].is_object()
        || !m["revision"].is_u64()
    {
        return Err(INVALID.into());
    }
    let mut map = BTreeMap::new();
    let mut add = |id: &str, v: &Value| -> Res<()> {
        if !digest(id) || v["id"] != id {
            return Err(INVALID.into());
        }
        let ext = v["extension"]
            .as_str()
            .filter(|t| {
                t.len() <= 16
                    && t.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            })
            .ok_or(INVALID)?;
        let mut relative = format!("originals/{id}");
        if let Some(ver) = v.get("fileVersion") {
            if !uuid(ver) {
                return Err(INVALID.into());
            }
            relative.push('-');
            relative.push_str(s(ver))
        }
        if !ext.is_empty() {
            relative.push('.');
            relative.push_str(ext)
        }
        let len = v["byteCount"].as_u64().ok_or(INVALID)?;
        if map.insert(relative, len).is_some_and(|old| old != len) {
            return Err(INVALID.into());
        }
        Ok(())
    };
    for (id, v) in m["assets"].as_object().ok_or(INVALID)? {
        add(id, v)?
    }
    let undo = m["undo"].as_array().ok_or(INVALID)?;
    let redo = m["redo"]["entries"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|e| [&e["before"], &e["after"]]);
    for row in undo.iter().chain(redo) {
        for pair in row["assets"].as_array().into_iter().flatten() {
            if !pair[1].is_null() {
                add(s(&pair[0]), &pair[1])?
            }
        }
    }
    Ok(map)
}
fn progress(ctx: &Context, restore: bool, files: usize, size: u64, done: usize, bytes: u64) {
    put(
        ctx,
        "backup-progress",
        json!({"operation":if restore{"restore"}else{"backup"},"phase":if done==files{"finishing"}else if restore{"verifying"}else{"copying"},"filesDone":done,"totalFiles":files,"bytesDone":bytes,"totalBytes":size}),
    );
}
fn copying(ctx: &Context, src: &Path, file: &mut impl Write, len: u64) -> Res<String> {
    let mut source = unique_file(src)?;
    let md = source.metadata().map_err(|_| CHANGED)?;
    if md.len() != len {
        return Err(CHANGED.into());
    }
    let mut buffer = vec![0u8; 1024 * 1024];
    let mut hash = Sha256::new();
    let mut copied = 0;
    let mut stamp = Instant::now();
    let before = u(&get(ctx, "backup-progress")["bytesDone"]);
    loop {
        if ctx.stopped() || get(ctx, "backup-cancel") == true {
            return Err(CANCELLED.into());
        }
        let count = source.read(&mut buffer).map_err(|_| CHANGED)?;
        if count == 0 {
            break;
        }
        copied += count as u64;
        if copied > len {
            return Err(CHANGED.into());
        }
        hash.update(&buffer[..count]);
        file.write_all(&buffer[..count]).map_err(|_| WRITE_ERROR)?;
        if stamp.elapsed().as_millis() > 200 {
            let mut p = get(ctx, "backup-progress");
            if p.is_object() {
                p["bytesDone"] = json!(before.saturating_add(copied).min(u(&p["totalBytes"])));
                put(ctx, "backup-progress", p)
            }
            stamp = Instant::now();
        }
    }
    if copied != len || md.modified().ok() != src.metadata().and_then(|m| m.modified()).ok() {
        return Err(CHANGED.into());
    }
    Ok(format!("{:x}", hash.finalize()))
}
fn local(ctx: &Context, r: &str) -> Res<Value> {
    let entry = ctx.library()?.entry(r)?.clone();
    if entry["kind"] != "local" || !uuid(&entry["libraryId"]) {
        return Err(LOCAL.into());
    }
    Ok(entry)
}
fn group(root: &Path) -> Res<Value> {
    let g = read(root, GROUP_FILE)?;
    if g["format"] != GROUP
        || g["version"] != 1
        || !uuid(&g["libraryId"])
        || !uuid(&g["groupId"])
        || !safe_join(root, "objects")?.is_dir()
        || !safe_join(root, "snapshots")?.is_dir()
    {
        return Err(INVALID.into());
    }
    Ok(g)
}
fn timestamp(id: &str) -> Res<String> {
    let (ms, uuid) = id.split_once('-').ok_or(INVALID)?;
    if ms.len() != 13
        || !ms.bytes().all(|c| c.is_ascii_digit())
        || uuid.len() != 36
        || Uuid::parse_str(uuid).is_err()
    {
        return Err(INVALID.into());
    }
    Ok(Utc
        .timestamp_millis_opt(ms.parse().map_err(|_| INVALID)?)
        .single()
        .ok_or(INVALID)?
        .to_rfc3339_opts(SecondsFormat::Millis, true))
}
fn snapshots(root: &Path) -> Res<Vec<Value>> {
    let mut entries = vec![];
    for item in safe_join(root, "snapshots")?
        .read_dir()
        .map_err(|_| INVALID)?
        .flatten()
    {
        if !item.file_type().is_ok_and(|v| v.is_file()) {
            continue;
        }
        let name = item.file_name();
        let Some(id) = name.to_str().and_then(|n| n.strip_suffix(".json")) else {
            continue;
        };
        if let Ok(date) = timestamp(id) {
            entries.push(json!({"id":id,"createdAt":date}));
        }
    }
    entries.sort_by(|a, b| s(&b["id"]).cmp(s(&a["id"])));
    Ok(entries)
}
fn size_total(refs: &BTreeMap<String, u64>, base: u64) -> Res<u64> {
    refs.values().try_fold(base, |a, v| {
        a.checked_add(*v).ok_or_else(|| INVALID.to_string())
    })
}
fn copy_backup(ctx: &Context, e: &Value, parent: &Path, plan: Option<&Value>) -> Res<Value> {
    let root = Path::new(s(&e["root"]));
    let name_file = safe_join(root, MANIFEST)?;
    let data = bounded(&name_file, LIMIT)?;
    let m = parse(&data)?;
    if m["libraryId"] != e["libraryId"] {
        return Err(LOCAL.into());
    }
    let refs = references(&m)?;
    let total = size_total(&refs, data.len() as u64)?;
    let files = refs.len() + 1;
    let mut done = data.len() as u64;
    let mut entries = vec![];
    let inc = plan.is_some();
    let dest = export::outside(ctx, parent)?;
    let stage = tempfile::tempdir_in(&dest).map_err(|_| WRITE_ERROR)?;
    let payload = if let Some(p) = plan {
        let g = group(&dest)?;
        if g["libraryId"] != e["libraryId"] || g["groupId"] != p["groupId"] {
            return Err(INVALID.into());
        }
        safe_join(&dest, "objects")?
    } else {
        let p = stage.path().join("payload");
        fs::create_dir_all(p.join("originals")).map_err(|_| WRITE_ERROR)?;
        p
    };
    let mut written = 0;
    let mut count = 0;
    let mut add = |rel: &str, len: u64, hash: String, stage: NamedTempFile| -> Res<()> {
        let file = safe_join(&payload, if inc { &hash } else { rel })?;
        if inc && file.exists() {
            if copying(ctx, &file, &mut io::sink(), len)? != hash {
                return Err(INVALID.into());
            }
        } else {
            export::publish(stage, &file)?;
            written += len;
            count += 1;
        }
        entries.push(json!({"path":rel,"bytes":len,"sha256":hash}));
        Ok(())
    };
    let mut item = NamedTempFile::new_in(stage.path()).map_err(|_| WRITE_ERROR)?;
    item.write_all(&data).map_err(|_| WRITE_ERROR)?;
    add(MANIFEST, done, sha256(&data), item)?;
    progress(ctx, false, files, total, 1, done);
    for (i, (rel, len)) in refs.iter().enumerate() {
        let mut item = NamedTempFile::new_in(stage.path()).map_err(|_| WRITE_ERROR)?;
        let hash = copying(ctx, &safe_join(root, rel)?, &mut item, *len)?;
        add(rel, *len, hash, item)?;
        done += *len;
        progress(ctx, false, files, total, i + 2, done);
    }
    if bounded(&name_file, LIMIT)? != data {
        return Err(CHANGED.into());
    }
    let mut inventory = json!({"format":FULL,"version":1,"createdAt":super::super::now(),"libraryName":m["name"],"libraryId":e["libraryId"],"files":entries});
    let mut result = json!({"ok":true,"name":m["name"],"files":files,"bytes":total,"bytesWritten":written,"objectsWritten":count});
    if let Some(plan) = plan {
        let old = snapshots(&dest)?.into_iter().next();
        let unchanged = old.as_ref().is_some_and(|old| {
            read(&dest, &format!("snapshots/{}.json", s(&old["id"])))
                .is_ok_and(|v| v["groupId"] == plan["groupId"] && v["files"] == inventory["files"])
        });
        let snapshot = if unchanged {
            old.ok_or(INVALID)?
        } else {
            let id = format!("{}-{}", time_ms(), token());
            inventory["format"] = json!(INCREMENTAL);
            inventory["groupId"] = plan["groupId"].clone();
            inventory["createdAt"] = json!(timestamp(&id)?);
            write(&dest, &format!("snapshots/{id}.json"), &inventory)?;
            json!({"id":id,"createdAt":inventory["createdAt"]})
        };
        result["snapshot"] = snapshot;
        result["unchanged"] = json!(unchanged);
        result["directory"] = json!(dest);
    } else {
        write(stage.path(), "backup.json", &inventory)?;
        let label = format!(
            "{} - 见藏备份 {}",
            export::filename(s(&m["name"]), ""),
            Local::now().format("%Y%m%d-%H%M%S")
        );
        let folder = export::new_dir(&dest, &label)?;
        fs::rename(payload, folder.join("payload")).map_err(|_| WRITE_ERROR)?;
        fs::rename(stage.path().join("backup.json"), folder.join("backup.json"))
            .map_err(|_| WRITE_ERROR)?;
        result["directory"] = json!(folder);
    }
    Ok(result)
}
fn restore(
    ctx: &Context,
    name: &str,
    parent: &Path,
    root: &Path,
    snapshot: Option<(&Value, &str)>,
) -> Res<Value> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || export::filename(name, "") != name {
        return Err("请填写有效的新素材库名称。".into());
    }
    let dest = export::outside(ctx, parent)?;
    let root = export::outside(ctx, root)?;
    if dest.starts_with(&root) {
        return Err(INVALID.into());
    }
    let target = safe_join(&dest, name)?;
    if target.exists() {
        return Err("已有同名文件夹，请更改新素材库名称。".into());
    }
    let (inventory, folder) = if let Some((gid, id)) = snapshot {
        let t = timestamp(id)?;
        let g = group(&root)?;
        let inv = read(&root, &format!("snapshots/{id}.json"))?;
        if inv["format"] != INCREMENTAL
            || inv["createdAt"] != t
            || g["groupId"] != *gid
            || inv["groupId"] != *gid
            || inv["libraryId"] != g["libraryId"]
        {
            return Err(INVALID.into());
        }
        (inv, safe_join(&root, "objects")?)
    } else {
        let inv = read(&root, "backup.json")?;
        if inv["format"] != FULL {
            return Err(INVALID.into());
        }
        (inv, safe_join(&root, "payload")?)
    };
    if inventory["version"] != 1 {
        return Err(INVALID.into());
    }
    let mut index = HashMap::new();
    for item in inventory["files"].as_array().ok_or(INVALID)? {
        if !digest(s(&item["sha256"]))
            || !item["bytes"].is_u64()
            || index.insert(s(&item["path"]), item).is_some()
        {
            return Err(INVALID.into());
        }
    }
    let locate = |rel: &str| -> Res<(PathBuf, &Value)> {
        let item = index.get(rel).copied().ok_or(INVALID)?;
        Ok((
            safe_join(
                &folder,
                if snapshot.is_some() {
                    s(&item["sha256"])
                } else {
                    rel
                },
            )?,
            item,
        ))
    };
    let (p, v) = locate(MANIFEST)?;
    let data = bounded(&p, LIMIT)?;
    if sha256(&data) != v["sha256"] || data.len() as u64 != u(&v["bytes"]) {
        return Err(INVALID.into());
    }
    let mut m = parse(&data)?;
    if m["libraryId"] != inventory["libraryId"] || m["name"] != inventory["libraryName"] {
        return Err(INVALID.into());
    }
    let refs = references(&m)?;
    if refs.len() + 1 != index.len() {
        return Err(INVALID.into());
    }
    let mut done = data.len() as u64;
    let total = size_total(&refs, done)?;
    let stage = tempfile::tempdir_in(&dest).map_err(|_| WRITE_ERROR)?;
    fs::create_dir(stage.path().join("originals")).map_err(|_| WRITE_ERROR)?;
    progress(ctx, true, index.len(), total, 1, done);
    for (i, (rel, len)) in refs.iter().enumerate() {
        let (src, item) = locate(rel)?;
        let mut file = File::create_new(safe_join(stage.path(), rel)?).map_err(|_| WRITE_ERROR)?;
        if *len != u(&item["bytes"]) || copying(ctx, &src, &mut file, *len)? != item["sha256"] {
            return Err(INVALID.into());
        }
        file.sync_all().map_err(|_| WRITE_ERROR)?;
        done += *len;
        progress(ctx, true, index.len(), total, i + 2, done);
    }
    m["name"] = json!(name);
    m["libraryId"] = json!(token());
    write(stage.path(), MANIFEST, &m)?;
    fs::create_dir(&target).map_err(|_| WRITE_ERROR)?;
    for leaf in ["originals", MANIFEST] {
        fs::rename(stage.path().join(leaf), target.join(leaf)).map_err(|_| WRITE_ERROR)?
    }
    let state = ctx
        .library()?
        .handle("library:choose", &[json!("local"), json!(target)])
        .unwrap_or_default();
    let entry = state["libraries"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|i| i["libraryId"] == m["libraryId"]);
    Ok(
        json!({"ok":true,"directory":target,"libraryId":m["libraryId"],"name":name,"files":index.len(),"bytes":total,"state":state,"registrationId":entry.map(|e|&e["id"]),"message":if entry.is_some(){"备份已恢复。"}else{"备份已恢复，请从「打开本地库」添加恢复后的文件夹。"}}),
    )
}

fn plans(ctx: &Context) -> Res<Vec<Value>> {
    let file = safe_join(&ctx.profile, PLANS)?;
    if !file.exists() {
        return Ok(vec![]);
    }
    let mut value = parse(&bounded(&file, MIB)?)?;
    if value["version"] != 1 {
        return Err(BAD_PLAN.into());
    }
    value["plans"]
        .take()
        .as_array()
        .cloned()
        .ok_or_else(|| BAD_PLAN.into())
}
fn plan(ctx: &Context, e: &Value) -> Res<Value> {
    Ok(plans(ctx)?
        .into_iter()
        .find(|v| v["id"] == e["id"] && v["libraryId"] == e["libraryId"])
        .unwrap_or_default())
}
fn save_plan(ctx: &Context, p: &Value) -> Res<()> {
    let mut records = plans(ctx)?;
    records.retain(|v| v["id"] != p["id"]);
    records.push(p.clone());
    write_json(
        &safe_join(&ctx.profile, PLANS)?,
        &json!({"version":1,"plans":records}),
    )
}
fn next_run(p: &Value) -> Res<Value> {
    let t = NaiveTime::parse_from_str(s(&p["time"]), "%H:%M").map_err(|_| BAD_PLAN)?;
    if !p["enabled"].as_bool().ok_or(BAD_PLAN)? {
        return Ok(Value::Null);
    }
    let now = Local::now();
    for i in 0..=2 {
        let date = now.date_naive() + chrono::Days::new(i);
        if let Some(at) = Local
            .from_local_datetime(&date.and_time(t))
            .earliest()
            .filter(|v| *v > now)
        {
            return Ok(json!(at.timestamp_millis()));
        }
    }
    Err(BAD_PLAN.into())
}
fn configure(ctx: &Context, e: &Value, settings: &Value, dir: &Value) -> Res<Value> {
    let old = plan(ctx, e)?;
    let mut p = json!({"id":e["id"],"libraryId":e["libraryId"],"enabled":settings["enabled"],"time":settings["time"],"groupId":old["groupId"],"directory":old["directory"],"last":old["last"]});
    p["nextAt"] = next_run(&p)?;
    if !dir.is_null() {
        let mut path = export::outside(ctx, Path::new(s(dir)))?;
        if !safe_join(&path, GROUP_FILE)?.exists() {
            path = safe_join(&path, &format!("见藏增量备份 {}", s(&e["libraryId"])))?;
        }
        if !path.exists() {
            fs::create_dir(&path).map_err(|_| WRITE_ERROR)?;
            for child in ["snapshots", "objects"] {
                fs::create_dir(path.join(child)).map_err(|_| WRITE_ERROR)?;
            }
            write(
                &path,
                GROUP_FILE,
                &json!({"version":1,"format":GROUP,"libraryId":e["libraryId"],"groupId":token()}),
            )?;
        }
        let g = group(&path)?;
        if g["libraryId"] != e["libraryId"] {
            return Err(BAD_PLAN.into());
        }
        if g["groupId"] != old["groupId"] {
            p["last"] = Value::Null;
        }
        p["groupId"] = g["groupId"].clone();
        p["directory"] = json!(path);
    }
    if !uuid(&p["groupId"]) {
        return Err(BAD_PLAN.into());
    }
    save_plan(ctx, &p)?;
    Ok(json!({"plan":p,"running":false}))
}
fn run(ctx: &Context, e: &Value) -> Res<Value> {
    let mut p = plan(ctx, e)?;
    if p.is_null() {
        return Err(BAD_PLAN.into());
    }
    put(ctx, "backup-running", e["id"].clone());
    let result = copy_backup(ctx, e, Path::new(s(&p["directory"])), Some(&p));
    let at = time_ms();
    p["last"] = match &result {
        Ok(v) => {
            json!({"at":at,"state":if v["unchanged"]==true{"unchanged"}else{"complete"},"bytesWritten":v["bytesWritten"]})
        }
        Err(err) if err == CANCELLED => json!({"at":at,"state":"cancelled"}),
        Err(err) => json!({"at":at,"state":"failed","message":err}),
    };
    p["nextAt"] = next_run(&p)?;
    save_plan(ctx, &p)?;
    result
}
pub(super) fn start(ctx: &Context) {
    let ctx = ctx.clone();
    std::thread::spawn(move || {
        while !ctx.stopped() {
            if let Ok(records) = plans(&ctx) {
                for record in records {
                    if ctx.stopped() {
                        return;
                    }
                    if record["enabled"] == true
                        && record["nextAt"]
                            .as_i64()
                            .is_some_and(|t| t > 0 && t <= time_ms())
                    {
                        let _ = handle(&ctx, "local-backup:run", &[record["id"].clone()]);
                    }
                }
            }
            for _ in 0..30 {
                if ctx.stopped() {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
        }
    });
}
pub(super) fn handle(ctx: &Context, op: &str, args: &[Value]) -> Res<Value> {
    let x = a(args, 0);
    let y = a(args, 1);
    let z = a(args, 2);
    match op {
        "local-backup:status" => return Ok(get(ctx, "backup-progress")),
        "local-backup:cancel" => {
            put(ctx, "backup-cancel", json!(true));
            return Ok(json!({"ok":true}));
        }
        "local-backup:plan" => {
            let e = local(ctx, s(x))?;
            let running = get(ctx, "backup-running") == e["id"];
            return Ok(
                json!({"plan":plan(ctx,&e)?,"running":running,"progress":if running{get(ctx,"backup-progress")}else{Value::Null}}),
            );
        }
        "local-backup:snapshots" => {
            let dir = export::outside(ctx, Path::new(s(x)))?;
            let g = group(&dir)?;
            let key = token();
            put(
                ctx,
                "backup-source",
                json!({"directory":dir,"groupId":g["groupId"],"token":key}),
            );
            return Ok(json!({"ok":true,"directory":dir,"snapshots":snapshots(&dir)?,"token":key}));
        }
        _ => {}
    }
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.try_lock().map_err(|_| "备份操作正在进行。")?;
    put(ctx, "backup-cancel", Value::Null);
    let result = (|| match op {
        "local-backup:configure" => configure(ctx, &local(ctx, s(x))?, y, z),
        "local-backup:create" => copy_backup(ctx, &local(ctx, s(x))?, Path::new(s(y)), None),
        "local-backup:run" => run(ctx, &local(ctx, s(x))?),
        "local-backup:restore" => restore(ctx, s(x), Path::new(s(y)), Path::new(s(z)), None),
        "local-backup:restore-snapshot" => {
            let source = get(ctx, "backup-source");
            if source["token"] != *y || !y.is_string() {
                return Err(INVALID.into());
            }
            restore(
                ctx,
                s(x),
                Path::new(s(a(args, 3))),
                Path::new(s(&source["directory"])),
                Some((&source["groupId"], s(z))),
            )
        }
        _ => Err(INVALID.into()),
    })();
    for key in ["backup-running", "backup-progress", "backup-cancel"] {
        put(ctx, key, Value::Null)
    }
    match result {
        Err(e) if e == CANCELLED => Ok(json!({"cancelled":true})),
        v => v,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn references_preserve_revisions() {
        let id = "a".repeat(64);
        let previous = token();
        let mut v = json!({"version":1,"revision":1,"libraryId":token(),"name":"test","collections":{},"assets":{id.clone():{"id":id,"extension":"jpg","byteCount":4}},"undo":[{"assets":[[id,{"id":id,"extension":"png","fileVersion":previous,"byteCount":8}]]}]});
        assert_eq!(references(&v).unwrap().len(), 2);
        v["undo"][0]["assets"][0][1]["extension"] = json!("../foo");
        assert!(references(&v).is_err())
    }
    #[test]
    fn dates() {
        assert!(timestamp(&format!("{}-{}", time_ms(), token())).is_ok());
        assert!(timestamp("../foo").is_err());
        assert!(next_run(&json!({"time":"25:50","enabled":true})).is_err());
        assert!(
            next_run(&json!({"time":"19:22","enabled":true}))
                .unwrap()
                .as_i64()
                .unwrap()
                > time_ms()
        )
    }
}

#[cfg(test)]
#[test]
fn full_incremental_and_tamper_checks() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let c = Context::open(&base.join("app"), &base.join("profile"), false, None).unwrap();
    let source = base.join("test.jpg");
    fs::write(&source, b"old").unwrap();
    let state = c
        .library()
        .unwrap()
        .handle("local:create", &[json!("本地库"), json!(base)])
        .unwrap();
    let reg = state["activeLibraryId"].clone();
    let r = s(&reg);
    let asset = c.library().unwrap().import(r, None, &source).unwrap();
    let id = s(&asset["id"]);
    fs::write(&source, b"new").unwrap();
    c.library()
        .unwrap()
        .replace_picture(r, id, &source, 64, 64, s(&asset["mediaRevision"]))
        .unwrap();
    let backup = handle(&c, "local-backup:create", &[reg.clone(), json!(base)]).unwrap();
    assert_eq!(backup["files"], 3);
    let plan = handle(
        &c,
        "local-backup:configure",
        &[
            reg.clone(),
            json!({"enabled":true,"time":"09:00"}),
            json!(base),
        ],
    )
    .unwrap();
    let first = handle(&c, "local-backup:run", &[reg.clone()]).unwrap();
    assert_eq!(first["objectsWritten"], 3);
    let second = handle(&c, "local-backup:run", &[reg.clone()]).unwrap();
    assert_eq!(second["unchanged"], true);
    let snapshots = handle(
        &c,
        "local-backup:snapshots",
        &[plan["plan"]["directory"].clone()],
    )
    .unwrap();
    let restore = handle(
        &c,
        "local-backup:restore-snapshot",
        &[
            json!("新库"),
            snapshots["token"].clone(),
            snapshots["snapshots"][0]["id"].clone(),
            json!(base),
        ],
    )
    .unwrap();
    let new_reg = s(&restore["registrationId"]);
    assert!(!new_reg.is_empty());
    assert_eq!(
        fs::read(c.library().unwrap().original(new_reg, id).unwrap()).unwrap(),
        b"new"
    );
    c.library()
        .unwrap()
        .mutate(new_reg, &json!({"action":"undo"}))
        .unwrap();
    assert_eq!(
        fs::read(c.library().unwrap().original(new_reg, id).unwrap()).unwrap(),
        b"old"
    );
    let folder = Path::new(s(&backup["directory"]));
    let original = folder
        .join("payload/originals")
        .read_dir()
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    fs::write(original, b"bad").unwrap();
    assert!(handle(
        &c,
        "local-backup:restore",
        &[json!("无效"), json!(base), backup["directory"].clone()]
    )
    .is_err());
    assert!(!base.join("无效").exists());
    assert_eq!(
        fs::read(c.library().unwrap().original(r, id).unwrap()).unwrap(),
        b"new"
    );
}
