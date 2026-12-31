use super::*;
fn setup() -> (tempfile::TempDir, Catalog, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let c = Catalog::open(&base.join("profile")).unwrap();
    let source = base.join("样本.jpg");
    fs::write(&source, b"catalog-original").unwrap();
    (dir, c, source)
}
fn local_catalog(c: &mut Catalog, source: &Path) {
    c.handle("local:create", &[json!("图集"), json!(source.parent())])
        .unwrap();
}
fn sync_catalog(c: &mut Catalog, source: &Path) -> (PathBuf, String) {
    let base = source.parent().unwrap().join("同步");
    fs::create_dir(&base).unwrap();
    let library = id();
    for d in ["changes", "blobs"] {
        folder(&base, d).unwrap();
    }
    let header = json!({"libraryID":library,"namingDeviceID":id(),"createdAt":777,"version":6,"format":"com.materialshelf.directory-sync"});
    save(&base, "library.json", &header, false).unwrap();
    let state = c
        .handle("library:choose", &[json!("jiancang"), json!(base)])
        .unwrap();
    assert_eq!(state["library"]["directoryName"], "同步");
    let k = s(&state["activeLibraryId"]).to_string();
    assert!(c.import(&k, None, source).is_err());
    c.handle("sync:configure-write", &[json!(k), json!(true)])
        .unwrap();
    (base, k)
}
#[test]
fn local_import_edit_group_undo_redo_and_reopen() {
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let folder = c
        .mutate("", &json!({"action":"createCollection","name":"摄影"}))
        .unwrap()["id"]
        .clone();
    let a = c
        .import_with(
            "",
            folder.as_str(),
            &source,
            &json!({"jobId":"job1","tags":["蓝","蓝","红"]}),
        )
        .unwrap();
    let k = s(&a["id"]);
    assert_eq!(a["tags"], json!(["蓝", "红"]));
    assert_eq!(
        c.import_with("", None, &source, &json!({"jobId":"job1"}))
            .unwrap()["id"],
        k
    );
    assert_eq!(c.assets("").len(), 1);
    c.mutate(
        "",
        &json!({"action":"edit","ids":[k],"rating":4,"favorite":true,"addTags":["风景"]}),
    )
    .unwrap();
    c.mutate("", &json!({"action":"undo"})).unwrap();
    assert_eq!(c.asset("", k).unwrap()["rating"], 0);
    c.mutate("", &json!({"action":"redo"})).unwrap();
    let mut c = Catalog::open(c.profile()).unwrap();
    assert_eq!(c.asset("", k).unwrap()["rating"], 4);
    c.mutate("", &json!({"action":"trash","ids":[k]})).unwrap();
    assert_eq!(c.asset("", k).unwrap()["trashed"], true);
    c.mutate("", &json!({"action":"restore","ids":[k]}))
        .unwrap();
    assert_eq!(
        fs::read(c.original("", k).unwrap()).unwrap(),
        b"catalog-original"
    );
    assert!(c
        .mutate(
            "",
            &json!({"action":"editCollection","id":folder,"parentId":folder})
        )
        .is_err());
}
#[test]
fn local_content_digest_tracks_actual_bytes_and_never_backfills_old_libraries() {
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let expected = sha256(b"catalog-original");
    let photo = c.import("", None, &source).unwrap();
    let key = s(&photo["id"]);
    assert_ne!(key, expected);
    assert_eq!(photo["sha256"], expected);
    assert!(photo.get("contentDigest").is_none());
    let path = c.original("", key).unwrap();
    let root = c.root("").unwrap();
    let manifest = root.join(MANIFEST);
    let before = fs::read(&manifest).unwrap();

    // Same length, different content. Only the file revision changed.
    fs::write(&path, b"catalog-modified").unwrap();
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000))
        .unwrap();
    c.refresh("").unwrap();
    let updated = c.asset("", key).unwrap();
    assert!(updated["available"] == true && updated.get("sha256").is_none());
    assert_eq!(fs::read(&manifest).unwrap(), before);

    // Legacy manifests don't have content digests. Opening remains read-only.
    let mut old: Value = serde_json::from_slice(&before).unwrap();
    old["assets"][key]
        .as_object_mut()
        .unwrap()
        .remove("contentDigest");
    save(&root, MANIFEST, &old, true).unwrap();
    let legacy = fs::read(&manifest).unwrap();
    c.refresh("").unwrap();
    assert!(c.asset("", key).unwrap().get("sha256").is_none());
    assert_eq!(fs::read(&manifest).unwrap(), legacy);
    let (_, sync) = sync_catalog(&mut c, &source);
    assert_eq!(c.import(&sync, None, &source).unwrap()["id"], expected);
}
#[test]
fn edited_picture_undo_keeps_both_originals() {
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let asset = c.import("", None, &source).unwrap();
    let key = s(&asset["id"]);
    let first = c.original("", key).unwrap();
    fs::write(&source, b"replacement").unwrap();
    assert!(c
        .replace_picture("", key, &source, 12, 24, "stale")
        .is_err());
    c.replace_picture("", key, &source, 12, 24, s(&asset["mediaRevision"]))
        .unwrap();
    let latest = c.original("", key).unwrap();
    assert_ne!(first, latest);
    assert_eq!(c.asset("", key).unwrap()["sha256"], sha256(b"replacement"));
    c.mutate("", &json!({"action":"undo"})).unwrap();
    assert_eq!(c.original("", key).unwrap(), first);
    assert_eq!(
        c.asset("", key).unwrap()["sha256"],
        sha256(b"catalog-original")
    );
    c.mutate("", &json!({"action":"redo"})).unwrap();
    assert_eq!(c.original("", key).unwrap(), latest);
    assert_eq!(c.asset("", key).unwrap()["sha256"], sha256(b"replacement"));
    assert_eq!(fs::read(first).unwrap(), b"catalog-original");
}
#[test]
fn sync_import_remap_reconnect_and_incomplete_clock() {
    let (_dir, mut c, source) = setup();
    let (base, k) = sync_catalog(&mut c, &source);
    let folder = c
        .mutate(&k, &json!({"action":"createCollection","name":"摄影"}))
        .unwrap()["id"]
        .clone();
    let a = c.import(&k, folder.as_str(), &source).unwrap();
    let key = s(&a["id"]);
    assert_eq!(key, sha256(b"catalog-original"));
    assert_eq!(a["collectionIds"], json!([folder]));
    c.mutate(
        &k,
        &json!({"action":"edit","ids":[key],"name":"新标题","addTags":["人像","蓝天"]}),
    )
    .unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["name"], "新标题");
    c.mutate(&k, &json!({"action":"undo"})).unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["name"], "样本");
    c.mutate(&k, &json!({"action":"redo"})).unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["name"], "新标题");
    let path = c.original(&k, key).unwrap();
    let moved = folder_for_move(&base);
    fs::rename(path, &moved).unwrap();
    let mut c = Catalog::open(c.profile()).unwrap();
    assert_eq!(c.original(&k, key).unwrap(), moved);
    assert_eq!(c.asset(&k, key).unwrap()["originalHealth"], "reconnected");
    let audit = c.handle("sync:check-originals", &[json!(k)]).unwrap();
    assert_eq!(audit["audit"]["checked"], 1);
    let placeholder = base.join("changes/.pending.icloud");
    fs::write(&placeholder, b"").unwrap();
    assert!(c
        .mutate(&k, &json!({"action":"trash","ids":[key]}))
        .is_err());
    assert_eq!(
        c.handle("library:refresh", &[json!(k)]).unwrap()["library"]["logIncomplete"],
        true
    );
    fs::remove_file(placeholder).unwrap();
    c.handle("library:refresh", &[json!(k)]).unwrap();
    let fake = vec![b'X'; b"catalog-original".len()];
    fs::write(moved, fake).unwrap();
    assert!(c.original(&k, key).is_err());
}
fn folder_for_move(base: &Path) -> PathBuf {
    folder(&folder(&base.join("blobs"), "集合").unwrap(), "摄影")
        .unwrap()
        .join("云盘更名 (2).jpg")
}
#[test]
fn studio_isolated_documents_tombstone_and_stale_version() {
    let (_dir, mut c, source) = setup();
    let (_base, k) = sync_catalog(&mut c, &source);
    let doc = id();
    let args = [
        json!(k),
        json!("board"),
        Value::Null,
        json!(doc),
        json!("{\"title\":\"测试\"}"),
        Value::Null,
    ];
    let row = c.handle("studio:write", &args).unwrap();
    assert_eq!(row["revision"], 1);
    assert!(c.handle("studio:write", &args).is_err());
    let rows = c.handle("studio:list", &args[..3]).unwrap();
    assert_eq!(rows[0]["id"], doc);
    let mut del = args.clone();
    del[4] = Value::Null;
    del[5] = row["token"].clone();
    assert_eq!(c.handle("studio:write", &del).unwrap()["revision"], 2);
    assert!(c
        .handle("studio:list", &[json!(k), json!("../x"), Value::Null])
        .is_err());
}
#[test]
fn eagle_reads_folders_original_and_preview_without_writes() {
    let (_dir, mut c, source) = setup();
    let root = folder(source.parent().unwrap(), "资料.library").unwrap();
    save(&root,"metadata.json",&json!({"id":"sample","folders":[{"id":"1","name":"图","children":[{"id":"2","name":"风景"}]}]}),false).unwrap();
    let dir = folder(&folder(&root, "images").unwrap(), "abc.info").unwrap();
    save(
        &dir,
        "metadata.json",
        &json!({"id":"abc","ext":"png","name":"一","star":2,"folders":["2"]}),
        false,
    )
    .unwrap();
    fs::write(dir.join("一.png"), b"photo").unwrap();
    fs::write(dir.join("一_thumbnail.png"), b"small").unwrap();
    c.handle("library:choose", &[json!("eagle"), json!(root)])
        .unwrap();
    let asset = &c.assets("")[0];
    let key = s(&asset["id"]);
    assert_eq!(asset["collectionIds"], json!(["2"]));
    assert_eq!(c.collections("")[1]["parentId"], "1");
    assert_eq!(fs::read(c.original("", key).unwrap()).unwrap(), b"photo");
    assert_eq!(fs::read(c.preview("", key).unwrap()).unwrap(), b"small");
    assert!(c
        .mutate("", &json!({"action":"edit","ids":[key],"name":"替换"}))
        .is_err());
}
#[cfg(unix)]
#[test]
fn symlink_escape_is_not_an_original() {
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let a = c.import("", None, &source).unwrap();
    let key = s(&a["id"]);
    let p = c.original("", key).unwrap();
    fs::remove_file(&p).unwrap();
    std::os::unix::fs::symlink(source, p).unwrap();
    assert!(c.original("", key).is_err());
}
// Explicit interoperability check against the previous release's JS reader.
// Never part of the shipped backend or an application dependency.
#[test]
#[ignore = "set JC_COMPAT_ROOT to the 0.60 source checkout and install Node"]
fn node_legacy_compatibility() {
    let old = std::env::var("JC_COMPAT_ROOT").unwrap();
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let local = c.root("").unwrap();
    let a = c.import("", None, &source).unwrap();
    c.mutate(
        "",
        &json!({"action":"edit","ids":[a["id"]],"favorite":true}),
    )
    .unwrap();
    let (root, k) = sync_catalog(&mut c, &source);
    let a = c.import(&k, None, &source).unwrap();
    let key = s(&a["id"]);
    c.mutate(
        &k,
        &json!({"action":"edit","ids":[key],"name":"兼容","addTags":["风景"]}),
    )
    .unwrap();
    let code = r#"
 const local=require('./local-library.cjs'),sync=require('./sync-library.cjs'),fs=require('fs'),assert=require('assert');
 (async()=>{
 const x=await local.readLocalLibrary(process.argv[1]);assert.equal(x.assets[0].favorite,true);
 await local.importLocalAsset(process.argv[1],{filename:'追加.jpg',bytes:Buffer.from('old-image'),jobId:'old'});
 const y=await sync.readLibrary(process.argv[2]);assert.equal(y.assets[0].name,'兼容');assert(y.assets[0].available);assert.deepEqual(y.assets[0].tags,['风景']);
 for(const d of fs.readdirSync(process.argv[2]+'/changes'))for(const f of fs.readdirSync(process.argv[2]+'/changes/'+d))sync.validateWriteOperation(JSON.parse(fs.readFileSync(process.argv[2]+'/changes/'+d+'/'+f)));
 })().catch(e=>{console.error(e);process.exitCode=1})
 "#;
    let result = std::process::Command::new("node")
        .current_dir(old)
        .arg("-e")
        .arg(code)
        .arg(&local)
        .arg(root)
        .status()
        .unwrap();
    assert!(result.success());
    assert_eq!(
        Catalog::load(&local, "local").unwrap().library["assets"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn concurrent_notes_merge_from_verified_versions() {
    let (_dir, mut c, source) = setup();
    let (root, k) = sync_catalog(&mut c, &source);
    let asset = c.import(&k, None, &source).unwrap();
    let key = s(&asset["id"]);
    let orig = PathBuf::from(s(&c
        .handle("sync:latest-record-path", &[json!(k)])
        .unwrap()));
    let birth = read_json(&orig).unwrap();
    c.mutate(&k, &json!({"action":"edit","ids":[key],"note":"甲"}))
        .unwrap();
    for note in ["乙", "乙"] {
        let peer = id();
        let opid = id();
        let p = folder(&root.join("changes"), &peer).unwrap();
        let edit = json!({"version":1,"libraryID":birth["libraryID"],"deviceID":peer,"clock":{(s(&birth["deviceID"])):1,(&peer):1},"entityKind":"asset","entityID":key,"id":opid,"counter":1,"asset":birth["asset"],"changes":{"note":{"string":{"_0":note}}}});
        save(&p, &format!("1-{opid}.json"), &edit, false).unwrap();
    }
    let mut row = c.handle("sync-conflicts:list", &[json!(k)]).unwrap()["conflicts"][0].clone();
    let preview = row["mergedNote"].clone();
    assert!(preview == "甲\n\n乙" || preview == "乙\n\n甲");
    row["choiceId"] = json!("merge-notes");
    row["mergedNote"] = json!("client text");
    c.handle("sync-conflicts:resolve", &[json!(k), row.clone()])
        .unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["note"], preview);
    assert!(c
        .handle("sync-conflicts:resolve", &[json!(k), row])
        .is_err());
}

#[test]
fn independent_writers_converge_after_resolution() {
    let (_dir, mut c, source) = setup();
    let (root, k) = sync_catalog(&mut c, &source);
    let asset = c.import(&k, None, &source).unwrap();
    let key = s(&asset["id"]);
    let orig = PathBuf::from(s(&c
        .handle("sync:latest-record-path", &[json!(k)])
        .unwrap()));
    let birth = read_json(&orig).unwrap();
    c.mutate(&k, &json!({"action":"edit","ids":[key],"name":"甲"}))
        .unwrap();
    let peer = id();
    let opid = id();
    let p = folder(&root.join("changes"), &peer).unwrap();
    let edit = json!({"version":1,"libraryID":birth["libraryID"],"deviceID":peer,"clock":{(s(&birth["deviceID"])):1,(&peer):1},"entityKind":"asset","entityID":key,"id":opid,"counter":1,"asset":birth["asset"],"changes":{"name":{"string":{"_0":"乙"}}}});
    save(&p, &format!("1-{opid}.json"), &edit, false).unwrap();
    let report = c.handle("sync-conflicts:list", &[json!(k)]).unwrap();
    assert_eq!(report["total"], 1);
    let mut row = report["conflicts"][0].clone();
    row["choiceId"] = json!(opid);
    c.handle("sync-conflicts:resolve", &[json!(k), row.clone()])
        .unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["name"], "乙");
    assert_eq!(
        c.handle("sync-conflicts:list", &[json!(k)]).unwrap()["total"],
        0
    );
    assert!(c
        .handle("sync-conflicts:resolve", &[json!(k), row])
        .is_err());
}
#[test]
#[ignore = "legacy Node SQLite fixture"]
fn legacy_pending_recovery_checks_digest_and_resumes_without_mutating_sqlite() {
    let (_dir, mut c, source) = setup();
    let (root, k) = sync_catalog(&mut c, &source);
    let asset = c.import(&k, None, &source).unwrap();
    let key = s(&asset["id"]);
    let orig = PathBuf::from(s(&c
        .handle("sync:latest-record-path", &[json!(k)])
        .unwrap()));
    let mut old = read_json(&orig).unwrap();
    old["changes"]["name"]["string"]["_0"] = json!("旧版队列");
    let profile = c.profile().to_owned();
    let dir = folder(&profile, "directory-sync-write-v1").unwrap();
    let moved = folder(&dir, "staging")
        .unwrap()
        .join(format!("sync-original-{}.part", id()));
    let db = dir.join("journal.sqlite");
    let script = r#"
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(process.argv[1]),raw=JSON.parse(process.argv[2]);
 db.exec("PRAGMA journal_mode=WAL; CREATE TABLE producer(library_id TEXT PRIMARY KEY,device_id TEXT,counter INTEGER); CREATE TABLE outbound(library_id TEXT,counter INTEGER,payload TEXT,staged TEXT);");
 db.prepare('INSERT INTO producer VALUES(?,?,?)').run(raw.libraryID,raw.deviceID,1);
 db.prepare('INSERT INTO outbound VALUES(?,?,?,?)').run(raw.libraryID,1,JSON.stringify(raw),process.argv[3]);db.close()
 "#;
    let result = std::process::Command::new("node")
        .arg("-e")
        .arg(script)
        .arg(&db)
        .arg(old.to_string())
        .arg(moved.file_name().unwrap())
        .status()
        .unwrap();
    assert!(result.success());
    let bytes = fs::read(&db).unwrap();
    let native = profile.join(format!("native-sync-{}.json", s(&old["libraryID"])));
    fs::rename(c.original(&k, key).unwrap(), &moved).unwrap();
    fs::remove_file(&orig).unwrap();
    fs::remove_file(native).unwrap();
    drop(c);
    fs::write(&moved, b"incorrect bytes").unwrap();
    let mut c = Catalog::open(&profile).unwrap();
    assert!(c.state()["libraries"][0]["writeStatus"]["error"].is_string());
    assert!(c.import(&k, None, &source).is_err());
    assert!(!orig.exists());
    fs::copy(&source, &moved).unwrap();
    c.handle("sync:retry-write", &[json!(k)]).unwrap();
    assert!(orig.exists());
    assert_eq!(c.asset(&k, key).unwrap()["name"], "旧版队列");
    assert!(c.original(&k, key).is_ok());
    assert_eq!(fs::read(&db).unwrap(), bytes);
    assert!(moved.is_file());
    let mut c = Catalog::open(&profile).unwrap();
    assert_eq!(c.assets(&k).len(), 1);
    c.mutate(&k, &json!({"action":"edit","ids":[key],"favorite":true}))
        .unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["favorite"], true);
    assert_eq!(fs::read_dir(root.join("changes")).unwrap().count(), 2);
}
#[test]
fn purge_requires_confirmed_snapshot_and_unchanged_files() {
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let a = c.import("", None, &source).unwrap();
    let k = s(&a["id"]);
    let p = c.original("", k).unwrap();
    c.mutate("", &json!({"action":"trash","ids":[k]})).unwrap();
    let cmd = json!({"action":"purgeTrash","ids":[k],"catalogRevision":c.snapshot_revision(""),"revision":c.state()["library"]["revision"]});
    fs::write(&p, b"modified").unwrap();
    assert!(c.mutate("", &cmd).is_err());
    assert!(p.exists());
    fs::copy(&source, &p).unwrap();
    c.handle("library:refresh", &[]).unwrap();
    assert!(c.mutate("", &cmd).is_err());
    let mut next = cmd;
    next["catalogRevision"] = json!(c.snapshot_revision(""));
    assert_eq!(c.mutate("", &next).unwrap()["pendingPurge"], 0);
    assert!(!p.exists());
    assert!(c.assets("").is_empty());
}
#[test]
#[ignore = "legacy Node SQLite history fixture"]
fn recover_legacy_history_until_unverifiable_record() {
    let (_dir, mut c, source) = setup();
    let (_root, k) = sync_catalog(&mut c, &source);
    let a = c.import(&k, None, &source).unwrap();
    let key = s(&a["id"]);
    let latest = |c: &mut Catalog| {
        read_json(Path::new(s(&c
            .handle("sync:latest-record-path", &[json!(k)])
            .unwrap())))
        .unwrap()
    };
    let birth = latest(&mut c);
    c.mutate(
        &k,
        &json!({"action":"edit","ids":[key],"name":"新名称","addTags":["摄影"]}),
    )
    .unwrap();
    let edit = latest(&mut c);
    let profile = c.profile().to_owned();
    let db = folder(&profile, "directory-sync-write-v1")
        .unwrap()
        .join("journal.sqlite");
    let script = r#"
 const db=new (require("node:sqlite").DatabaseSync)(process.argv[1]),a=JSON.parse(process.argv[2]),b=JSON.parse(process.argv[3]);
 db.exec("PRAGMA journal_mode=WAL; CREATE TABLE producer(library_id TEXT PRIMARY KEY,device_id TEXT,counter INTEGER); CREATE TABLE outbound(library_id TEXT,counter INTEGER,payload TEXT,staged TEXT); CREATE TABLE edit_history(id INTEGER PRIMARY KEY,library_id TEXT,undone INTEGER,removes INTEGER,payload TEXT); CREATE TABLE edit_history_aliases(library_id TEXT,operation_id TEXT,fields TEXT);");
 const add=db.prepare("INSERT INTO edit_history VALUES (?,?,0,0,?)");
 const fields=[{field:'name',before:a.changes.name.string._0,after:'新名称',prior:a.id,next:b.id},{field:'tag:摄影',before:false,after:true,prior:null,next:b.id}];
 const record=[{kind:'asset',id:a.entityID,fields,journal:{action:'edit',time:1500}}];
 add.run(2,a.libraryID,JSON.stringify(record));
 fields[0].next='00000000-0000-4000-8000-000000000000';add.run(1,a.libraryID,JSON.stringify(record));db.close()
 "#;
    assert!(std::process::Command::new("node")
        .arg("-e")
        .arg(script)
        .arg(&db)
        .arg(birth.to_string())
        .arg(edit.to_string())
        .status()
        .unwrap()
        .success());
    let file = profile.join(format!("native-sync-{}.json", s(&birth["libraryID"])));
    fs::remove_file(&file).unwrap();
    drop(c);
    let mut c = Catalog::open(&profile).unwrap();
    let j = read_json(&file).unwrap();
    assert_eq!(ids(&j["undo"]).len(), 1);
    assert_eq!(j["undo"][0]["id"], "2");
    c.mutate(&k, &json!({"action":"undo","revision":"2"}))
        .unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["name"], a["name"]);
    assert_eq!(c.asset(&k, key).unwrap()["tags"], json!([]));
    let mut c = Catalog::open(&profile).unwrap();
    c.mutate(&k, &json!({"action":"redo","revision":"2"}))
        .unwrap();
    assert_eq!(c.asset(&k, key).unwrap()["name"], "新名称");
    assert_eq!(c.asset(&k, key).unwrap()["tags"], json!(["摄影"]));
}

#[test]
fn local_retention_respects_boundary_undated_and_replaced_files() {
    let (_dir, mut c, source) = setup();
    local_catalog(&mut c, &source);
    let a = c.import("", None, &source).unwrap();
    let id = s(&a["id"]);
    let file = c.original("", id).unwrap();
    c.mutate("", &json!({"action":"trash","ids":[id]})).unwrap();
    let reg = c.selected("");
    let entry = c.entry(&reg).unwrap().clone();
    let root = Path::new(s(&entry["root"]));
    let mut manifest = read_json(&root.join(MANIFEST)).unwrap();
    manifest["assets"][id]
        .as_object_mut()
        .unwrap()
        .remove("trashedAt");
    save(root, MANIFEST, &manifest, true).unwrap();
    c.refresh(&reg).unwrap();
    let now = chrono::DateTime::parse_from_rfc3339("2026-01-01T00:00:00Z")
        .unwrap()
        .with_timezone(&chrono::Utc);
    let day = chrono::Duration::days(1);
    let run = |c: &Catalog, d: i32| {
        local::maintain_trash(root, &entry, c.current.get(&reg).unwrap(), now + day * d)
    };
    assert!(run(&c, 0).unwrap());
    c.refresh(&reg).unwrap();
    assert!(!run(&c, 30).unwrap());
    assert!(file.exists());
    fs::write(&file, b"substitute").unwrap();
    assert!(run(&c, 31).is_err());
    assert!(file.exists());
    fs::copy(&source, &file).unwrap();
    c.refresh(&reg).unwrap();
    assert!(run(&c, 31).unwrap());
    assert!(!file.exists());
    c.refresh(&reg).unwrap();
    assert!(c.assets(&reg).is_empty());
}

#[test]
fn merged_notes_undo_validates_batch_and_current_note_before_appending() {
    for mode in ["undo", "stale", "concurrent"] {
        let (_dir, mut c, source) = setup();
        let (root, k) = sync_catalog(&mut c, &source);
        let asset = c.import(&k, None, &source).unwrap();
        let key = s(&asset["id"]);
        let latest = |c: &mut Catalog| {
            PathBuf::from(s(&c
                .handle("sync:latest-record-path", &[json!(k)])
                .unwrap()))
        };
        let birth = read_json(&latest(&mut c)).unwrap();
        c.mutate(&k, &json!({"action":"edit","ids":[key],"note":"原值A"}))
            .unwrap();
        let peer_edit = |note: &str| {
            let peer = id();
            let opid = id();
            let folder = folder(&root.join("changes"), &peer).unwrap();
            let edit = json!({
                "version":1,"libraryID":birth["libraryID"],"deviceID":peer,
                "clock":{(s(&birth["deviceID"])):1,(&peer):1},"entityKind":"asset",
                "entityID":key,"id":opid,"counter":1,"asset":birth["asset"],
                "changes":{"note":{"string":{"_0":note}}}
            });
            save(&folder, &format!("1-{opid}.json"), &edit, false).unwrap();
        };
        peer_edit("原值B");
        let list = |c: &mut Catalog| c.handle("sync-conflicts:list", &[json!(k)]).unwrap();
        let mut conflict = list(&mut c)["conflicts"][0].clone();
        let prior = conflict["candidates"][0]["value"].clone();
        conflict["choiceId"] = json!("merge-notes");
        c.handle(
            "sync-conflicts:resolve-batch",
            &[json!(k), json!([conflict])],
        )
        .unwrap();
        let path = latest(&mut c);
        let immutable = fs::read(&path).unwrap();
        let undo = list(&mut c)["mergedNotesUndo"].clone();
        assert_eq!(undo["items"][0]["current"], conflict["mergedNote"]);
        assert_eq!(undo["items"][0]["before"], prior);
        let mut request =
            json!({"action":"undoMergedNotes","batchId":"invalid","before":"untrusted"});
        let apply = |c: &mut Catalog, cmd: &Value| {
            c.handle("sync-conflicts:resolve", &[json!(k), cmd.clone()])
        };
        assert!(apply(&mut c, &request).is_err());
        request["batchId"] = undo["id"].clone();
        match mode {
            "stale" => {
                c.mutate(&k, &json!({"action":"edit","ids":[key],"note":"最新备注"}))
                    .unwrap();
                assert!(apply(&mut c, &request).is_err());
                assert_eq!(c.asset(&k, key).unwrap()["note"], "最新备注");
            }
            "concurrent" => {
                peer_edit("来自另一端");
                assert!(apply(&mut c, &request).is_err());
                assert_eq!(list(&mut c)["total"], 1);
            }
            _ => {
                c.mutate(&k, &json!({"action":"edit","ids":[key],"rating":4}))
                    .unwrap();
                c = Catalog::open(c.profile()).unwrap();
                assert_eq!(list(&mut c)["mergedNotesUndo"], undo);
                assert_eq!(apply(&mut c, &request).unwrap()["count"], 1);
                assert_eq!(c.asset(&k, key).unwrap()["note"], prior);
                assert_eq!(c.asset(&k, key).unwrap()["rating"], 4);
                assert!(apply(&mut c, &request).is_err());
                assert_ne!(latest(&mut c), path);
            }
        }
        assert!(list(&mut c)["mergedNotesUndo"].is_null());
        assert_eq!(fs::read(path).unwrap(), immutable);
    }
}

#[test]
fn sync_field_history_reverts_only_verified_rows_and_preserves_newer_fields() {
    let (_dir, mut c, source) = setup();
    let (_base, k) = sync_catalog(&mut c, &source);
    let group = c
        .mutate(&k, &json!({"action":"createCollection","name":"样本集"}))
        .unwrap()["id"]
        .clone();
    let asset = c.import(&k, None, &source).unwrap();
    let key = s(&asset["id"]);
    let history = |c: &mut Catalog| {
        c.handle("sync-conflicts:list", &[json!(k)]).unwrap()["fieldHistory"].clone()
    };
    c.mutate(
        &k,
        &json!({"action":"edit","ids":[key],"addTags":["测试"],"addCollectionIds":[group]}),
    )
    .unwrap();
    c.mutate(&k, &json!({"action":"edit","ids":[key],"note":"第一项"}))
        .unwrap();
    c = Catalog::open(c.profile()).unwrap();
    let batches = history(&mut c);
    assert_eq!(ids(&batches).len(), 2);
    assert_eq!(batches[1]["available"], true);
    let undo = |c: &mut Catalog, i: usize| {
        c.handle("sync-conflicts:resolve",&[json!(k),json!({"action":"undoFieldBatch","batchId":batches[i]["id"],"before":"不采纳传入的内容"})])
    };
    c.mutate(
        &k,
        &json!({"action":"edit","ids":[key],"note":"后来编辑","rating":4}),
    )
    .unwrap();
    assert_eq!(history(&mut c)[1]["available"], false);
    assert!(undo(&mut c, 0).is_err());
    assert_eq!(undo(&mut c, 1).unwrap()["count"], 1);
    let current = c.asset(&k, key).unwrap();
    assert_eq!(current["note"], "后来编辑");
    assert_eq!(current["rating"], 4);
    assert_eq!(current["tags"], json!([]));
    assert_eq!(current["collectionIds"], json!([]));
    assert!(undo(&mut c, 1).is_err());
}
