// Pending records are persisted in the private profile before publication.
// Crash recovery accepts an existing immutable log entry only if its exact
// content matches. No cloud file is edited or removed.
use super::*;
use unicode_normalization::UnicodeNormalization;
const RETRY: &str = "有未发布的同步记录，请在同步状态中重试。";
fn journal(profile: &Path, e: &Value) -> R<PathBuf> {
    let lib = s(&e["libraryId"]);
    if !uuid(lib) {
        return Err(BAD.into());
    }
    Ok(profile.join(format!("native-sync-{lib}.json")))
}
fn read(profile: &Path, e: &Value) -> R<Value> {
    let p = journal(profile, e)?;
    if !p.try_exists().map_err(err)? {
        return Ok(json!({"device":id(),"counter":0,"pending":[],"undo":[],"redo":[]}));
    }
    let j = load_json(profile, &p, 100 << 20)?;
    if !uuid(s(&j["device"]))
        || !j["counter"].is_u64()
        || ["pending", "undo", "redo"]
            .iter()
            .any(|k| !j[*k].is_array())
    {
        return Err(BAD.into());
    }
    Ok(j)
}
pub(in super::super) fn status(profile: &Path, e: &Value, snap: Option<&Snapshot>) -> Value {
    let Ok(j) = read(profile, e) else {
        return json!({"pending":null,"error":BAD});
    };
    let undo = ids(&j["undo"]).last();
    let redo = ids(&j["redo"]).last();
    let pending = ids(&j["pending"]).len();
    let ready = pending == 0;
    json!({"pending":pending,"error":(!ready).then_some(RETRY),"publishedAt":j["publishedAt"],"conflicts":snap.map(|v|&v.library["syncConflicts"]),"canUndo":ready&&undo.is_some(),"canRedo":ready&&redo.is_some(),"redoRemoves":redo.is_some_and(|r|r["action"]=="trash"),"historyRevision":redo.or(undo).map(|v|&v["id"]),"undoRevision":undo.map(|v|&v["id"])})
}
fn filename(op: &Value) -> String {
    format!("{}-{}.json", op["counter"], s(&op["id"]))
}
fn path(root: &Path, op: &Value) -> R<PathBuf> {
    if !uuid(s(&op["deviceID"])) || !uuid(s(&op["id"])) || !op["counter"].is_u64() {
        return Err(BAD.into());
    }
    Ok(root
        .join("changes")
        .join(s(&op["deviceID"]))
        .join(filename(op)))
}
fn publish_queue(root: &Path, e: &Value, profile: &Path, j: &mut Value, store: &Store) -> R<()> {
    if ids(&j["pending"]).is_empty() {
        return Ok(());
    }
    publish_batch(root, e, j, store)?;
    write_json(&journal(profile, e)?, j)
}
fn publish_batch(root: &Path, e: &Value, j: &mut Value, store: &Store) -> R<()> {
    store.check(e)?;
    if ids(&j["pending"]).is_empty() {
        return Ok(());
    }
    let dev = s(&j["device"]);
    let c = store.clock.get(dev).copied().unwrap_or(0);
    let mut highest = c;
    let changes = root.join("changes");
    inside(root, &changes, true)?;
    let dir = folder(&changes, dev)?;
    let first = j["pending"][0]["counter"].as_u64().ok_or(BAD)?;
    if first > c + 1 || integer(&j["counter"])? < c {
        return Err(WAIT.into());
    }
    let mut recent = None;
    for raw in ids(&j["pending"]) {
        let file = filename(raw);
        let op = Op::read(raw.clone(), &store.header, dev, &file)?;
        if op.counter > highest + 1
            || op
                .clock
                .iter()
                .any(|(d, n)| d != dev && *n > store.clock.get(d).copied().unwrap_or_default())
        {
            return Err(WAIT.into());
        }
        inside(root, &dir, true)?;
        let target = dir.join(&file);
        if target.try_exists().map_err(err)? {
            if load_json(root, &target, 2 << 20)? != *raw {
                return Err(BAD.into());
            }
        } else {
            if op.counter != highest + 1 {
                return Err(STALE.into());
            }
            save(&dir, &file, raw, false)?;
        }
        highest = highest.max(op.counter);
        recent = Some(json!({"id":op.id,"counter":op.counter,"deviceID":dev}));
    }
    j["latest"] = recent.unwrap_or_default();
    j["pending"] = json!([]);
    j["publishedAt"] = json!(now());
    Ok(())
}
pub(super) fn wrap(field: &str, v: &Value) -> Value {
    let t = if v.is_null() {
        return json!({"null":{}});
    } else if v.is_boolean() {
        "bool"
    } else if v.is_string() {
        "string"
    } else if field == "rating" {
        "int"
    } else {
        "double"
    };
    json!({(t):{"_0":v}})
}
pub(super) fn record(kind: &str, k: &str, changes: Value, descriptor: &Value) -> Value {
    let mut out = json!({"entityKind":kind,"entityID":k,"changes":changes,"id":id()});
    if kind == "asset" {
        out["asset"] = descriptor.clone()
    }
    out
}
fn assemble(store: &Store, e: &Value, j: &mut Value, edits: Vec<Value>) -> R<()> {
    store.check(e)?;
    if !ids(&j["pending"]).is_empty() {
        return Err(RETRY.into());
    }
    let dev = s(&j["device"]).to_owned();
    let mut counter = integer(&j["counter"])?;
    if counter != store.clock.get(&dev).copied().unwrap_or_default() {
        return Err(WAIT.into());
    }
    if edits.len() > 10000 || edits.len() + store.ops.len() > 100000 {
        return Err(LIMIT.into());
    }
    let mut queue = vec![];
    let mut bytes = store.bytes;
    let mut clock = json!(store.clock);
    for mut raw in edits {
        counter += 1;
        clock[&dev] = json!(counter);
        raw["version"] = json!(1);
        raw["libraryID"] = e["libraryId"].clone();
        raw["deviceID"] = json!(dev);
        raw["clock"] = clock.clone();
        raw["counter"] = json!(counter);
        raw["device"] = json!({"platform":"windows","name":"Windows","model":"PC"});
        let len = raw.to_string().len() as u64;
        bytes += len;
        if len > (2 << 20) || bytes > MAX {
            return Err(LIMIT.into());
        }
        Op::read(raw.clone(), &store.header, &dev, &filename(&raw))?;
        queue.push(raw)
    }
    j["counter"] = json!(counter);
    j["pending"] = Value::Array(queue);
    Ok(())
}
fn transact(root: &Path, e: &Value, profile: &Path, j: &mut Value, store: &Store) -> R<()> {
    let header = load_json(root, &root.join("library.json"), 65536)?;
    if header != store.header {
        return Err(STALE.into());
    }
    if j.to_string().len() > (100 << 20) {
        return Err(LIMIT.into());
    }
    write_json(&journal(profile, e)?, j)?;
    publish_queue(root, e, profile, j, store)
}
fn sec() -> f64 {
    millis() as f64 / 1000.0
}
fn timestamp(value: &Value) -> f64 {
    chrono::DateTime::parse_from_rfc3339(s(value))
        .ok()
        .map(|v| v.timestamp_millis() as f64 / 1000.0)
        .unwrap_or_else(sec)
}
pub(super) fn delta(kind: &str, prev: &Value, next: &Value) -> Value {
    if next.is_null() {
        return json!({"life":wrap("life",&Value::Bool(false))});
    }
    let birth = prev.is_null();
    let mut diff = json!({});
    if birth {
        diff["life"] = wrap("life", &Value::Bool(true));
        diff["createdAt"] = wrap("createdAt", &json!(timestamp(&next["createdAt"])))
    }
    if birth || prev["name"] != next["name"] {
        diff["name"] = wrap("name", &next["name"])
    }
    if kind == "collection" {
        for (k, f) in [("color", "colorHex"), ("parentId", "parentID")] {
            if birth || next[k] != prev[k] {
                diff[f] = wrap(f, &next[k])
            }
        }
        if birth {
            diff["symbol"] = wrap("symbol", &json!("folder"))
        }
    } else {
        if birth {
            diff["eagleID"] = wrap("eagleID", &Value::Null)
        }
        for key in ["favorite", "note", "rating", "sourceURL"] {
            if birth || prev[key] != next[key] {
                diff[key] = wrap(key, &next[key])
            }
        }
        if birth || prev["trashed"] != next["trashed"] {
            diff["deletedAt"] = wrap("deletedAt", &json!((next["trashed"] == true).then(sec)))
        }
        for (key, prefix) in [("tags", "tag:"), ("collectionIds", "member:")] {
            let before = ids(&prev[key]).iter().map(s).collect::<BTreeSet<_>>();
            let after = ids(&next[key]).iter().map(s).collect::<BTreeSet<_>>();
            for v in before.symmetric_difference(&after) {
                diff[format!("{prefix}{v}")] = wrap(key, &Value::Bool(after.contains(v)))
            }
        }
    }
    diff
}
fn original_descriptor<'a>(store: &'a Store, key: &str) -> R<&'a Value> {
    let i = store
        .assets
        .get(key)
        .and_then(|a| a.descriptor)
        .ok_or(STALE)?;
    Ok(&store.ops[i].descriptor)
}
fn operations(store: &Store, after: &Value) -> R<(Vec<Value>, Value)> {
    let mut patches = vec![];
    let mut changed = vec![];
    for (table, kind) in [("collections", "collection"), ("assets", "asset")] {
        let before = store.data[table].as_object().ok_or(BAD)?;
        let next = after[table].as_object().ok_or(BAD)?;
        for k in before
            .keys()
            .chain(next.keys().filter(|key| !before.contains_key(*key)))
        {
            let a = &store.data[table][k];
            let b = &after[table][k];
            if a == b {
                continue;
            }
            let edit = delta(kind, a, b);
            if edit.as_object().is_none_or(|m| m.is_empty()) {
                continue;
            }
            let desc = if kind == "asset" {
                original_descriptor(store, k)?
            } else {
                &Value::Null
            };
            patches.push(record(kind, k, edit, desc));
            let mut b = b.clone();
            if kind == "asset" && !b.is_null() {
                for key in ["tags", "collectionIds"] {
                    if let Some(list) = b[key].as_array_mut() {
                        list.sort_by(|l, r| s(l).cmp(s(r)));
                    }
                }
                b.as_object_mut().ok_or(BAD)?.remove("trashedAt");
            }
            changed.push(json!([table, k, a, b]))
        }
    }
    Ok((patches, Value::Array(changed)))
}
fn reverse(store: &Store, j: &mut Value, cmd: &Value) -> R<(Value, Value)> {
    let redo = cmd["action"] == "redo";
    let (from, to) = if redo {
        ("redo", "undo")
    } else {
        ("undo", "redo")
    };
    let n = ids(&j[from]).len();
    if n == 0 {
        return Err(STALE.into());
    }
    let record = j[from][n - 1].take();
    if let Some(legacy) = record["legacyClock"].as_object() {
        if store.clock.iter().any(|(dev, n)| {
            j["device"] != *dev && legacy.get(dev).and_then(Value::as_u64) != Some(*n)
        }) || legacy
            .iter()
            .any(|(dev, n)| store.clock.get(dev).copied() != n.as_u64())
        {
            return Err("其他设备已写入新内容，无法安全撤销旧版记录。".into());
        }
    }
    if cmd["revision"].is_string() && cmd["revision"] != record["id"]
        || cmd["action"] == "undoOrganization" && cmd["batch"] != record["id"]
    {
        return Err(STALE.into());
    }
    let mut next = store.data.clone();
    for row in ids(&record["rows"]) {
        let table = s(&row[0]);
        let key = s(&row[1]);
        let (source, target) = if redo { (2, 3) } else { (3, 2) };
        if next[table][key] != row[source] {
            return Err("相关素材已有新变化，无法安全撤销。".into());
        }
        if row[target].is_null() {
            next[table].as_object_mut().ok_or(BAD)?.remove(key);
        } else {
            next[table][key] = row[target].clone()
        }
    }
    for (_, a) in next["assets"].as_object().ok_or(BAD)? {
        if ids(&a["collectionIds"])
            .iter()
            .any(|k| next["collections"][s(k)].is_null())
        {
            return Err(STALE.into());
        }
    }
    for (_, c) in next["collections"].as_object().ok_or(BAD)? {
        if c["parentId"].is_string() && next["collections"][s(&c["parentId"])].is_null() {
            return Err(STALE.into());
        }
    }
    let mut result = json!({"count":ids(&record["rows"]).len()});
    result[if redo { "redone" } else { "undone" }] = json!(true);
    j[from].as_array_mut().ok_or(BAD)?.pop();
    j[to].as_array_mut().ok_or(BAD)?.push(record);
    Ok((next, result))
}
pub(in super::super) fn mutate(
    profile: &Path,
    root: &Path,
    e: &Value,
    snap: &Snapshot,
    cmd: &Value,
) -> R<Value> {
    let store = Store::read_cached(root, Some(snap))?;
    store.check(e)?;
    if store.revision != snap.library["revision"] {
        return Err(STALE.into());
    }
    let mut j = read(profile, e)?;
    let action = s(&cmd["action"]);
    let history = matches!(action, "undo" | "redo" | "undoOrganization");
    if action == "organizationHistory" {
        let mut doc = store.data.clone();
        let mut changes = vec![];
        for record in ids(&j["undo"]) {
            let mut r = json!({"journal":{"id":record["id"],"time":record["time"],"action":record["action"]},"assets":[],"collections":[],"imported":[]});
            for item in ids(&record["rows"]) {
                if !item[2].is_null() || item[0] == "collections" {
                    r[s(&item[0])]
                        .as_array_mut()
                        .ok_or(BAD)?
                        .push(json!([item[1], item[2]]))
                }
            }
            changes.push(r)
        }
        doc["undo"] = Value::Array(changes);
        return Ok(json!({"batches":local::journal(&doc),"revision":store.revision}));
    }
    let (next, mut result) = if history {
        reverse(&store, &mut j, cmd)?
    } else {
        if cmd["revision"].is_string() && cmd["revision"] != store.revision {
            return Err(STALE.into());
        }
        let mut doc = store.data.clone();
        let result = if action == "purgeTrash" {
            if cmd["trashRevision"] != store.revision
                || cmd["all"] == true
                || ids(&cmd["ids"]).is_empty()
            {
                return Err(STALE.into());
            }
            for item in ids(&cmd["ids"]) {
                if doc["assets"][s(item)]["trashed"] != true {
                    return Err(STALE.into());
                }
                doc["assets"].as_object_mut().ok_or(BAD)?.remove(s(item));
            }
            json!({"count":ids(&cmd["ids"]).len()})
        } else {
            local::apply(&mut doc, cmd)?
        };
        (doc, result)
    };
    result["revision"] = json!(store.revision);
    if action.starts_with("plan") {
        return Ok(result);
    }
    let (edits, changed) = operations(&store, &next)?;
    if edits.is_empty() {
        return Ok(result);
    }
    if !history {
        remember_fields(&store, &mut j, &edits, false);
        j["redo"] = json!([]);
        if !matches!(
            action,
            "createCollection" | "deleteCollection" | "purgeTrash"
        ) && changed.to_string().len() < 2 << 20
        {
            let undo = j["undo"].as_array_mut().ok_or(BAD)?;
            let key = id();
            let mut rec = json!({"id":key,"time":millis(),"action":action,"group":cmd["undoGroup"],"rows":changed});
            if let Some(prev) = undo.last().filter(|r| {
                cmd["undoGroup"].is_string()
                    && cmd["undoGroup"] == r["group"]
                    && r["action"] == action
            }) {
                if !ids(&rec["rows"]).iter().any(|a| {
                    ids(&prev["rows"])
                        .iter()
                        .any(|b| b[0] == a[0] && b[1] == a[1])
                }) {
                    rec["id"] = prev["id"].clone();
                    rec["rows"]
                        .as_array_mut()
                        .unwrap()
                        .extend_from_slice(ids(&prev["rows"]));
                    undo.pop();
                }
            }
            result["journalID"] = rec["id"].clone();
            result["undoRevision"] = rec["id"].clone();
            undo.push(rec);
            if undo.len() > 30 {
                undo.remove(0);
            }
        }
    }
    assemble(&store, e, &mut j, edits)?;
    transact(root, e, profile, &mut j, &store)?;
    result["pending"] = json!(0);
    result["published"] = json!(true);
    Ok(result)
}
pub(in super::super) fn import(
    profile: &Path,
    root: &Path,
    e: &Value,
    snap: &Snapshot,
    collection: Option<&str>,
    path: &Path,
    meta: &Value,
) -> R<(String, bool)> {
    let store = Store::read_cached(root, Some(snap))?;
    store.check(e)?;
    if collection.is_some_and(|k| !store.data["collections"][k].is_object()) {
        return Err(STALE.into());
    }
    let mut j = read(profile, e)?;
    if !ids(&j["pending"]).is_empty() {
        return Err(RETRY.into());
    }
    let incoming = folder(&folder(root, "blobs")?, ".incoming")?;
    let mut digest = String::new();
    let mut bytes = 0;
    let temp = stage(&incoming, |file| {
        (digest, bytes) = digest_file(path, Some(file))?;
        Ok(())
    })?;
    let result = (|| -> R<()> {
        let a = local::incoming(path, meta, collection, &digest, bytes)?;
        let prev = &store.data["assets"][&digest];
        let birth = prev.is_null();
        let mut ext = s(&a["extension"]);
        let mut slot = id();
        let mut edits = vec![];
        if birth {
            let mut desc = json!({"blob":{"sha256":digest,"byteCount":bytes},"kind":a["kind"],"fileExtension":ext,"pixelWidth":a["width"],"pixelHeight":a["height"],"createdAt":timestamp(&a["createdAt"])-EPOCH,"importedAt":timestamp(&a["importedAt"])-EPOCH});
            if a["duration"].is_number() {
                desc["duration"] = a["duration"].clone()
            }
            let mut op = record("asset", &digest, delta("asset", prev, &a), &desc);
            op["id"] = json!(slot);
            if a["postPosition"].is_object() {
                op["postPosition"] = a["postPosition"].clone()
            }
            edits.push(op)
        } else {
            let state = &store.assets[&digest];
            let birth = state
                .births
                .iter()
                .find(|idx| dominates(&store.ops[**idx].clock, &state.deletions))
                .ok_or(STALE)?;
            slot = store.ops[*birth].id.clone();
            ext = s(&prev["extension"]);
            let mut merged = prev.clone();
            for key in ["tags", "collectionIds"] {
                for v in ids(&a[key]) {
                    if !ids(&merged[key]).contains(v) {
                        merged[key].as_array_mut().ok_or(BAD)?.push(v.clone())
                    }
                }
            }
            merged["trashed"] = json!(false);
            let d = delta("asset", prev, &merged);
            if d.as_object().is_some_and(|o| !o.is_empty()) {
                edits.push(record(
                    "asset",
                    &digest,
                    d,
                    original_descriptor(&store, &digest)?,
                ))
            }
        }
        assemble(&store, e, &mut j, edits)?;
        let mut filename = format!("{digest}.{slot}");
        if !ext.is_empty() {
            filename.push('.');
            filename.push_str(ext)
        }
        let out = incoming.join(filename);
        if out.try_exists().map_err(err)? {
            inside(root, &out, false)?;
            if digest_file(&out, None)?.0 != digest {
                return Err(STALE.into());
            }
        } else {
            inside(root, &incoming, true)?;
            publish(&temp, &out)?
        }
        transact(root, e, profile, &mut j, &store)
    })();
    let _ = fs::remove_file(&temp);
    result?;
    let added = store.data["assets"][&digest].is_null();
    Ok((digest, added))
}

fn display(field: &str) -> &str {
    match field {
        "life" => "是否存在",
        "name" => "名称",
        "rating" => "评分",
        "favorite" => "收藏",
        "deletedAt" => "回收站状态",
        "note" => "备注",
        "parentID" => "上级集合",
        "sourceURL" => "来源",
        "colorHex" => "颜色",
        _ => field.strip_prefix("tag:").unwrap_or(field),
    }
}
fn selectable(store: &Store, kind: &str, key: &str, field: &str, value: &Value) -> bool {
    if let Some(c) = field.strip_prefix("member:") {
        return value == false || store.data["collections"][c].is_object();
    }
    if field.starts_with("tag:") {
        return true;
    }
    if kind == "asset" {
        return matches!(
            field,
            "name" | "note" | "favorite" | "rating" | "deletedAt" | "createdAt"
        ) || field == "sourceURL"
            && (value.is_null()
                || url::Url::parse(s(value)).is_ok_and(|u| {
                    matches!(u.scheme(), "http" | "https")
                        && u.username().is_empty()
                        && u.password().is_none()
                }));
    }
    if !matches!(field, "name" | "parentID" | "colorHex" | "symbol") {
        return false;
    }
    let mut parent = value;
    if field == "parentID" {
        while !parent.is_null() {
            let k = s(parent);
            if k == key || !store.data["collections"][k].is_object() {
                return false;
            }
            parent = &store.data["collections"][k]["parentId"];
        }
    }
    true
}
// A merge is an explicit alternative, never the default resolution. Only
// offer it when every version can be previewed in full. The writer rebuilds
// the candidate from the current log, never trusting text sent back by the UI.
fn merge_notes(versions: usize, candidates: &[Value]) -> Option<String> {
    if versions != candidates.len() {
        return None;
    }
    let mut seen = HashSet::new();
    let mut notes = Vec::new();
    // As on Apple, keep the current version first, then use operation ID
    // order. Whitespace inside a version belongs to the user's note.
    let (winner, others) = candidates.split_first()?;
    let mut ordered: Vec<_> = others.iter().collect();
    ordered.sort_by(|a, b| s(&a["operationId"]).cmp(s(&b["operationId"])));
    for candidate in std::iter::once(winner).chain(ordered) {
        if candidate["selectable"] != true || candidate["valueTruncated"] == true {
            return None;
        }
        let note = candidate["value"].as_str()?;
        if note.trim().is_empty() {
            return None;
        }
        if seen.insert(note.nfc().collect::<String>()) {
            notes.push(note);
        }
    }
    let merged = notes.join("\n\n");
    (notes.len() > 1 && merged.len() <= 1_048_576).then_some(merged)
}

#[test]
fn merge_notes_requires_all_versions_and_respects_clears() {
    let note = |id: &str, value: &str| json!({"operationId":id,"selectable":true,"value":value,"valueTruncated":false});
    let winner = note("z", " 甲 ");
    let b = note("b", "乙");
    let a = note("a", "丙");
    assert_eq!(
        merge_notes(3, &[winner.clone(), b.clone(), a]).as_deref(),
        Some(" 甲 \n\n丙\n\n乙")
    );
    assert_eq!(merge_notes(3, &[winner.clone(), b.clone()]), None);
    assert_eq!(merge_notes(3, &[winner, b, note("c", " ")]), None);
}

pub(super) fn conflicts(store: &Store, writable: bool) -> Vec<Value> {
    let mut list = vec![];
    for (kind, entities) in [("asset", &store.assets), ("collection", &store.collections)] {
        for (key, state) in entities {
            for (field, versions) in &state.fields {
                let cycle =
                    kind == "collection" && field == "parentID" && store.cycles.contains(key);
                let live = state.get(&store.ops, "life") == true;
                if !cycle && (versions.len() < 2 || field != "life" && !live) {
                    continue;
                }
                let Some(win) = state.winner(&store.ops, field) else {
                    continue;
                };
                let selected = &win.changes[field];
                if !cycle
                    && versions.iter().all(|idx| {
                        let v = &store.ops[*idx].changes[field];
                        v == selected
                            || v.is_string()
                                && selected.is_string()
                                && s(v).nfc().eq(s(selected).nfc())
                    })
                {
                    continue;
                }
                let mut order = versions.clone();
                order.sort_by(|a, b| store.ops[*b].score(field).cmp(&store.ops[*a].score(field)));
                let signature = sha256(
                    json!([
                        kind,
                        key,
                        field,
                        order.iter().map(|i| &store.ops[*i].id).collect::<Vec<_>>(),
                        if cycle { &store.revision } else { "" }
                    ])
                    .to_string()
                    .as_bytes(),
                );
                let ack = writable && !live && field == "life";
                let mut candidates = vec![];
                for idx in order.into_iter().take(32) {
                    let op = &store.ops[idx];
                    let value = &op.changes[field];
                    let truncated = s(value).chars().count() > 4096;
                    let allow = writable
                        && !cycle
                        && live
                        && selectable(store, kind, key, field, value)
                        && (!truncated || op.id == win.id);
                    let v = if truncated {
                        json!(s(value).chars().take(4096).collect::<String>())
                    } else {
                        value.clone()
                    };
                    candidates.push(json!({"choiceId":op.id,"deviceId":op.device,"operationId":op.id,"counter":op.counter,"value":v,"valueTruncated":truncated,"selectable":allow,"device":op.info,"displayValue":if field=="parentID"{&store.data["collections"][s(value)]["name"]}else{&Value::Null}}));
                }
                let merged_note = if kind == "asset" && field == "note" && writable {
                    merge_notes(versions.len(), &candidates)
                } else {
                    None
                };
                list.push(json!({"mergedNote":merged_note,"kind":kind,"entityId":key,"entityName":state.get(&store.ops,"name"),"field":field,"fieldLabel":display(field),"reason":if cycle{"collection-cycle"}else{"concurrent-field"},"signature":signature,"winnerId":win.id,"resolvable":ack||writable&&cycle||candidates.iter().any(|v|v["selectable"]==true),"moveToRoot":cycle&&writable,"acknowledgeDeletion":ack,"candidates":candidates,"candidateCount":versions.len()}));
            }
        }
    }
    list
}
// Only explicit note merges are reversible here. Keep operation references
// in the private write journal, never copies of notes supplied by the client.
// A concurrent edit (even an identical value), deletion or incomplete replica
// disables the entire batch. Undo publishes new causal records, never deletes.
// Keep operation IDs only. Before/after values come from the immutable sync
// log on every preview and again on apply, never from a renderer payload.
fn remember_fields(store: &Store, j: &mut Value, edits: &[Value], merged: bool) {
    let mut rows = Vec::new();
    for edit in edits {
        if edit["entityKind"] != "asset" {
            continue;
        }
        let key = s(&edit["entityID"]);
        let Some(entity) = store.assets.get(key) else {
            continue;
        };
        let Some(changes) = edit["changes"].as_object() else {
            return;
        };
        if changes.contains_key("life") || changes.contains_key("deletedAt") {
            continue;
        }
        for field in changes
            .keys()
            .filter(|v| *v == "note" || v.starts_with("tag:") || v.starts_with("member:"))
        {
            if rows.len() >= 500 {
                return;
            }
            let collection = field
                .strip_prefix("member:")
                .and_then(|k| store.collections.get(k));
            rows.push(json!({"key":key,"field":field,"to":edit["id"],"from":entity.winner(&store.ops,field).map(|v|&v.id),
                "life":entity.winner(&store.ops,"life").map(|v|&v.id),"trash":entity.winner(&store.ops,"deletedAt").map(|v|&v.id),
                "collection":collection.and_then(|c|c.winner(&store.ops,"life")).map(|v|&v.id)}));
        }
    }
    if rows.is_empty() || serde_json::to_vec(&rows).map_or(true, |v| v.len() > 256 * 1024) {
        return;
    }
    if !j["fieldHistory"].is_array() {
        j["fieldHistory"] = json!([])
    }
    if let Some(list) = j["fieldHistory"].as_array_mut() {
        list.push(json!({"id":id(),"time":millis(),"merged":merged,"items":rows}));
        if list.len() > 20 {
            list.remove(0);
        }
    }
}
fn field_history(store: &Store, j: &Value, batch: Option<&str>) -> Vec<Value> {
    if ids(&j["fieldHistory"]).is_empty() || !ids(&j["pending"]).is_empty() {
        return vec![];
    }
    let ops: HashMap<_, _> = store
        .ops
        .iter()
        .map(|op| (op.id.as_str(), op.as_ref()))
        .collect();
    let mut output = vec![];
    let mut bytes = 0usize;
    for saved in ids(&j["fieldHistory"])
        .iter()
        .rev()
        .filter(|b| batch.is_none_or(|id| b["id"] == id))
    {
        let mut verified = true;
        let mut items = vec![];
        for row in ids(&saved["items"]) {
            let key = s(&row["key"]);
            let field = s(&row["field"]);
            let Some(entity) = store.assets.get(key) else {
                verified = false;
                continue;
            };
            let Some(change) = ops.get(s(&row["to"])) else {
                verified = false;
                continue;
            };
            let old = ops.get(s(&row["from"]));
            let before = if let Some(previous) = old {
                if previous.kind != "asset"
                    || previous.key != key
                    || !dominates(&change.clock, &previous.clock)
                {
                    verified = false;
                }
                previous.changes.get(field).cloned().unwrap_or_default()
            } else {
                if !row["from"].is_null() || field == "note" {
                    verified = false;
                }
                json!(false)
            };
            let current = change.changes.get(field).cloned().unwrap_or_default();
            let single = |name: &str, id: &Value| {
                entity.fields.get(name).is_some_and(|rows| rows.len() == 1)
                    && entity
                        .winner(&store.ops, name)
                        .is_some_and(|op| op.id == *id)
            };
            verified &= change.kind == "asset"
                && change.key == key
                && change.device == j["device"]
                && single(field, &row["to"])
                && single("life", &row["life"])
                && single("deletedAt", &row["trash"])
                && entity.get(&store.ops, "life") == true
                && entity.get(&store.ops, "deletedAt").is_null();
            let label = if let Some(c) = field.strip_prefix("member:") {
                verified &= store.collections.get(c).is_some_and(|e| {
                    e.fields.get("life").is_some_and(|rows| rows.len() == 1)
                        && e.winner(&store.ops, "life")
                            .is_some_and(|op| op.id == row["collection"])
                        && e.get(&store.ops, "life") == true
                });
                format!("集合 · {}", s(&store.data["collections"][c]["name"]))
            } else if let Some(tag) = field.strip_prefix("tag:") {
                format!("标签 · {tag}")
            } else if field == "note" {
                "备注".to_owned()
            } else {
                verified = false;
                continue;
            };
            verified &= if field == "note" {
                before.is_string() && current.is_string()
            } else {
                before.is_boolean() && current.is_boolean()
            };
            items.push(json!({"name":entity.get(&store.ops,"name"),"key":key,"field":field,"label":label,"before":before,"current":current}));
        }
        if items.is_empty() {
            continue;
        }
        let item = json!({"id":saved["id"],"time":saved["time"],"device":j["device"],"merged":saved["merged"],"available":verified,"items":items});
        bytes += item.to_string().len();
        if bytes > 4 * 1024 * 1024 {
            break;
        }
        output.push(item);
    }
    output
}

fn merged_note_preview(store: &Store, journal: &Value) -> Option<Value> {
    let saved = &journal["mergedNotesUndo"];
    let entries = ids(&saved["items"]);
    if entries.is_empty()
        || entries.len() > 80
        || !uuid(s(&saved["id"]))
        || !ids(&journal["pending"]).is_empty()
    {
        return None;
    }
    let old_ids: HashSet<_> = entries.iter().map(|item| s(&item["before"])).collect();
    let prior: HashMap<_, _> = store
        .ops
        .iter()
        .filter(|op| old_ids.contains(op.id.as_str()))
        .map(|op| (op.id.as_str(), op))
        .collect();
    let mut seen = HashSet::new();
    let mut preview = Vec::new();
    for item in entries {
        let key = s(&item["key"]);
        let entity = store.assets.get(key)?;
        let original = prior.get(s(&item["before"]))?;
        let merged = entity.winner(&store.ops, "note")?;
        let before = original.changes.get("note")?.as_str()?;
        let current = merged.changes.get("note")?.as_str()?;
        if !seen.insert(key)
            || original.kind != "asset"
            || original.key != key
            || entity.fields.get("note")?.len() != 1
            || entity.fields.get("life")?.len() != 1
            || entity.fields.get("deletedAt")?.len() != 1
            || entity.get(&store.ops, "life") != true
            || !entity.get(&store.ops, "deletedAt").is_null()
            || entity.winner(&store.ops, "life")?.id != item["life"]
            || entity.winner(&store.ops, "deletedAt")?.id != item["trash"]
            || merged.id != item["after"]
            || merged.device != journal["device"]
            || !dominates(&merged.clock, &original.clock)
            || sha256(before.as_bytes()) != item["oldDigest"]
            || sha256(current.as_bytes()) != item["newDigest"]
        {
            return None;
        }
        preview.push(json!({
            "key":key, "name":entity.get(&store.ops, "name"),
            "current":current, "before":before
        }));
    }
    Some(json!({"id":saved["id"],"items":preview}))
}

pub(in super::super) fn command(
    profile: &Path,
    root: &Path,
    e: &Value,
    name: &str,
    b: &Value,
) -> R<Value> {
    let mut j = read(profile, e)?;
    if name == "sync:latest-record-path" {
        let p = path(root, &j["latest"])?;
        inside(root, &p, false)?;
        if load_json(root, &p, 2 << 20)?["libraryID"] != e["libraryId"] {
            return Err(STALE.into());
        }
        return Ok(json!(p));
    }
    let store = Store::read(root)?;
    if store.header["libraryID"] != e["libraryId"] {
        return Err(STALE.into());
    }
    if name == "sync:retry-write" {
        publish_queue(root, e, profile, &mut j, &store)?;
        return Ok(json!({"ok":true,"pending":0}));
    }
    if name == "sync-conflicts:resolve" && b["action"] == "undoFieldBatch" {
        store.check(e)?;
        let batch = s(&b["batchId"]);
        let preview = field_history(&store, &j, Some(batch))
            .pop()
            .filter(|x| x["available"] == true)
            .ok_or("版本已变化，无法安全撤回这一批。请刷新查看，当前内容已保留。")?;
        let mut rows: BTreeMap<&str, Value> = BTreeMap::new();
        for item in ids(&preview["items"]) {
            let key = s(&item["key"]);
            let field = s(&item["field"]);
            rows.entry(key).or_insert_with(|| json!({}))[field] = wrap(field, &item["before"]);
        }
        let count = rows.len();
        let mut edits = Vec::new();
        for (key, changes) in rows {
            edits.push(record(
                "asset",
                key,
                changes,
                original_descriptor(&store, key)?,
            ));
        }
        assemble(&store, e, &mut j, edits)?;
        if let Some(rows) = j["fieldHistory"].as_array_mut() {
            rows.retain(|row| row["id"] != batch);
        }
        // A selective reversal branches from the current state.
        j["redo"] = json!([]);
        transact(root, e, profile, &mut j, &store)?;
        return Ok(json!({"ok":true,"count":count}));
    }
    if name == "sync-conflicts:resolve" && b["action"] == "undoMergedNotes" {
        store.check(e)?;
        let preview = merged_note_preview(&store, &j)
            .filter(|undo| undo["id"] == b["batchId"])
            .ok_or("备注或素材版本已变化，无法撤回本次合并。请刷新后查看。")?;
        let mut records = Vec::new();
        for item in ids(&preview["items"]) {
            let key = s(&item["key"]);
            records.push(record(
                "asset",
                key,
                json!({"note":wrap("note", &item["before"])}),
                original_descriptor(&store, key)?,
            ));
        }
        let count = records.len();
        assemble(&store, e, &mut j, records)?;
        j["mergedNotesUndo"] = Value::Null;
        transact(root, e, profile, &mut j, &store)?;
        return Ok(json!({"ok":true,"count":count}));
    }
    let writable = store.check(e).is_ok();
    let mut issues = conflicts(&store, writable);
    issues.retain(|row| !ids(&j["acknowledged"]).contains(&row["signature"]));
    if name == "sync-conflicts:list" {
        let total = issues.len();
        issues.truncate(200);
        let undo = if writable {
            merged_note_preview(&store, &j)
        } else {
            None
        };
        return Ok(
            json!({"fieldHistory":if writable {field_history(&store,&j,None)}else{vec![]},"mergedNotesUndo":undo,"format":store.header["version"],"total":total,"truncated":total>issues.len(),"conflicts":issues,"logIncomplete":store.waiting>0}),
        );
    }
    let commands = match name {
        "sync-conflicts:resolve" => std::slice::from_ref(b),
        "sync-conflicts:resolve-batch" => ids(b),
        _ => return Err(INVALID.into()),
    };
    if commands.is_empty() || commands.len() > 80 {
        return Err(LIMIT.into());
    }
    let mut seen = HashSet::new();
    let mut edits = vec![];
    let mut results = vec![];
    let mut merged_notes = vec![];
    for cmd in commands {
        let row = issues
            .iter()
            .find(|v| {
                v["signature"] == cmd["signature"]
                    && v["resolvable"] == true
                    && v["kind"] == cmd["kind"]
                    && v["entityId"] == cmd["entityId"]
                    && v["field"] == cmd["field"]
            })
            .ok_or(STALE)?;
        if !seen.insert(s(&row["signature"])) {
            return Err(STALE.into());
        }
        let kind = s(&row["kind"]);
        let key = s(&row["entityId"]);
        let field = s(&row["field"]);
        let ack = cmd["acknowledgeDeletion"] == true && row["acknowledgeDeletion"] == true;
        if ack {
            if !j["acknowledged"].is_array() {
                j["acknowledged"] = json!([])
            }
            j["acknowledged"]
                .as_array_mut()
                .ok_or(BAD)?
                .push(row["signature"].clone());
        } else {
            let value = if cmd["choiceId"] == "merge-notes" && row["mergedNote"].is_string() {
                &row["mergedNote"]
            } else if cmd["moveToRoot"] == true && row["moveToRoot"] == true {
                &Value::Null
            } else {
                let choice = ids(&row["candidates"])
                    .iter()
                    .find(|v| v["selectable"] == true && v["choiceId"] == cmd["choiceId"])
                    .ok_or(STALE)?;
                store
                    .ops
                    .iter()
                    .find(|op| choice["choiceId"] == op.id)
                    .and_then(|op| op.changes.get(field))
                    .ok_or(STALE)?
            };
            let a = if kind == "asset" {
                original_descriptor(&store, key)?
            } else {
                &Value::Null
            };
            let edit = record(kind, key, json!({(field):wrap(field,value)}), a);
            if cmd["choiceId"] == "merge-notes" && kind == "asset" && field == "note" {
                let state = store.assets.get(key).ok_or(STALE)?;
                let old = state.get(&store.ops, field);
                merged_notes.push(json!({
                    "key":key, "before":row["winnerId"], "after":edit["id"],
                    "life":state.winner(&store.ops, "life").map(|op| &op.id),
                    "trash":state.winner(&store.ops, "deletedAt").map(|op| &op.id),
                    "oldDigest":sha256(s(old).as_bytes()),
                    "newDigest":sha256(s(value).as_bytes())
                }));
            }
            edits.push(edit);
        }
        results.push(json!({"signature":row["signature"],"status":"resolved","acknowledged":ack}))
    }
    remember_fields(&store, &mut j, &edits, !merged_notes.is_empty());
    assemble(&store, e, &mut j, edits)?;
    if !merged_notes.is_empty() {
        j["mergedNotesUndo"] = json!({"id":id(),"items":merged_notes});
    }
    transact(root, e, profile, &mut j, &store)?;
    Ok(
        json!({"ok":true,"count":commands.len(),"results":results,"pending":0,"acknowledged":results[0]["acknowledged"]}),
    )
}

// A legacy installation may have committed edits to SQLite but not yet
// copied them to iCloud. Read its WAL-aware snapshot, replay immutable records
// with their original device/counter, and leave both the database and staged
// files untouched. Subsequent native operations use a separate writer UUID.
fn resume_legacy(profile: &Path, root: &Path, e: &Value, j: &mut Value) -> R<bool> {
    let old = profile.join("directory-sync-write-v1");
    let file = old.join("journal.sqlite");
    if !file.try_exists().map_err(err)? {
        return Ok(false);
    }
    inside(profile, &file, false)?;
    for fname in ["journal.sqlite-wal", "journal.sqlite-shm"] {
        let side = old.join(fname);
        if side.try_exists().map_err(err)? {
            inside(profile, &side, false)?
        }
    }
    let mut rows=super::super::super::legacy::read(&file,
  "SELECT o.library_id, o.counter, o.payload, o.staged, p.device_id, p.counter FROM outbound AS o LEFT JOIN producer AS p ON p.library_id=o.library_id ORDER BY o.library_id, o.counter")?;
    rows.retain(|row| row.first().is_some_and(|k| e["libraryId"] == k.as_str()));
    if rows.is_empty() {
        return Ok(false);
    }
    let receipt = sha256(serde_json::to_vec(&rows).map_err(|_| BAD)?.as_slice());
    if j["legacyReceipt"] == receipt {
        return Ok(false);
    }
    let store = Store::read(root)?;
    store.check(e)?;
    let dev = &rows[0][4];
    let end = rows[0][5].parse::<u64>().map_err(|_| BAD)?;
    if !uuid(dev) || end < rows.len() as u64 {
        return Err(BAD.into());
    }
    let mut last = end - rows.len() as u64;
    if store.clock.get(dev).copied().unwrap_or(0) < last {
        return Err(WAIT.into());
    }
    let mut pending = Vec::new();
    let mut uploads = Vec::new();
    let mut bytes = store.bytes;
    for row in &rows {
        last += 1;
        if row[1] != last.to_string() || row[4] != *dev || row[5] != end.to_string() {
            return Err(BAD.into());
        }
        let raw: Value = serde_json::from_str(&row[2]).map_err(|_| BAD)?;
        let op = Op::read(raw.clone(), &store.header, dev, &filename(&raw))?;
        if op.counter != last
            || op
                .clock
                .iter()
                .any(|(d, n)| d != dev && *n > store.clock.get(d).copied().unwrap_or(0))
        {
            return Err(WAIT.into());
        }
        let dest = path(root, &raw)?;
        if dest.try_exists().map_err(err)? {
            if load_json(root, &dest, 2 << 20)? != raw {
                return Err(STALE.into());
            }
            continue;
        }
        bytes += row[2].len() as u64;
        if !row[3].is_empty() {
            let key = row[3]
                .strip_prefix("sync-original-")
                .and_then(|name| name.strip_suffix(".part"))
                .ok_or(UNSAFE)?;
            if !uuid(key)
                || op.kind != "asset"
                || op.changes.get("life") != Some(&Value::Bool(true))
            {
                return Err(BAD.into());
            }
            let source = old.join("staging").join(&row[3]);
            inside(profile, &source, false)?;
            let hash = op.key;
            let length = integer(&op.descriptor["blob"]["byteCount"])?;
            let ext = s(&op.descriptor["fileExtension"]);
            let mut dest = format!("{hash}.{}", op.id);
            if !ext.is_empty() {
                dest.push('.');
                dest.push_str(ext)
            }
            uploads.push((source, dest, (hash, length)));
        } else if op.kind == "asset" && op.changes.get("life") == Some(&Value::Bool(true)) {
            return Err("旧版待上传原件暂不可用。".into());
        }
        pending.push(raw);
    }
    if bytes > MAX || store.ops.len() + pending.len() > 100000 {
        return Err(LIMIT.into());
    }
    for (source, dest, expected) in uploads {
        inside(profile, &source, false)?;
        let incoming = folder(&folder(root, "blobs")?, ".incoming")?;
        let p = incoming.join(&dest);
        if p.try_exists().map_err(err)? {
            inside(root, &p, false)?;
            if digest_file(&p, None)? != expected {
                return Err(STALE.into());
            }
            continue;
        }
        let tmp = stage(&incoming, |file| {
            if digest_file(&source, Some(file))? != expected {
                return Err("旧版暂存原件校验失败。".into());
            }
            Ok(())
        })?;
        if load_json(root, &root.join("library.json"), 65536)? != store.header {
            let _ = fs::remove_file(tmp);
            return Err(STALE.into());
        }
        publish(&tmp, &p)?
    }
    let mut incoming = json!({"device":dev,"counter":end,"pending":pending});
    publish_batch(root, e, &mut incoming, &store)?;
    if incoming["latest"].is_object() {
        j["latest"] = incoming["latest"].take();
        j["publishedAt"] = incoming["publishedAt"].take();
    }
    j["legacyReceipt"] = json!(receipt);
    write_json(&journal(profile, e)?, j)?;
    Ok(true)
}
pub(in super::super) fn resume(profile: &Path, e: &Value) -> R<bool> {
    if e["kind"] != "jiancang" || e["syncWritable"] != true {
        return Ok(false);
    }
    let root = Path::new(s(&e["root"]));
    let mut j = read(profile, e)?;
    let mut changed = resume_legacy(profile, root, e, &mut j).map_err(|error| {
        format!("旧版同步队列尚未完成，已保留记录和原件，请重试或回到旧版完成同步。{error}")
    })?;
    if !ids(&j["pending"]).is_empty() {
        let store = Store::read(root)?;
        publish_queue(root, e, profile, &mut j, &store)?;
        changed = true;
    }
    // Undo history is optional. A missing table in early versions must
    // never suppress a successfully validated outbound queue.
    if let Ok(copied) = restore_history(profile, root, e, &mut j) {
        changed |= copied;
    }
    Ok(changed)
}

// Legacy undo records only contain individual register changes. Build complete
// before/after rows from a verified, contiguous suffix of that history. Stop
// at structural edits, concurrent registers or a field changed by a peer.
fn recover_history_row(
    store: &Store,
    aliases: &HashMap<String, Value>,
    data: &mut Value,
    versions: &mut HashMap<(String, String), Value>,
    input: &[String],
    redo: bool,
) -> R<Value> {
    let groups: Value = serde_json::from_str(&input[4]).map_err(|_| BAD)?;
    let mut seen = HashSet::new();
    let mut rows = vec![];
    let (value, target, version, other) = if redo {
        ("before", "after", "prior", "next")
    } else {
        ("after", "before", "next", "prior")
    };
    for group in ids(&groups) {
        let key = s(&group["id"]);
        if group["kind"] != "asset"
            || group["birth"].is_object()
            || !seen.insert(key)
            || ids(&group["fields"]).is_empty()
        {
            return Err(STALE.into());
        }
        let state = store.assets.get(key).ok_or(STALE)?;
        let item = &mut data["assets"][key];
        if !item.is_object() || state.fields.get("life").is_none_or(|v| v.len() != 1) {
            return Err(STALE.into());
        }
        let original = item.clone();
        for change in ids(&group["fields"]) {
            let field = s(&change["field"]);
            if state.fields.get(field).is_some_and(|v| v.len() > 1)
                || !uuid(s(&change["next"]))
                || change.get("prior").is_none()
            {
                return Err(STALE.into());
            }
            let token = versions
                .entry((key.into(), field.into()))
                .or_insert_with(|| {
                    let Some(op) = state.winner(&store.ops, field) else {
                        return Value::Null;
                    };
                    aliases
                        .get(&op.id)
                        .and_then(|a| a.get(field))
                        .cloned()
                        .unwrap_or_else(|| json!(op.id))
                });
            if *token != change[version] {
                return Err(STALE.into());
            }
            let expected = change.get(value).ok_or(BAD)?;
            let next = change.get(target).ok_or(BAD)?;
            decode("asset", field, &wrap(field, next))?;
            if let Some((prefix, t)) = field.split_once(':') {
                let list = match prefix {
                    "tag" => "tags",
                    "member" if !store.data["collections"][t].is_null() => "collectionIds",
                    _ => return Err(STALE.into()),
                };
                let cells = item[list].as_array_mut().ok_or(BAD)?;
                if expected.as_bool() != Some(cells.iter().any(|x| x == t)) {
                    return Err(STALE.into());
                }
                cells.retain(|x| x != t);
                if next == true {
                    cells.push(json!(t));
                    cells.sort_by(|a, b| s(a).cmp(s(b)));
                }
            } else if field == "deletedAt" {
                if item["trashed"] != !expected.is_null() {
                    return Err(STALE.into());
                }
                item["trashed"] = json!(!next.is_null());
            } else {
                if !matches!(field, "name" | "note" | "sourceURL" | "favorite" | "rating")
                    || item[field] != *expected
                    || !selectable(store, "asset", key, field, next)
                {
                    return Err(STALE.into());
                }
                item[field] = next.clone()
            }
            *token = change[other].clone();
        }
        if original == *item {
            return Err(STALE.into());
        }
        rows.push(if redo {
            json!(["assets", key, original, item])
        } else {
            json!(["assets", key, item, original])
        });
    }
    if rows.is_empty() {
        return Err(STALE.into());
    }
    let journal = &groups[0]["journal"];
    let mut clock = store.clock.clone();
    // A recovered row may be replayed after newer native edits were undone.
    // No operation from another writer is allowed to sneak in between.
    clock.retain(|_, n| *n > 0);
    let action = if input[3] == "1" {
        "trash"
    } else {
        journal["action"].as_str().unwrap_or("edit")
    };
    Ok(
        json!({"id":input[0],"time":journal["time"].as_i64().unwrap_or(0),"action":action,"rows":rows,"legacyClock":clock}),
    )
}
fn restore_history(profile: &Path, root: &Path, e: &Value, j: &mut Value) -> R<bool> {
    if j["historyImported"] == true || j["counter"] != 0 || !ids(&j["pending"]).is_empty() {
        return Ok(false);
    }
    let db = profile.join("directory-sync-write-v1/journal.sqlite");
    if !db.try_exists().map_err(err)? {
        return Ok(false);
    }
    inside(profile, &db, false)?;
    let raw = super::super::super::legacy::read(
        &db,
        "SELECT id,library_id,undone,removes,payload FROM edit_history ORDER BY id DESC",
    )?;
    let rows = raw
        .iter()
        .filter(|r| e["libraryId"] == r[1])
        .take(30)
        .collect::<Vec<_>>();
    if !rows.is_empty() {
        let store = Store::read(root)?;
        store.check(e)?;
        let mut aliases = HashMap::new();
        for item in super::super::super::legacy::read(
            &db,
            "SELECT library_id,operation_id,fields FROM edit_history_aliases",
        )? {
            if e["libraryId"] == item[0] {
                aliases.insert(
                    item[1].clone(),
                    serde_json::from_str(&item[2]).map_err(|_| BAD)?,
                );
            }
        }
        let mut bytes = 0;
        for (redo, key) in [(false, "undo"), (true, "redo")] {
            let mut data = store.data.clone();
            let mut versions = HashMap::new();
            let mut recovered = vec![];
            let mut candidates = rows
                .iter()
                .filter(|r| r[2] == if redo { "1" } else { "0" })
                .collect::<Vec<_>>();
            if redo {
                candidates.reverse()
            }
            for row in candidates {
                let Ok(record) =
                    recover_history_row(&store, &aliases, &mut data, &mut versions, row, redo)
                else {
                    break;
                };
                bytes += record.to_string().len();
                if bytes > 8 * 1024 * 1024 {
                    break;
                }
                recovered.push(record);
            }
            recovered.reverse();
            j[key] = Value::Array(recovered);
        }
    }
    j["historyImported"] = json!(true);
    write_json(&journal(profile, e)?, j)?;
    Ok(true)
}
