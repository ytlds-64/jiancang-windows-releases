use super::*;
use std::ffi::{c_char, c_int, c_void, CStr, CString};

// Windows' inbox SQLite is used only for SELECTs on the previous import databases.
// No schema changes, extension loading or user-supplied queries.
type Handle = *mut c_void;
#[cfg_attr(windows, link(name = "winsqlite3"))]
#[cfg_attr(not(windows), link(name = "sqlite3"))]
extern "C" {
    fn sqlite3_open_v2(
        name: *const c_char,
        db: *mut Handle,
        flags: c_int,
        vfs: *const c_char,
    ) -> c_int;
    fn sqlite3_prepare_v2(
        db: Handle,
        sql: *const c_char,
        size: c_int,
        statement: *mut Handle,
        tail: *mut *const c_char,
    ) -> c_int;
    fn sqlite3_column_count(stmt: Handle) -> c_int;
    fn sqlite3_step(stmt: Handle) -> c_int;
    fn sqlite3_column_text(stmt: Handle, n: c_int) -> *const c_char;
    fn sqlite3_finalize(stmt: Handle) -> c_int;
    fn sqlite3_close(db: Handle) -> c_int;
}
fn stamp(p: &Path) -> Result<Option<(u64, std::time::SystemTime)>, String> {
    match p.symlink_metadata() {
        Ok(m) if m.is_file() => Ok(Some((m.len(), m.modified().map_err(|e| e.to_string())?))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err("不能访问旧版队列。".into()),
    }
}
pub(super) fn read(dbfile: &Path, sql: &'static str) -> Result<Vec<Vec<String>>, String> {
    if !dbfile.try_exists().map_err(|e| e.to_string())? {
        return Ok(Vec::new());
    }
    if !dbfile
        .symlink_metadata()
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err("导入记录不是普通文件".into());
    }
    // Read a private snapshot so SQLite cannot create sidecars or perform recovery
    // in the original profile. A changed snapshot is retried after the old app quits.
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let snapshot = tmp.path().join("legacy.sqlite");
    let mut sources = vec![];
    for suffix in ["", "-journal", "-wal"] {
        let mut path = dbfile.as_os_str().to_owned();
        path.push(suffix);
        let path = PathBuf::from(path);
        let before = stamp(&path)?;
        if before.is_some() {
            fs::copy(&path, tmp.path().join(format!("legacy.sqlite{suffix}")))
                .map_err(|e| e.to_string())?;
        }
        sources.push((path, before));
    }
    for (path, before) in sources {
        if stamp(&path)? != before {
            return Err("旧版队列仍在修改，请退出旧版。".into());
        }
    }
    let name = CString::new(snapshot.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    let sql = CString::new(sql).unwrap();
    let mut db = std::ptr::null_mut();
    let mut stmt = std::ptr::null_mut();
    let mut rows = Vec::new();
    let mut bytes = 0;
    // All column data is owned before step/finalize. SQLite owns both opaque pointers.
    unsafe {
        let mut rc = sqlite3_open_v2(name.as_ptr(), &mut db, 2, std::ptr::null());
        if rc == 0 {
            rc = sqlite3_prepare_v2(db, sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut())
        }
        if rc == 0 && !stmt.is_null() {
            loop {
                rc = sqlite3_step(stmt);
                if rc != 100 {
                    break;
                }
                let mut row = Vec::new();
                for n in 0..sqlite3_column_count(stmt) {
                    let p = sqlite3_column_text(stmt, n);
                    let s = if p.is_null() {
                        String::new()
                    } else {
                        CStr::from_ptr(p).to_string_lossy().into_owned()
                    };
                    bytes += s.len();
                    row.push(s);
                }
                if bytes > 96 * 1024 * 1024 || rows.len() > 100000 {
                    break;
                }
                rows.push(row);
            }
        }
        if !stmt.is_null() {
            sqlite3_finalize(stmt);
        }
        if !db.is_null() {
            sqlite3_close(db);
        }
        if rc != 101 {
            return Err(format!("无法读取旧导入记录（{rc}），请关闭旧版再试。"));
        }
    }
    Ok(rows)
}
fn optional(s: &str) -> Option<&str> {
    (!s.is_empty()).then_some(s)
}
pub fn queue(profile: &Path) -> Answer {
    let mut result = json!({"tasks":[],"watches":[],"paused":{}});
    let root = profile.join("local-imports-v1");
    let db = root.join("queue.sqlite");
    for r in read(&db,"SELECT id,asset_id,batch_id,target_id,collection_id,name,source_json,status,error,result_id FROM tasks ORDER BY position")?{
  let mut source:Value=if r[7]=="done" {Value::Null} else {serde_json::from_str(&r[6]).map_err(|e|e.to_string())?};
  if matches!(string(&source["kind"]),"staged-video"|"buffer"){
   let ext=if source["kind"]=="buffer"{"png"}else{"video"};
   source["path"]=json!(safe_join(&root.join("clipboard"),&format!("{}.{ext}",r[0]))?);
  }
  result["tasks"].as_array_mut().unwrap().push(json!({"id":r[0],"assetId":r[1],"batchId":r[2],"targetId":r[3],"collectionId":optional(&r[4]),"name":r[5],"source":source,"status":r[7],"error":optional(&r[8]),"resultId":optional(&r[9])}));
 }
    for r in read(&db, "SELECT target_id FROM paused_targets")? {
        result["paused"][&r[0]] = json!(true)
    }
    for r in read(
        &profile.join("folder-inbox-v1/folder-inbox.sqlite"),
        "SELECT id,source,target_id,collection_id,recursive,paused,queued FROM watches",
    )? {
        result["watches"].as_array_mut().unwrap().push(json!({"id":r[0],"sourcePath":r[1],"targetId":r[2],"collectionId":optional(&r[3]),"recursive":r[4]=="1","paused":r[5]=="1","queued":r[6].parse::<usize>().unwrap_or_default(),"initial":true,"known":{},"waiting":0}));
    }
    Ok(result)
}
pub fn migrate(profile: &Path) -> Result<(), String> {
    let receipt = profile.join("electron-profile-migration-v1.json");
    if receipt.exists() || profile.join("library.json").exists() {
        return Ok(());
    }
    let Some(appdata) = std::env::var_os("APPDATA") else {
        return Ok(());
    };
    let old = PathBuf::from(appdata).join("见藏");
    if old == profile || !old.is_dir() {
        return Ok(());
    }
    for name in [
        "library.json",
        "browser-capture.json",
        "browser-capture-rules.json",
        "browser-capture-history.json",
        "asset-suggestions.json",
    ] {
        let dest = profile.join(name);
        if dest.exists() {
            continue;
        }
        let from = safe_join(&old, name)?;
        if !from.is_file() {
            continue;
        }
        let mut val = read_json(&from)?;
        if name == "asset-suggestions.json" {
            val["keyCipher"] = Value::Null;
            for k in ["compatible", "lmstudio"] {
                if val[k].is_object() {
                    val[k]["keyCipher"] = Value::Null;
                }
            }
        }
        if name == "browser-capture.json" {
            val["tokens"] = json!([])
        }
        write_json(&dest, &val)?;
    }
    write_json(&receipt, &json!({"version":1}))
}
pub fn presets(ctx: &Context) -> Answer {
    let mut out = json!({"presets":{},"skipped":0});
    if !ctx.production {
        return Ok(out);
    }
    let Some(roaming) = std::env::var_os("APPDATA") else {
        return Ok(out);
    };
    let path = PathBuf::from(roaming).join("见藏/Local Storage/leveldb");
    if !path.is_dir() {
        return Ok(out);
    }
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut budget = 128 * 1024 * 1024u64;
    for file in fs::read_dir(&path).map_err(|e| e.to_string())? {
        let file = file.map_err(|e| e.to_string())?;
        let p = file.path();
        let meta = p.symlink_metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() || file.file_name() == "LOCK" {
            continue;
        }
        budget = budget.checked_sub(meta.len()).ok_or("旧设置过大")?;
        fs::copy(&p, tmp.path().join(file.file_name())).map_err(|e| e.to_string())?;
    }
    let mut opts = rusty_leveldb::Options::default();
    opts.create_if_missing = false;
    let mut db =
        rusty_leveldb::DB::open(tmp.path(), opts).map_err(|_| "请先关闭旧版再读取预设。")?;
    for key in [
        "jiancang-rename-presets-v1",
        "jiancang-export-presets-v1:originals",
        "jiancang-export-presets-v1:conversion",
    ] {
        for tag in [1u8, 0] {
            let mut k = b"_jiancang://app\0".to_vec();
            k.push(tag);
            for b in key.bytes() {
                k.push(b);
                if tag == 0 {
                    k.push(0)
                }
            }
            let Some(bytes) = db.get(&k) else { continue };
            let Some((t, body)) = bytes.split_first() else {
                continue;
            };
            let s = if *t == 1 {
                body.iter().map(|b| char::from(*b)).collect::<String>()
            } else {
                String::from_utf16_lossy(
                    &body
                        .chunks_exact(2)
                        .map(|b| u16::from_le_bytes([b[0], b[1]]))
                        .collect::<Vec<_>>(),
                )
            };
            if let Ok(Value::Array(mut rows)) = serde_json::from_str(&s) {
                let n = rows.len();
                rows.retain(|v| {
                    let name = string(&v["name"]);
                    !name.trim().is_empty()
                        && name.chars().count() <= 64
                        && !name.chars().any(char::is_control)
                        && (v["settings"].is_object() || v["rule"].is_object())
                });
                rows.truncate(if key.contains("rename") { 256 } else { 64 });
                out["skipped"] =
                    json!(out["skipped"].as_u64().unwrap_or(0) + (n - rows.len()) as u64);
                out["presets"][key] = json!(rows);
            }
            break;
        }
    }
    Ok(out)
}
