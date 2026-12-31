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
    assert_eq!(f.run().unwrap().existing, 1);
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
        (repeated.pending, repeated.released, repeated.retained),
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
        0
    );
    assert_eq!(
        fs::read(f.target.join("blobs/集合/图集/摄影/山花.jpg")).unwrap(),
        BYTES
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

impl Fixture {
    fn metadata(&mut self, enabled: bool) {
        let status = self
            .ctx
            .call("nas-archive:configure", &[json!({"syncMetadata":enabled})])
            .unwrap();
        assert_eq!(status["syncMetadata"], enabled);
        self.plan = Plan::load(&self.ctx).unwrap();
    }

    fn patch(&self, path: &Path, values: Value) -> PathBuf {
        let store = Store::read(path).unwrap();
        let mut changes = json!({});
        for (field, value) in values.as_object().unwrap() {
            changes[field] = write::wrap(field, value);
        }
        let desc = &store.ops[store.assets[&self.key].descriptor.unwrap()].descriptor;
        let op = write::record("asset", &self.key, changes, desc);
        let device = id();
        let file = path
            .join("changes")
            .join(&device)
            .join(format!("1-{}.json", s(&op["id"])));
        Writer::new(path, &device, &store).append(op).unwrap();
        file
    }

    fn row(&self, root: &Path) -> Value {
        Store::read(root).unwrap().data["assets"][&self.key].clone()
    }
}

#[test]
fn nas_metadata_defaults_to_read_only_and_each_grant_sets_a_new_baseline() {
    let mut f = Fixture::new();
    let path = f.ctx.profile.join(PROFILE);
    let mut legacy = read_json(&path).unwrap();
    legacy.as_object_mut().unwrap().remove("sync_metadata");
    legacy.as_object_mut().unwrap().remove("metadata_epoch");
    write_json(&path, &legacy).unwrap();
    let status = f.ctx.call("nas-archive:status", &[]).unwrap();
    assert_eq!(status["syncMetadata"], false);
    assert_eq!(status["metadataToSource"], 0);
    assert_eq!(status["metadataToTarget"], 0);
    assert_eq!(status["conflicts"], 0);
    assert!(f
        .ctx
        .call("nas-archive:configure", &[json!({"syncMetadata":"yes"})])
        .is_err());
    f.run().unwrap();
    f.patch(
        &f.target,
        json!({"name":"已有的 NAS 名称", "tag:仅存档":true}),
    );
    let left = tree(&f.source);
    let right = tree(&f.target);
    f.metadata(true);
    for _ in 0..2 {
        let p = f.run().unwrap();
        assert_eq!(
            (p.metadata_to_source, p.metadata_to_target, p.conflicts),
            (0, 0, 0)
        );
        assert_eq!(tree(&f.source), left);
        assert_eq!(tree(&f.target), right);
    }
    f.patch(&f.source, json!({"note":"仅改备注"}));
    assert_eq!(f.run().unwrap().metadata_to_target, 1);
    assert_eq!(f.row(&f.target)["name"], "已有的 NAS 名称");
    assert_eq!(f.row(&f.source)["name"], "山花");
    assert_eq!(f.row(&f.source)["tags"], json!(["摄影", "蓝天"]));
    f.metadata(false);
    f.patch(&f.target, json!({"name":"关闭时编辑"}));
    assert_eq!(f.run().unwrap().metadata_to_source, 0);
    f.metadata(true);
    assert_eq!(f.run().unwrap().metadata_to_source, 0);
    f.patch(&f.target, json!({"name":"重新开启后编辑"}));
    assert_eq!(f.run().unwrap().metadata_to_source, 1);
    assert_eq!(f.row(&f.source)["name"], "重新开启后编辑");
    let status = f
        .ctx
        .call("nas-archive:target", &[json!(f.target)])
        .unwrap();
    assert_eq!(status["syncMetadata"], false);
}

#[test]
fn nas_metadata_merges_disjoint_fields_tags_and_preserves_independent_clocks() {
    let mut f = Fixture::new();
    f.metadata(true);
    assert_eq!(f.run().unwrap().added, 1);
    let blobs = [tree(&f.source.join("blobs")), tree(&f.target.join("blobs"))];
    let membership = ids(&f.row(&f.target)["collectionIds"])[0].clone();
    let member = format!("member:{}", s(&membership));
    f.patch(
        &f.target,
        json!({"name":"归档名称","rating":5,"sourceURL":"https://example.org/origin",
        "tag:蓝天":false,"tag:夏日":true,(member):false}),
    );
    f.patch(
        &f.source,
        json!({"favorite":false,"note":"新备注","tag:摄影":false,"tag:云端":true}),
    );
    let before = [
        Store::read(&f.source).unwrap(),
        Store::read(&f.target).unwrap(),
    ];
    let p = f.run().unwrap();
    assert_eq!(
        (p.metadata_to_source, p.metadata_to_target, p.conflicts),
        (1, 1, 0)
    );
    let mut writer = None;
    for (i, root) in [&f.source, &f.target].into_iter().enumerate() {
        let latest = Store::read(root).unwrap();
        assert_eq!(latest.waiting, 0);
        assert_eq!(latest.ops.len(), before[i].ops.len() + 1);
        let change = latest
            .ops
            .iter()
            .find(|o| !before[i].clock.contains_key(&o.device))
            .unwrap();
        assert!(!change
            .changes
            .keys()
            .any(|field| field.starts_with("member:") || field == "life" || field == "deletedAt"));
        assert_ne!(change.device, f.plan.device);
        assert_eq!(writer.get_or_insert(change.device.clone()), &change.device);
        let mut clock = before[i].clock.clone();
        clock.insert(change.device.clone(), 1);
        assert_eq!(change.clock, clock);
        let row = &latest.data["assets"][&f.key];
        assert_eq!(row["name"], "归档名称");
        assert_eq!(row["note"], "新备注");
        assert_eq!(row["rating"], 5);
        assert_eq!(row["favorite"], false);
        assert_eq!(row["sourceURL"], "https://example.org/origin");
        assert_eq!(row["tags"], json!(["云端", "夏日"]));
        assert_eq!(ids(&row["collectionIds"]).contains(&membership), i == 0);
        assert_eq!(tree(&root.join("blobs")), blobs[i]);
    }
    let before = [tree(&f.source), tree(&f.target)];
    f.plan = Plan::load(&f.ctx).unwrap();
    let p = f.run().unwrap();
    assert_eq!(
        (p.metadata_to_source, p.metadata_to_target, p.conflicts),
        (0, 0, 0)
    );
    assert_eq!([tree(&f.source), tree(&f.target)], before);
    f.patch(&f.source, json!({"sourceURL":null,"rating":0}));
    f.patch(&f.target, json!({"note":"","favorite":true}));
    f.run().unwrap();
    for root in [&f.source, &f.target] {
        let store = Store::read(root).unwrap();
        assert_eq!(store.clock[writer.as_ref().unwrap()], 2);
        let row = &store.data["assets"][&f.key];
        assert!(row["sourceURL"].is_null());
        assert_eq!(row["note"], "");
        assert_eq!(row["rating"], 0);
        assert_eq!(row["favorite"], true);
    }
}

#[test]
fn nas_metadata_preserves_both_conflicting_values_until_they_converge() {
    let mut f = Fixture::new();
    f.metadata(true);
    f.run().unwrap();
    f.patch(
        &f.target,
        json!({"name":"NAS","note":"两边相同","rating":1}),
    );
    f.patch(
        &f.source,
        json!({"name":"iCloud","note":"两边相同","favorite":false}),
    );
    let p = f.run().unwrap();
    assert_eq!(
        (p.metadata_to_source, p.metadata_to_target, p.conflicts),
        (1, 1, 1)
    );
    assert_eq!(p.comparisons.len(), 1);
    assert_eq!(p.comparisons[0]["cloud"], "iCloud");
    assert_eq!(p.comparisons[0]["nas"], "NAS");
    assert_eq!(f.row(&f.source)["rating"], 1);
    assert_eq!(f.row(&f.target)["favorite"], false);
    let left = tree(&f.source);
    f.patch(&f.target, json!({"name":"NAS 又改了"}));
    for _ in 0..2 {
        let p = f.run().unwrap();
        assert_eq!(
            (p.metadata_to_source, p.metadata_to_target, p.conflicts),
            (0, 0, 1)
        );
    }
    assert_eq!(tree(&f.source), left);
    assert_eq!(f.row(&f.target)["name"], "NAS 又改了");
    f.patch(&f.source, json!({"name":"NAS 又改了"}));
    assert_eq!(f.run().unwrap().conflicts, 0);
    f.patch(&f.target, json!({"name":"继续同步"}));
    assert_eq!(f.run().unwrap().metadata_to_source, 1);
    assert_eq!(f.row(&f.source)["name"], "继续同步");
}

#[test]
fn nas_metadata_retries_a_partial_write_and_waits_for_a_missing_complete_suffix() {
    let mut f = Fixture::new();
    f.metadata(true);
    f.run().unwrap();
    f.patch(&f.target, json!({"name":"来自 NAS"}));
    f.patch(&f.source, json!({"note":"来自 iCloud"}));
    let source = Store::read(&f.source).unwrap();
    let target = Store::read(&f.target).unwrap();
    let bridge = metadata::Bridge::load(&f.ctx, &f.plan, &source, &target).unwrap();
    let held = f.target.join("changes.disconnected");
    let log = f.target.join("changes");
    fs::rename(&log, &held).unwrap();
    let mut partial = Progress::default();
    assert!(bridge
        .merge(
            &f.ctx,
            &mut partial,
            (&f.source, &source),
            (&f.target, &target)
        )
        .is_err());
    assert_eq!(partial.metadata_to_source, 1);
    assert!(f.run().is_err());
    fs::rename(&held, &log).unwrap();
    let p = f.run().unwrap();
    assert_eq!(
        (p.metadata_to_source, p.metadata_to_target, p.conflicts),
        (0, 1, 0)
    );
    assert_eq!(f.row(&f.source)["name"], "来自 NAS");
    assert_eq!(f.row(&f.target)["note"], "来自 iCloud");
    // Hide the last op on a device. Replay sees a complete *shorter*
    // history unless the persisted baseline checks both vector clocks.
    let latest = Store::read(&f.source).unwrap();
    let op = latest.assets[&f.key].winner(&latest.ops, "name").unwrap();
    let hidden = f
        .source
        .join("changes")
        .join(&op.device)
        .join(format!("{}-{}.json", op.counter, op.id));
    let held = f.source.join("waiting");
    fs::rename(&hidden, &held).unwrap();
    assert_eq!(Store::read(&f.source).unwrap().waiting, 0);
    let before = tree(&f.target);
    assert_eq!(f.run().err().unwrap(), WAIT);
    assert_eq!(tree(&f.target), before);
    fs::rename(&held, &hidden).unwrap();
    assert_eq!(f.run().unwrap().conflicts, 0);
}

#[test]
fn nas_metadata_rebases_after_trash_restore_and_rebirth_without_replaying_old_edits() {
    let mut f = Fixture::new();
    f.metadata(true);
    f.run().unwrap();
    let original = tree(&f.source);
    f.patch(&f.target, json!({"deletedAt":12345.0,"name":"已移除"}));
    let p = f.run().unwrap();
    assert_eq!((p.added, p.metadata_to_source), (0, 0));
    assert_eq!(tree(&f.source), original);
    f.patch(&f.target, json!({"deletedAt":null,"name":"刚还原"}));
    assert_eq!(f.run().unwrap().metadata_to_source, 0);

    // Both a soft deletion/restore and a hard deletion/rebirth might finish
    // while this client is offline. Never compare across such boundaries.
    f.patch(&f.source, json!({"deletedAt":56789.0}));
    f.patch(&f.source, json!({"deletedAt":null,"name":"源库还原"}));
    assert_eq!(f.run().unwrap().metadata_to_target, 0);
    assert_eq!(f.row(&f.target)["name"], "刚还原");
    let mut reborn = f.row(&f.target);
    reborn["name"] = json!("重新导入");
    let saved_source = tree(&f.source);
    f.patch(&f.target, json!({"life":false}));
    let store = Store::read(&f.target).unwrap();
    let desc = &store.ops[store.assets[&f.key].descriptor.unwrap()].descriptor;
    let changes = write::delta("asset", &Value::Null, &reborn);
    let birth = write::record("asset", &f.key, changes, desc);
    Writer::new(&f.target, &id(), &store).append(birth).unwrap();
    let p = f.run().unwrap();
    assert_eq!((p.added, p.metadata_to_source), (0, 0));
    assert_eq!(tree(&f.source), saved_source);
    f.patch(&f.target, json!({"name":"新名称"}));
    assert_eq!(f.run().unwrap().metadata_to_source, 1);
    assert_eq!(f.row(&f.source)["name"], "新名称");
    f.patch(&f.target, json!({"life":false}));
    let saved = tree(&f.target);
    f.patch(&f.source, json!({"name":"保留在源库"}));
    assert_eq!(f.run().unwrap().added, 0);
    assert_eq!(tree(&f.target), saved);
}

#[test]
fn nas_metadata_does_not_resolve_concurrent_fields_inside_one_library() {
    let mut f = Fixture::new();
    f.metadata(true);
    f.run().unwrap();
    let store = Store::read(&f.target).unwrap();
    let desc = &store.ops[store.assets[&f.key].descriptor.unwrap()].descriptor;
    for name in ["方案一", "方案二"] {
        let op = write::record(
            "asset",
            &f.key,
            json!({"name":write::wrap("name",&json!(name))}),
            desc,
        );
        Writer::new(&f.target, &id(), &store).append(op).unwrap();
    }
    f.patch(&f.source, json!({"name":"保留","note":"其他字段正常同步"}));
    let p = f.run().unwrap();
    assert_eq!(
        (p.metadata_to_source, p.metadata_to_target, p.conflicts),
        (0, 1, 1)
    );
    assert_eq!(f.row(&f.source)["name"], "保留");
    assert_eq!(f.row(&f.target)["note"], "其他字段正常同步");
    let store = Store::read(&f.target).unwrap();
    assert_eq!(store.assets[&f.key].fields["name"].len(), 2);
}

#[test]
fn nas_metadata_is_local_to_one_writer_and_one_library_pair() {
    let mut f = Fixture::new();
    f.metadata(true);
    f.run().unwrap();
    let first = f.plan.clone();
    let base = f._dir.path().canonicalize().unwrap();
    let original_nas = f.target.clone();
    let new_nas = folder(&base, "第二个库").unwrap();
    f.patch(&original_nas, json!({"name":"不同作者写入"}));
    f.plan.device = id();
    assert_eq!(f.run().unwrap().metadata_to_source, 0);
    f.plan = first.clone();
    let header = open_target(&new_nas, &id()).unwrap();
    f.plan.target_id = s(&header["libraryID"]).to_string();
    f.plan.target = new_nas.to_string_lossy().into_owned();
    assert_eq!(f.run().unwrap().added, 1);
    assert_eq!(f.row(&new_nas)["name"], "山花");
    f.plan = first;
    assert_eq!(f.run().unwrap().metadata_to_source, 1);
    assert_eq!(f.row(&f.source)["name"], "不同作者写入");
    let count = fs::read_dir(&f.ctx.profile)
        .unwrap()
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("nas-metadata-v1-")
        })
        .count();
    assert_eq!(count, 3);
    for root in [&f.source, &f.target, &new_nas] {
        assert!(!tree(root)
            .keys()
            .any(|path| path.to_string_lossy().contains("nas-metadata-v1-")));
    }
}

#[test]
fn nas_archive_confirmed_scope_across_retry() {
    let f = Fixture::new();
    let store = Store::read(&f.source).unwrap();
    let device = id();
    let mut writer = Writer::new(&f.source, &device, &store);
    let mut missing = vec![];
    for i in 1..1092 {
        if i == 48 {
            assert_eq!(f.run().unwrap().added, 48);
        }
        let bytes = format!("sample-{i}");
        let key = format!("{:x}", Sha256::digest(bytes.as_bytes()));
        let mut desc = store.ops[store.assets[&f.key].descriptor.unwrap()]
            .descriptor
            .clone();
        desc["blob"] = json!({"sha256":key,"byteCount":bytes.len()});
        let op = write::record(
            "asset",
            &key,
            write::delta("asset", &Value::Null, &store.data["assets"][&f.key]),
            &desc,
        );
        let path = f
            .source
            .join("blobs/.incoming")
            .join(format!("{key}.{}.jpg", s(&op["id"])));
        writer.append(op).unwrap();
        if i < 55 {
            fs::write(path, bytes).unwrap();
        } else {
            missing.push((path, bytes));
        }
    }
    let first = f.run().unwrap();
    assert_eq!(
        (first.done, first.total, first.added, first.pending),
        (55, 1092, 7, 1037)
    );
    let page = f
        .ctx
        .call("nas-archive:issues", &[json!({"offset":1032})])
        .unwrap();
    assert_eq!(page["rows"].as_array().unwrap().len(), 5);
    let reason = page["rows"][0]["reason"].clone();
    let filtered = f
        .ctx
        .call("nas-archive:issues", &[json!({"reason":reason})])
        .unwrap();
    assert_eq!(filtered["total"], page["counts"][reason.as_str().unwrap()]);
    assert_eq!(filtered["total"], 1037);
    assert!(filtered["rows"]
        .as_array()
        .unwrap()
        .iter()
        .all(|row| row["reason"] == reason));
    let empty = f
        .ctx
        .call("nas-archive:issues", &[json!({"reason":"targetCheck"})])
        .unwrap();
    assert_eq!(empty["total"], 0);
    let offline = f.target.with_file_name("NAS-offline");
    fs::rename(&f.target, &offline).unwrap();
    assert!(f.run().is_err());
    fs::rename(&offline, &f.target).unwrap();
    let reopened = Context::open(f._dir.path(), &f.ctx.profile, false, None).unwrap();
    let plan = Plan::load(&reopened).unwrap();
    let mut retry = Progress::default();
    run(&reopened, &plan, &mut retry).unwrap();
    assert_eq!((retry.done, retry.total, retry.added), (55, 1092, 0));
    for (path, bytes) in missing {
        fs::write(path, bytes).unwrap();
    }
    let finished = f.run().unwrap();
    assert_eq!(
        (finished.done, finished.total, finished.added),
        (1092, 1092, 1037)
    );
    let again = f.run().unwrap();
    #[cfg(unix)]
    assert_eq!(again.reused, 1092);
    assert_eq!((again.done, again.total, again.added), (1092, 1092, 0));
}

#[test]
fn nas_archive_reuse_and_invalidation() {
    let f = Fixture::new();
    assert_eq!(f.run().unwrap().added, 1);
    let warm = f.run().unwrap();
    assert_eq!(json!(warm)["reused"], 1);
    let target = load(&f.target, None).unwrap();
    let path = &target.originals[&f.key];
    let modified = fs::metadata(path).unwrap().modified().unwrap();
    fs::remove_file(path).unwrap();
    fs::write(path, b"xxxx xxxxxxxx").unwrap();
    fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    let damaged = f.run().unwrap();
    assert_eq!((damaged.done, damaged.pending, damaged.released), (0, 1, 0));
    let page = f.ctx.call("nas-archive:issues", &[]).unwrap();
    assert_eq!(page["rows"][0]["reason"], "targetCheck");
    assert_eq!(page["rows"][0]["id"], f.key);
    assert!(page["rows"][0]["lastConfirmed"].is_number());
    assert_eq!(fs::read(&f.original).unwrap(), BYTES);
    fs::write(path, BYTES).unwrap();
    assert_eq!(f.run().unwrap().done, 1);
    assert_eq!(f.ctx.call("nas-archive:issues", &[]).unwrap()["total"], 0);
    assert!(f
        .ctx
        .call(
            "nas-archive:location",
            &[json!({"id":f.key,"generation":page["generation"]})]
        )
        .is_err());
}

#[test]
fn nas_archive_pending_details_are_scoped() {
    let f = Fixture::new();
    fs::remove_file(&f.original).unwrap();
    assert_eq!(f.run().unwrap().pending, 1);
    let page = f.ctx.call("nas-archive:issues", &[]).unwrap();
    assert_eq!(page["rows"][0]["name"], "山花");
    assert_eq!(page["rows"][0]["reason"], "sourceMissing");
    let query = json!({"id":f.key,"generation":page["generation"]});
    let found = f
        .ctx
        .call("nas-archive:location", &[query.clone()])
        .unwrap();
    assert_eq!(found["path"], json!(f.source));
    assert_eq!(found["file"], false);
    let other = folder(f.target.parent().unwrap(), "otherNAS").unwrap();
    f.ctx.call("nas-archive:target", &[json!(other)]).unwrap();
    assert!(f.ctx.call("nas-archive:location", &[query]).is_err());
    assert_eq!(f.ctx.call("nas-archive:issues", &[]).unwrap()["total"], 0);
}

#[test]
fn nas_archive_wrong_target_pauses() {
    let mut f = Fixture::new();
    f.plan.target_id = id();
    f.plan.enabled = true;
    f.plan.save(&f.ctx).unwrap();
    f.ctx.call("nas-archive:run", &[]).unwrap();
    for _ in 0..200 {
        let state = f.ctx.call("nas-archive:status", &[]).unwrap();
        if state["running"] == false {
            assert_eq!(state["phase"], "需要检查");
            assert_eq!(state["needsAttention"], true);
            assert!(state["nextCheck"].is_null());
            assert_eq!(state["added"], 0);
            return;
        }
        thread::sleep(Duration::from_millis(20));
    }
    panic!("archive did not stop");
}

#[test]
#[ignore = "Requires an explicit directory on a mounted test share"]
fn nas_archive_isolated_share() {
    let mut f = Fixture::new();
    let share = std::env::var_os("JC_ARCHIVE_TEST_SHARE").unwrap();
    let sandbox = tempfile::Builder::new()
        .prefix("JianCang-QA-")
        .tempdir_in(share)
        .unwrap();
    let target = folder(sandbox.path(), "NAS").unwrap();
    f.ctx.call("nas-archive:target", &[json!(target)]).unwrap();
    f.plan = Plan::load(&f.ctx).unwrap();
    let before = tree(&f.source);
    assert_eq!(f.run().unwrap().added, 1);
    let offline = sandbox.path().join("offline");
    fs::rename(&target, &offline).unwrap();
    assert!(f.run().is_err());
    fs::rename(&offline, &target).unwrap();
    let next = f.run().unwrap();
    assert_eq!((next.done, next.added), (1, 0));
    assert_eq!(before, tree(&f.source));
    sandbox.close().unwrap();
}

#[test]
#[ignore = "Requires an explicit directory on a mounted test share"]
fn nas_archive_verify_existing_share() {
    let mut f = Fixture::new();
    assert_eq!(f.run().unwrap().added, 1);
    let before = tree(&f.source);
    let sandbox = tempfile::Builder::new()
        .prefix("JianCang-QA-")
        .tempdir_in(std::env::var_os("JC_ARCHIVE_TEST_SHARE").unwrap())
        .unwrap();
    let target = folder(sandbox.path(), "NAS").unwrap();
    for (file, data) in tree(&f.target) {
        let dst = target.join(file.strip_prefix(&f.target).unwrap());
        fs::create_dir_all(dst.parent().unwrap()).unwrap();
        fs::write(dst, data).unwrap();
    }
    f.ctx.call("nas-archive:target", &[json!(target)]).unwrap();
    f.plan = Plan::load(&f.ctx).unwrap();
    let first = f.run().unwrap();
    assert_eq!((first.done, first.added), (1, 0));
    let offline = sandbox.path().join("offline");
    fs::rename(&target, &offline).unwrap();
    assert!(f.run().is_err());
    fs::rename(&offline, &target).unwrap();
    let resumed = f.run().unwrap();
    assert_eq!((resumed.done, resumed.added), (1, 0));
    assert_eq!(before, tree(&f.source));
    sandbox.close().unwrap();
}

#[test]
fn nas_layout_collision_repair_rename() {
    let mut f = Fixture::new();
    let dir = f.target.join("blobs/集合/图集/摄影");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("山花.jpg"), b"keep").unwrap();
    assert_eq!(f.run().unwrap().added, 1);
    let file = dir.join("山花 (2).jpg");
    assert_eq!(fs::read(&file).unwrap(), BYTES);
    let store = Store::read(&f.target).unwrap();
    let op = store.ops.iter().find(|o| o.kind == "asset").unwrap();
    let slot = f
        .target
        .join(format!("blobs/.incoming/{}.{}.jpg", f.key, op.id));
    fs::rename(&file, &slot).unwrap();
    f.other
        .mutate(
            &f.reg,
            &json!({"action":"edit","ids":[f.key],"name":"新名"}),
        )
        .unwrap();
    let before = tree(&f.source);
    let mut p = Progress {
        repair: true,
        ..Default::default()
    };
    run(&f.ctx, &f.plan, &mut p).unwrap();
    assert_eq!(fs::read(dir.join("新名.jpg")).unwrap(), BYTES);
    assert_eq!(fs::read(dir.join("山花.jpg")).unwrap(), b"keep");
    assert_eq!(p.added, 0);
    assert_eq!(f.run().unwrap().added, 0);
    assert_eq!(before, tree(&f.source));
}
