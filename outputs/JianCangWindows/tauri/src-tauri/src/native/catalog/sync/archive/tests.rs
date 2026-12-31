use super::*;
use crate::native::catalog::Catalog;
const BYTES: &[u8] = b"same original";
struct Fixture {
    _dir: tempfile::TempDir,
    ctx: Context,
    plan: Plan,
    source: PathBuf,
    target: PathBuf,
    other: Catalog,
    reg: String,
    key: String,
    original: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let d = tempfile::tempdir().unwrap();
        let base = d.path().canonicalize().unwrap();
        let source = folder(&base, "iCloud").unwrap();
        let target = folder(&base, "NAS").unwrap();
        let file = base.join("花.jpg");
        fs::write(&file, BYTES).unwrap();
        open_target(&source, &id()).unwrap();
        let mut other = Catalog::open(&base.join("other")).unwrap();
        let view = other
            .handle("library:choose", &[json!("jiancang"), json!(source)])
            .unwrap();
        let reg = s(&view["activeLibraryId"]).to_owned();
        other
            .handle("sync:configure-write", &[json!(reg), json!(true)])
            .unwrap();
        let parent = other
            .mutate(&reg, &json!({"action":"createCollection","name":"图集"}))
            .unwrap()["id"]
            .clone();
        let child = other
            .mutate(
                &reg,
                &json!({"action":"createCollection","name":"摄影","parentId":parent}),
            )
            .unwrap()["id"]
            .clone();
        let item = other.import(&reg, child.as_str(), &file).unwrap();
        let key = s(&item["id"]).to_owned();
        other.mutate(&reg,&json!({"action":"edit","ids":[key],"name":"山花","note":"已整理","addTags":["摄影","蓝天"],"rating":4,"favorite":true})).unwrap();
        let original = other.original(&reg, &key).unwrap();
        let ctx = Context::open(&base, &base.join("profile"), false, None).unwrap();
        ctx.call("nas-archive:source", &[json!(source)]).unwrap();
        let result = ctx.call("nas-archive:target", &[json!(target)]).unwrap();
        assert_ne!(result["targetId"], result["sourceId"]);
        let plan = Plan::load(&ctx).unwrap();
        Self {
            _dir: d,
            ctx,
            plan,
            source,
            target,
            other,
            reg,
            key,
            original,
        }
    }
    fn run(&self) -> R<Progress> {
        let mut p = Progress::default();
        run(&self.ctx, &self.plan, &mut p)?;
        Ok(p)
    }
}
fn tree(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut out = BTreeMap::new();
    for e in fs::read_dir(dir).unwrap() {
        let file = e.unwrap().path();
        if file.is_dir() {
            out.extend(tree(&file))
        } else {
            out.insert(file.clone(), fs::read(file).unwrap());
        }
    }
    out
}

#[test]
fn nas_archive_creates_joinable_target_without_propagating_edits_or_deletes() {
    let mut f = Fixture::new();
    let before = tree(&f.source);
    let p = f.run().unwrap();
    assert_eq!((p.added, p.pending), (1, 0));
    assert_eq!(tree(&f.source), before);
    let target = load(&f.target, None).unwrap();
    assert_eq!(target.library["format"], 6);
    let asset = &target.library["assets"][0];
    assert_eq!(asset["name"], "山花");
    assert_eq!(asset["tags"], json!(["摄影", "蓝天"]));
    assert_eq!(asset["rating"], 4);
    assert_eq!(asset["favorite"], true);
    assert_eq!(asset["note"], "已整理");
    assert_eq!(asset["id"], f.key);
    assert_eq!(ids(&target.library["collections"]).len(), 2);
    assert_eq!(
        asset["collectionIds"],
        load(&f.source, None).unwrap().library["assets"][0]["collectionIds"]
    );
    assert_eq!(fs::read(&target.originals[&f.key]).unwrap(), BYTES);
    let saved = tree(&f.target);
    f.other
        .mutate(
            &f.reg,
            &json!({"action":"edit","ids":[f.key],"name":"后来修改"}),
        )
        .unwrap();
    assert_eq!(f.run().unwrap().skipped, 1);
    f.other
        .mutate(&f.reg, &json!({"action":"trash","ids":[f.key]}))
        .unwrap();
    assert_eq!(f.run().unwrap().added, 0);
    assert_eq!(tree(&f.target), saved);
    let added = f
        .ctx
        .call("library:choose", &[json!("jiancang"), json!(f.target)])
        .unwrap();
    let reg = added["activeLibraryId"].clone();
    f.ctx
        .call("sync:configure-write", &[reg, json!(true)])
        .unwrap();
}

#[test]
fn nas_archive_only_publishes_verified_bytes_and_retries_missing_source() {
    let f = Fixture::new();
    fs::write(&f.original, b"xxxx xxxxxxxx").unwrap();
    assert_eq!(f.run().unwrap().pending, 1);
    assert!(Store::read(&f.target).unwrap().assets.is_empty());
    fs::write(&f.original, BYTES).unwrap();
    assert_eq!(f.run().unwrap().added, 1);
    assert_eq!(f.run().unwrap().added, 0);
    assert_eq!(Store::read(&f.target).unwrap().assets.len(), 1);
}

#[test]
fn nas_archive_retains_unconfirmed_download_and_rejects_bad_nas_readback() {
    let mut f = Fixture::new();
    f.plan.release = true;
    let p = f.run().unwrap();
    assert_eq!((p.released, p.retained), (0, 1));
    assert_eq!(fs::read(&f.original).unwrap(), BYTES);
    let nas = load(&f.target, None).unwrap();
    fs::write(&nas.originals[&f.key], b"xxxx xxxxxxxx").unwrap();
    assert!(readback(
        &f.ctx,
        &f.target,
        &nas.originals[&f.key],
        &f.key,
        BYTES.len() as u64
    )
    .is_err());
    // Later previews and deliberate local downloads are outside this pass.
    let repeated = f.run().unwrap();
    assert_eq!(
        (repeated.skipped, repeated.released, repeated.retained),
        (1, 0, 0)
    );
    assert_eq!(fs::read(&f.original).unwrap(), BYTES);
}

#[test]
fn nas_archive_rejects_overlap_replacement_offline_and_cancellation() {
    let mut f = Fixture::new();
    let empty = folder(&f.source.join("blobs"), "嵌套").unwrap();
    assert!(f.ctx.call("nas-archive:target", &[json!(empty)]).is_err());
    assert!(!empty.join("library.json").exists());
    assert!(f
        .ctx
        .call("nas-archive:target", &[json!(f.source)])
        .is_err());
    let old = tree(&f.target);
    f.ctx.archive_cancel.store(true, Ordering::Release);
    assert_eq!(f.run().err().unwrap(), CANCELLED);
    f.ctx.archive_cancel.store(false, Ordering::Release);
    assert_eq!(tree(&f.target), old);
    {
        let _lease = Lease::acquire(&f.target).unwrap();
        assert!(f.run().is_err());
    }
    let offline = f.target.with_file_name("offline");
    fs::rename(&f.target, &offline).unwrap();
    assert!(f.run().is_err());
    assert!(!f.target.exists());
    fs::rename(&offline, &f.target).unwrap();
    f.plan.target_id = id();
    assert_eq!(f.run().err().unwrap(), WRONG);
    assert_eq!(tree(&f.target), old);
}

#[test]
fn nas_archive_source_write_exclusion_is_bidirectional_and_persists() {
    let f = Fixture::new();
    let added = f
        .ctx
        .call("library:choose", &[json!("jiancang"), json!(f.source)])
        .unwrap();
    let reg = added["activeLibraryId"].clone();
    f.ctx
        .call("sync:configure-write", &[reg.clone(), json!(true)])
        .unwrap();
    assert!(f.ctx.call("nas-archive:run", &[]).is_err());
    assert!(f
        .ctx
        .call("nas-archive:configure", &[json!({"enabled":true})])
        .is_err());
    f.ctx
        .call("sync:configure-write", &[reg.clone(), json!(false)])
        .unwrap();
    f.ctx
        .call("nas-archive:configure", &[json!({"enabled":true})])
        .unwrap();
    assert!(f
        .ctx
        .call("sync:configure-write", &[reg, json!(true)])
        .is_err());
    for _ in 0..200 {
        if f.ctx.call("nas-archive:status", &[]).unwrap()["running"] == false {
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let state = f.ctx.call("nas-archive:status", &[]).unwrap();
    assert_eq!(state["phase"], "归档完成");
    assert_eq!(state["added"], 1);
    assert!(Plan::load(&f.ctx).unwrap().enabled);
}

#[test]
fn nas_archive_existing_older_target_and_incomplete_history() {
    let f = Fixture::new();
    let file = f.target.join("library.json");
    let mut head = read_json(&file).unwrap();
    head["version"] = json!(3);
    head.as_object_mut().unwrap().remove("namingDeviceID");
    write_json(&file, &head).unwrap();
    let pending = f.source.join("changes/.pending.icloud");
    fs::write(&pending, b"").unwrap();
    assert_eq!(f.run().err().unwrap(), WAIT);
    fs::remove_file(pending).unwrap();
    assert_eq!(f.run().unwrap().added, 1);
    let snap = load(&f.target, None).unwrap();
    assert_eq!(snap.library["format"], 3);
    assert_eq!(fs::read(&snap.originals[&f.key]).unwrap(), BYTES);
}

#[test]
fn nas_archive_respects_permanent_tombstones_on_both_sides() {
    for deleted_on_source in [true, false] {
        let f = Fixture::new();
        assert_eq!(f.run().unwrap().added, 1);
        let root = if deleted_on_source {
            &f.source
        } else {
            &f.target
        };
        let store = Store::read(root).unwrap();
        let device = id();
        let mut writer = Writer::new(root, &device, &store);
        let desc = &store.ops[store.assets[&f.key].descriptor.unwrap()].descriptor;
        let op = write::record("asset", &f.key, json!({"life":{"bool":{"_0":false}}}), desc);
        writer.append(op).unwrap();
        let before = tree(&f.target);
        assert_eq!(f.run().unwrap().added, 0);
        assert_eq!(tree(&f.target), before);
        let target = Store::read(&f.target).unwrap();
        assert_eq!(target.data["assets"][&f.key].is_object(), deleted_on_source);
    }
}

#[test]
fn nas_archive_recovers_blob_published_before_record_and_keeps_other_memberships() {
    let f = Fixture::new();
    assert_eq!(f.run().unwrap().added, 1);
    let before = Store::read(&f.target).unwrap();
    let asset_op = before.ops.iter().find(|o| o.kind == "asset").unwrap();
    let birth = asset_op.id.clone();
    let log = f
        .target
        .join("changes")
        .join(&asset_op.device)
        .join(format!("{}-{}.json", asset_op.counter, asset_op.id));
    // Simulate an interruption directly after the NAS byte publication.
    fs::remove_file(log).unwrap();
    assert_eq!(f.run().unwrap().added, 1);
    let after = Store::read(&f.target).unwrap();
    assert_eq!(
        after.ops.iter().find(|o| o.kind == "asset").unwrap().id,
        birth
    );
    assert_eq!(after.data, before.data);
    assert_eq!(
        fs::read_dir(f.target.join("blobs/.incoming"))
            .unwrap()
            .count(),
        1
    );
}

#[test]
fn nas_archive_reads_named_icloud_original_through_format_six_location_record() {
    let f = Fixture::new();
    let map = folder(&f.source.join("blobs"), ".locations").unwrap();
    let album = folder(&f.source.join("blobs"), "集合").unwrap();
    let name = f.original.file_stem().unwrap().to_str().unwrap();
    let filename = "手动命名.jpg";
    fs::rename(&f.original, album.join(filename)).unwrap();
    let metadata = json!({"version":1,"paths":[["集合",filename]]});
    save(&map, &format!("{name}.json"), &metadata, false).unwrap();
    let before = tree(&f.source);
    assert_eq!(f.run().unwrap().added, 1);
    assert_eq!(tree(&f.source), before);
}
