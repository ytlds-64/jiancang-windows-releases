use super::*;
use unicode_normalization::UnicodeNormalization;
fn clean(t: &str, n: usize) -> String {
    t.trim()
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .nfc()
        .take(n)
        .collect::<String>()
        .trim()
        .to_owned()
}
fn name(t: &str) -> R<String> {
    let result = clean(t, 180);
    if result.is_empty() {
        return Err("请填写名称。".into());
    }
    Ok(result)
}
fn key(t: &str) -> String {
    t.trim().nfc().collect::<String>().to_lowercase()
}
fn tags(data: &[Value]) -> R<Value> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for v in data {
        let t = clean(v.as_str().ok_or(INVALID)?, 128);
        if !t.is_empty() && seen.insert(key(&t)) {
            out.push(t);
        }
    }
    if out.len() > 256 {
        return Err("整理后会超过每项素材 256 个标签。".into());
    }
    Ok(json!(out))
}
fn website(v: &Value) -> R<Value> {
    if v.is_null() || v == "" {
        return Ok(Value::Null);
    }
    let t = s(v);
    if t.len() > 16384 || t.contains(['\r', '\n', '\0']) {
        return Err(INVALID.into());
    }
    let u = url::Url::parse(t).map_err(|_| "请输入有效的网页网址。")?;
    if !matches!(u.scheme(), "http" | "https") || !u.username().is_empty() || u.password().is_some()
    {
        return Err("请输入 HTTP 或 HTTPS 网页网址。".into());
    }
    Ok(json!(u.as_str()))
}
fn ext_ok(ext: &str) -> bool {
    ext.len() <= 16
        && ext
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}
fn filename(a: &Value) -> R<String> {
    let (id, ext) = (s(&a["id"]), a["extension"].as_str().ok_or(INVALID)?);
    if !hash(id) || !ext_ok(ext) {
        return Err(INVALID.into());
    }
    let mut out = id.to_owned();
    if let Some(v) = a.get("fileVersion") {
        if !uuid(s(v)) {
            return Err(INVALID.into());
        }
        out.push('-');
        out.push_str(s(v))
    }
    if !ext.is_empty() {
        out.push('.');
        out.push_str(ext)
    }
    Ok(out)
}
fn validate(m: &Value) -> R<()> {
    if m["version"] != 1
        || !uuid(s(&m["libraryId"]))
        || s(&m["name"]).is_empty()
        || !m["revision"].is_u64()
        || !m["undo"].is_array()
        || ids(&m["undo"]).len() + ids(&m["redo"]["entries"]).len() > 20
    {
        return Err(INVALID.into());
    }
    for (k, a) in m["assets"].as_object().ok_or(INVALID)? {
        if a["id"] != k.as_str()
            || !a["name"].is_string()
            || !a["byteCount"].is_u64()
            || !a["trashed"].is_boolean()
            || !a["tags"].is_array()
            || !a["collectionIds"].is_array()
            || !a["importedAt"].is_string()
            || !a["createdAt"].is_string()
            || !a["note"].is_string()
            || !a["favorite"].is_boolean()
            || a["rating"].as_u64().unwrap_or(6) > 5
            || !ids(&a["collectionIds"]).iter().all(|c| uuid(s(c)))
            || !ids(&a["tags"]).iter().all(Value::is_string)
        {
            return Err(INVALID.into());
        }
        filename(a)?;
    }
    for (k, c) in m["collections"].as_object().ok_or(INVALID)? {
        if c["id"] != k.as_str()
            || !uuid(k)
            || s(&c["name"]).is_empty()
            || !(c["parentId"].is_null() || uuid(s(&c["parentId"])))
        {
            return Err(INVALID.into());
        }
    }
    if ["collections", "assets"]
        .iter()
        .any(|key| m[*key].as_object().is_some_and(|o| o.len() > if *key == "assets" { 500_000 } else { 100_000 }))
    {
        return Err(LIMIT.into());
    }
    Ok(())
}
pub(super) fn create(parent: &Path, label: &str) -> R<PathBuf> {
    if label.trim().chars().count() > 80 {
        return Err("请输入 1 到 80 个字符的素材库名称。".into());
    }
    let title = name(label)?;
    let stem = title
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_")
        .chars()
        .take(56)
        .collect::<String>();
    if !childname(&stem) {
        return Err(INVALID.into());
    }
    let root = parent.join(stem);
    fs::create_dir(&root).map_err(err)?;
    let result=folder(&root,"originals").and_then(|_|save(&root,MANIFEST,&json!({"version":1,"libraryId":id(),"name":title,"revision":0,"assets":{},"collections":{},"undo":[]}),false));
    if let Err(e) = result {
        let _ = fs::remove_dir(root.join("originals"));
        let _ = fs::remove_dir(&root);
        return Err(e);
    }
    Ok(root)
}
fn read(root: &Path) -> R<Value> {
    let m = load_json(root, &root.join(MANIFEST), LOCAL_BYTES)?;
    validate(&m)?;
    Ok(m)
}
pub(super) fn load(root: &Path) -> R<Snapshot> {
    let mut m = read(root)?;
    let mut snap = Snapshot::default();
    let mut missing = 0;
    let mut assets = vec![];
    for (k, a) in m["assets"].as_object_mut().ok_or(INVALID)? {
        let p = root.join("originals").join(filename(a)?);
        if inside(root, &p, false).is_ok()
            && p.metadata().ok().map(|f| f.len()) == a["byteCount"].as_u64()
        {
            snap.originals.insert(k.clone(), p);
        } else if a["trashed"] != true && a["kind"] != "link" {
            missing += 1
        }
        assets.push(a.take());
    }
    let collections: Vec<_> = m["collections"]
        .as_object()
        .ok_or(INVALID)?
        .values()
        .collect();
    let mut warnings = vec![];
    if !ids(&m["pendingPurge"]).is_empty() {
        warnings.push("已删除的原件暂时无法释放磁盘空间，可在回收站重试。".into())
    }
    if missing > 0 {
        warnings.push(format!("有 {missing} 份本地原件暂不可用。"))
    }
    let redo = ids(&m["redo"]["entries"])
        .last()
        .filter(|_| m["redo"]["revision"] == m["revision"]);
    let removes = redo.is_some_and(|r| {
        ids(&r["after"]["assets"])
            .iter()
            .any(|item| item[1]["trashed"] == true)
            || ids(&r["after"]["collections"])
                .iter()
                .any(|item| item[1].is_null())
    });
    snap.library = json!({"kind":"local","format":1,"directoryName":m["name"],"libraryId":m["libraryId"],"revision":m["revision"].to_string(),"canUndo":!ids(&m["undo"]).is_empty(),"canRedo":redo.is_some(),"redoRemoves":removes,"pendingPurge":ids(&m["pendingPurge"]).len(),"collections":collections,"warnings":warnings,"partial":missing>0,"logIncomplete":false});
    snap.library["assets"] = Value::Array(assets);
    Ok(snap)
}
fn locked(root: &Path, entry: &Value) -> R<(fs::File, Value, String)> {
    let path = root.join(".jiancang-native-write.lock");
    if path.try_exists().map_err(err)? {
        inside(root, &path, false)?
    }
    let lock = fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(path)
        .map_err(err)?;
    for attempt in 0..=8 {
        match lock.try_lock() {
            Ok(()) => break,
            Err(std::fs::TryLockError::WouldBlock) if attempt < 8 => {
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
            Err(_) => return Err("其他窗口正在写入素材库，请重试。".into()),
        }
    }
    let stamp = media_stamp(&root.join(MANIFEST)).ok_or(STALE)?;
    let m = read(root)?;
    if m["libraryId"] != entry["libraryId"] {
        return Err(STALE.into());
    }
    Ok((lock, m, stamp))
}
fn commit(root: &Path, m: &mut Value, stamp: &str) -> R<()> {
    let rev = m["revision"]
        .as_u64()
        .ok_or(INVALID)?
        .checked_add(1)
        .ok_or(LIMIT)?;
    if m["redo"]["revision"] == m["revision"] {
        m["redo"]["revision"] = json!(rev)
    }
    m["revision"] = json!(rev);
    validate(m)?;
    if media_stamp(&root.join(MANIFEST)).as_deref() != Some(stamp) {
        return Err(STALE.into());
    }
    save(root, MANIFEST, m, true)
}
fn change(group: &Value) -> Value {
    json!({"group":group,"assets":[],"collections":[],"imported":[]})
}
fn push(m: &mut Value, change: Value) -> R<()> {
    m.as_object_mut().ok_or(INVALID)?.remove("redo");
    let list = m["undo"].as_array_mut().ok_or(INVALID)?;
    if let Some(last) = list
        .last_mut()
        .filter(|v| !change["group"].is_null() && v["group"] == change["group"])
    {
        for key in ["assets", "collections", "imported"] {
            let vec = last[key].as_array_mut().ok_or(INVALID)?;
            let existing: HashSet<_> = vec.iter().map(|v| s(&v[0]).to_owned()).collect();
            vec.extend(
                ids(&change[key])
                    .iter()
                    .filter(|item| key == "imported" || !existing.contains(s(&item[0])))
                    .cloned(),
            );
        }
    } else {
        list.push(change);
        if list.len() > 20 {
            list.remove(0);
        }
    }
    Ok(())
}
fn apply_history(m: &mut Value, record: &Value) -> R<()> {
    let mut removed = HashSet::new();
    for field in ["collections", "assets"] {
        for row in ids(&record[field]) {
            let k = row[0].as_str().ok_or(INVALID)?;
            if field == "collections" && row[1].is_null() {
                removed.insert(k);
                m[field].as_object_mut().ok_or(INVALID)?.remove(k);
            } else if row[1].is_object() {
                m[field][k] = row[1].clone();
            } else {
                return Err(INVALID.into());
            }
        }
    }
    for k in ids(&record["imported"]) {
        let a = &mut m["assets"][s(k)];
        if !a.is_object() {
            return Err(STALE.into());
        }
        a["trashed"] = json!(true);
        a["trashedAt"] = json!(now())
    }
    if !removed.is_empty() {
        for a in m["assets"].as_object_mut().ok_or(INVALID)?.values_mut() {
            a["collectionIds"]
                .as_array_mut()
                .ok_or(INVALID)?
                .retain(|k| !removed.contains(s(k)));
        }
    }
    Ok(())
}
fn history(root: &Path, m: &mut Value, redo: bool) -> R<Value> {
    let mut stack = if m["redo"]["revision"] == m["revision"] {
        ids(&m["redo"]["entries"]).to_vec()
    } else {
        vec![]
    };
    if redo {
        let Some(row) = stack.pop() else {
            return Ok(json!({"redone":false}));
        };
        for item in ids(&row["after"]["assets"]) {
            let a = &item[1];
            let previous = &m["assets"][s(&item[0])];
            if a["fileVersion"] != previous["fileVersion"]
                || previous["trashed"] == true && a["trashed"] == false
            {
                inside(root, &root.join("originals").join(filename(a)?), false)?;
            }
        }
        apply_history(m, &row["after"])?;
        m["undo"]
            .as_array_mut()
            .ok_or(INVALID)?
            .push(row["before"].clone());
    } else {
        let Some(last) = m["undo"].as_array_mut().ok_or(INVALID)?.pop() else {
            return Ok(json!({"undone":false}));
        };
        let mut after = change(&last["group"]);
        for row in ids(&last["collections"]) {
            after["collections"]
                .as_array_mut()
                .unwrap()
                .push(json!([row[0], m["collections"][s(&row[0])]]))
        }
        let removed: HashSet<_> = ids(&last["collections"])
            .iter()
            .filter(|row| row[1].is_null())
            .map(|row| s(&row[0]))
            .collect();
        let affected: HashSet<_> = ids(&last["assets"])
            .iter()
            .map(|row| s(&row[0]))
            .chain(ids(&last["imported"]).iter().map(s))
            .collect();
        for (k, a) in m["assets"].as_object().ok_or(INVALID)? {
            if affected.contains(k.as_str())
                || ids(&a["collectionIds"])
                    .iter()
                    .any(|c| removed.contains(s(c)))
            {
                after["assets"].as_array_mut().unwrap().push(json!([k, a]));
            }
        }
        apply_history(m, &last)?;
        stack.push(json!({"before":last,"after":after}));
    }
    if stack.is_empty() {
        m.as_object_mut().unwrap().remove("redo");
    } else {
        m["redo"] = json!({"revision":m["revision"],"entries":stack});
    }
    Ok(if redo {
        json!({"redone":true})
    } else {
        json!({"undone":true})
    })
}
pub(super) fn incoming(
    path: &Path,
    meta: &Value,
    collection: Option<&str>,
    id: &str,
    n: u64,
) -> R<Value> {
    let filename = meta["filename"].as_str().map(Path::new).unwrap_or(path);
    let mut ext = filename
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !ext_ok(&ext) {
        ext.clear()
    }
    let title = meta["name"]
        .as_str()
        .filter(|t| !t.trim().is_empty())
        .or_else(|| filename.file_stem().and_then(|s| s.to_str()))
        .unwrap_or("素材");
    let kind = meta["kind"]
        .as_str()
        .filter(|t| {
            matches!(
                *t,
                "image" | "video" | "pdf" | "document" | "audio" | "link"
            )
        })
        .unwrap_or(media_kind(&ext));
    let stamp = now();
    let mut a = json!({"id":id,"name":name(title)?,"extension":ext,"kind":kind,"createdAt":meta["createdAt"].as_str().filter(|v|chrono::DateTime::parse_from_rfc3339(v).is_ok()).unwrap_or(&stamp),"importedAt":stamp,
 "tags":tags(ids(&meta["tags"]))?,"collectionIds":collection.into_iter().collect::<Vec<_>>(),"favorite":meta["favorite"]==true,"rating":meta["rating"].as_u64().unwrap_or(0).min(5),"note":s(&meta["note"]).chars().filter(|v|*v!='\0').take(12288).collect::<String>(),"sourceURL":website(&meta["sourceURL"])?,"trashed":false,"duration":meta["duration"].as_f64().filter(|v|*v>=0.0),"byteCount":n,"width":meta["width"].as_u64().unwrap_or(0).min(100000000),"height":meta["height"].as_u64().unwrap_or(0).min(100000000)});
    if meta["postPosition"].is_object() {
        a["postPosition"] = meta["postPosition"].clone()
    }
    Ok(a)
}
// Local asset IDs identify import jobs, not bytes. Keep the digest already
// calculated while staging together with the published file's revision. A
// missing revision leaves this item independent, even on legacy volumes.
fn remember_content(asset: &mut Value, path: &Path, digest: String) {
    if let Some(stamp) = media_stamp(path) {
        asset["contentDigest"] = json!({"stamp":stamp, "sha256":digest});
    } else if let Some(fields) = asset.as_object_mut() {
        fields.remove("contentDigest");
    }
}
pub(super) fn import(
    root: &Path,
    e: &Value,
    collection: Option<&str>,
    path: &Path,
    meta: &Value,
) -> R<(String, bool)> {
    let (_lock, mut m, stamp) = locked(root, e)?;
    let job = meta["jobId"]
        .as_str()
        .filter(|x| !x.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(id);
    let k = sha256(format!("{}\0{}", s(&e["libraryId"]), job).as_bytes());
    if m["assets"].get(&k).is_some() {
        return Ok((k, false));
    }
    if collection.is_some_and(|c| m["collections"].get(c).is_none()) {
        return Err(STALE.into());
    }
    let base = root.join("originals");
    inside(root, &base, true)?;
    let asset = incoming(
        path,
        meta,
        collection,
        &k,
        path.metadata().map_err(err)?.len(),
    )?;
    let dest = base.join(filename(&asset)?);
    let mut digest = String::new();
    let st = stage(&base, |f| {
        let (copied, n) = digest_file(path, Some(f))?;
        digest = copied;
        if asset["byteCount"] != n {
            return Err(STALE.into());
        }
        Ok(())
    })?;
    m["assets"][&k] = asset;
    let mut changes = change(&meta["undoGroup"]);
    changes["imported"] = json!([k]);
    push(&mut m, changes)?;
    if dest.exists() {
        inside(&base, &dest, false)?;
        let same = digest_file(&dest, None)? == digest_file(&st, None)?;
        let _ = fs::remove_file(st);
        if !same {
            return Err(STALE.into());
        }
    } else {
        publish(&st, &dest)?
    }
    remember_content(&mut m["assets"][&k], &dest, digest);
    commit(root, &mut m, &stamp)?;
    Ok((k, true))
}
fn membership(m: &Value, list: &[Value]) -> R<Value> {
    let mut seen = HashSet::new();
    let mut result = vec![];
    for c in list {
        let k = c.as_str().ok_or(INVALID)?;
        if !m["collections"][k].is_object() {
            return Err(STALE.into());
        }
        if seen.insert(k) {
            result.push(k)
        }
    }
    Ok(json!(result))
}
fn edit(m: &mut Value, cmd: &Value) -> R<Value> {
    let keys = ids(&cmd["ids"]);
    if keys.is_empty() || keys.len() > 100000 {
        return Err("请先选择素材。".into());
    }
    let action = s(&cmd["action"]);
    let mut count = 0;
    for (i, v) in keys.iter().enumerate() {
        let k = s(v);
        let prev = &m["assets"][k];
        if !prev.is_object() {
            return Err(STALE.into());
        }
        let mut a = prev.clone();
        if action == "edit" {
            for field in [
                "tags",
                "collectionIds",
                "addTags",
                "addCollectionIds",
                "removeTags",
                "removeCollectionIds",
            ] {
                if cmd.get(field).is_some() && !cmd[field].is_array() {
                    return Err(INVALID.into());
                }
            }
            for field in ["favorite", "note", "rating", "sourceURL", "name"] {
                if let Some(value) = cmd.get(field) {
                    a[field] = match field {
                        "favorite" if value.is_boolean() => value.clone(),
                        "rating" if value.as_u64().is_some_and(|n| n <= 5) => value.clone(),
                        "note" if value.is_string() => json!(s(value)
                            .chars()
                            .filter(|v| *v != '\0')
                            .take(12288)
                            .collect::<String>()),
                        "sourceURL" => website(value)?,
                        "name" => {
                            if keys.len() > 1 && cmd["numberStack"] != true {
                                return Err(INVALID.into());
                            }
                            let mut title = name(s(value))?;
                            if keys.len() > 1 {
                                title = format!("{}-{:02}", title, i + 1)
                            }
                            json!(title)
                        }
                        _ => return Err(INVALID.into()),
                    }
                }
            }
            for (field, add, remove) in [
                ("tags", "addTags", "removeTags"),
                ("collectionIds", "addCollectionIds", "removeCollectionIds"),
            ] {
                if cmd.get(field).is_none() && cmd.get(add).is_none() && cmd.get(remove).is_none() {
                    continue;
                }
                let remove: HashSet<_> = ids(&cmd[remove]).iter().map(|v| key(s(v))).collect();
                let values: Vec<Value> = ids(cmd.get(field).unwrap_or(&a[field]))
                    .iter()
                    .filter(|v| !remove.contains(&key(s(v))))
                    .chain(ids(&cmd[add]))
                    .cloned()
                    .collect();
                a[field] = if field == "tags" {
                    tags(&values)?
                } else {
                    membership(m, &values)?
                };
            }
        } else if action == "trash" {
            if a["trashed"] != true {
                a["trashedAt"] = json!(now())
            }
            a["trashed"] = json!(true)
        } else if action == "restore" {
            a["trashed"] = json!(false);
            a.as_object_mut().unwrap().remove("trashedAt");
        } else {
            return Err(INVALID.into());
        }
        if &a != prev {
            count += 1;
            m["assets"][k] = a;
        }
    }
    Ok(json!({"count":count}))
}
fn collection(m: &mut Value, cmd: &Value) -> R<Value> {
    let action = s(&cmd["action"]);
    let k = if action == "createCollection" {
        id()
    } else {
        s(&cmd["id"]).to_owned()
    };
    let prev = &m["collections"][&k];
    if action != "createCollection"
        && (!prev.is_object()
            || cmd
                .get("expectedParentId")
                .is_some_and(|p| p != &prev["parentId"]))
    {
        return Err(STALE.into());
    }
    if action == "deleteCollection" {
        let mut remove = HashSet::from([k.clone()]);
        let mut children: HashMap<String, Vec<String>> = HashMap::new();
        for (key, c) in m["collections"].as_object().ok_or(INVALID)? {
            children
                .entry(s(&c["parentId"]).into())
                .or_default()
                .push(key.clone())
        }
        let mut queue = vec![k.clone()];
        while let Some(p) = queue.pop() {
            for child in children.remove(&p).unwrap_or_default() {
                if remove.insert(child.clone()) {
                    queue.push(child)
                }
            }
        }
        m["collections"]
            .as_object_mut()
            .unwrap()
            .retain(|key, _| !remove.contains(key));
        for a in m["assets"].as_object_mut().ok_or(INVALID)?.values_mut() {
            a["collectionIds"]
                .as_array_mut()
                .ok_or(INVALID)?
                .retain(|v| !remove.contains(s(v)));
        }
        return Ok(json!({"id":k,"count":remove.len()}));
    }
    let parent = cmd.get("parentId").unwrap_or(&prev["parentId"]);
    let mut p = parent;
    let mut seen = HashSet::from([k.as_str()]);
    while !p.is_null() {
        let id = p.as_str().ok_or(INVALID)?;
        if !seen.insert(id) || m["collections"].get(id).is_none() {
            return Err("不能移动到当前集合或其子集合。".into());
        }
        p = &m["collections"][id]["parentId"];
    }
    let title = name(s(cmd.get("name").unwrap_or(&prev["name"])))?;
    if m["collections"]
        .as_object()
        .ok_or(INVALID)?
        .values()
        .any(|c| c["id"] != k && &c["parentId"] == parent && key(s(&c["name"])) == key(&title))
    {
        return Err("这个位置已有同名集合。".into());
    }
    let color = cmd
        .get("color")
        .unwrap_or(&prev["color"])
        .as_str()
        .filter(|v| v.len() == 6 && v.as_bytes().iter().all(u8::is_ascii_hexdigit))
        .unwrap_or("46786B");
    let mut next = if prev.is_object() {
        prev.clone()
    } else {
        json!({"id":k})
    };
    next["parentId"] = parent.clone();
    next["name"] = json!(title);
    next["color"] = json!(color);
    m["collections"][&k] = next;
    Ok(json!({"id":k}))
}
fn same(a: &Value, b: &Value) -> bool {
    let sorted = |v: &Value| {
        let mut x = ids(v).to_vec();
        x.sort_by(|l, r| s(l).cmp(s(r)));
        x
    };
    if a.is_array() && b.is_array() {
        sorted(a) == sorted(b)
    } else {
        a == b
    }
}
fn apply_suggestions(m: &mut Value, cmd: &Value) -> R<Value> {
    let single = cmd["action"] == "applySuggestion";
    let single_list = vec![cmd.clone()];
    let items = if single {
        &single_list[..]
    } else {
        ids(&cmd["entries"])
    };
    if items.is_empty() || items.len() > 500 {
        return Err(LIMIT.into());
    }
    let mut created = HashMap::new();
    let mut seen = HashSet::new();
    let mut count = 0;
    for item in items {
        let k = s(&item["id"]);
        let original = &m["assets"][k];
        let expected = &item["expected"];
        if !original.is_object()
            || original["trashed"] == true
            || !seen.insert(k)
            || !single && !expected.is_object()
        {
            return Err(STALE.into());
        }
        if !expected.is_null()
            && ["name", "tags", "note", "collectionIds", "fileVersion"]
                .iter()
                .any(|&f| expected.get(f).is_some_and(|v| !same(v, &original[f])))
        {
            return Err(STALE.into());
        }
        let mut edit_cmd = json!({"action":"edit","ids":[k]});
        if single {
            for (src, dst) in [("title", "name"), ("tags", "addTags"), ("note", "note")] {
                if let Some(v) = item.get(src) {
                    edit_cmd[dst] = v.clone()
                }
            }
        } else {
            if let Some(v) = item.get("addTags") {
                edit_cmd["addTags"] = v.clone()
            }
            let c = &item["collection"];
            if c["create"] == true {
                let t = name(s(&c["name"]))?;
                if !ids(&original["collectionIds"]).is_empty() || t.contains(['/', '\\']) {
                    return Err(STALE.into());
                }
                if !created.contains_key(&key(&t)) {
                    let result = collection(m, &json!({"action":"createCollection","name":t}))?;
                    created.insert(key(&t), result["id"].clone());
                }
                edit_cmd["addCollectionIds"] = json!([created[&key(&t)]]);
            } else if !c.is_null() {
                let actual = &m["collections"][s(&c["id"])];
                if !actual.is_object()
                    || actual["name"] != c["name"]
                    || c.get("parentId").is_some_and(|v| v != &actual["parentId"])
                {
                    return Err(STALE.into());
                }
                edit_cmd["addCollectionIds"] = json!([c["id"]]);
            }
        }
        count += edit(m, &edit_cmd)?["count"].as_u64().unwrap_or(0);
    }
    Ok(json!({"count":count,"name":m["assets"][s(&cmd["id"])]["name"]}))
}
fn tag_change(m: &mut Value, cmd: &Value) -> R<Value> {
    let multi = matches!(s(&cmd["action"]), "mergeTags" | "planTagMerges");
    let mut replacements = HashMap::<String, Value>::new();
    let mut missing = HashSet::new();
    let mut mode = "rename";
    if multi {
        let groups = ids(&cmd["groups"]);
        if groups.is_empty() || groups.len() > 500 {
            return Err(LIMIT.into());
        }
        for group in groups {
            let aliases = ids(&group["tags"]);
            if aliases.len() < 2 || !aliases.contains(&group["target"]) {
                return Err(INVALID.into());
            }
            for t in aliases {
                let k = key(s(t));
                if k.is_empty()
                    || replacements
                        .insert(k.clone(), group["target"].clone())
                        .is_some()
                {
                    return Err(INVALID.into());
                }
                missing.insert(k);
            }
        }
    } else {
        let from = key(s(&cmd["from"]));
        let to = cmd.get("to").ok_or(INVALID)?;
        if from.is_empty() || !to.is_null() && s(to).trim().is_empty() {
            return Err(INVALID.into());
        }
        if to.is_null() {
            mode = "delete"
        } else if from != key(s(to))
            && m["assets"]
                .as_object()
                .ok_or(INVALID)?
                .values()
                .any(|a| ids(&a["tags"]).iter().any(|v| key(s(v)) == key(s(to))))
        {
            mode = "merge"
        }
        replacements.insert(from, to.clone());
    }
    let (mut count, mut matched, mut trashed) = (0, 0, 0);
    let mut examples = vec![];
    for a in m["assets"].as_object_mut().ok_or(INVALID)?.values_mut() {
        if multi && a["trashed"] == true {
            continue;
        }
        let mut found = false;
        let mut result = vec![];
        for t in ids(&a["tags"]) {
            let k = key(s(t));
            let target = if let Some(v) = replacements.get(&k) {
                found = true;
                missing.remove(&k);
                v
            } else {
                t
            };
            if !target.is_null() {
                result.push(target.clone())
            }
        }
        if !found {
            continue;
        }
        matched += 1;
        let next = tags(&result)?;
        if next != a["tags"] {
            count += 1;
            if a["trashed"] == true {
                trashed += 1
            }
            if examples.len() < 3 {
                examples.push(a["name"].clone())
            }
            a["tags"] = next;
        }
    }
    if !missing.is_empty() {
        return Err(STALE.into());
    }
    Ok(
        json!({"count":count,"matched":matched,"examples":examples,"merged":replacements.len().saturating_sub(ids(&cmd["groups"]).len()),"trashedCount":trashed,"mode":mode,"from":cmd["from"],"to":cmd["to"]}),
    )
}
fn rename(m: &mut Value, cmd: &Value) -> R<Value> {
    let items = ids(&cmd["entries"]);
    let keys: HashSet<_> = items.iter().map(|v| s(&v["id"])).collect();
    if items.is_empty() || items.len() != keys.len() {
        return Err(INVALID.into());
    }
    let mut used = HashSet::new();
    let scopes = |a: &Value, title: &str| {
        let mut folders = ids(&a["collectionIds"]).to_vec();
        if folders.is_empty() {
            folders.push(Value::Null)
        }
        folders
            .into_iter()
            .map(|c| format!("{}\0{}\0{}", s(&c), s(&a["extension"]), key(title)))
            .collect::<Vec<_>>()
    };
    for (k, a) in m["assets"].as_object().ok_or(INVALID)? {
        if a["trashed"] != true && !keys.contains(k.as_str()) {
            used.extend(scopes(a, s(&a["name"])))
        }
    }
    let mut planned = vec![];
    for (i, v) in items.iter().enumerate() {
        let k = s(&v["id"]);
        let a = &mut m["assets"][k];
        if !a.is_object() {
            return Err(STALE.into());
        }
        let mut base = name(s(&v["name"]))?;
        let suffix = format!(".{}", s(&a["extension"]));
        if suffix.len() > 1
            && base.len() > suffix.len()
            && base.to_ascii_lowercase().ends_with(&suffix)
        {
            base.truncate(base.len() - suffix.len())
        }
        if items.len() > 1 && cmd["numberStack"] == true {
            base = format!("{}-{:02}", base, i + 1)
        }
        let mut t = base.clone();
        let mut j = 2;
        while scopes(a, &t).iter().any(|x| used.contains(x)) {
            t = format!("{base}（{j}）");
            j += 1
        }
        used.extend(scopes(a, &t));
        planned.push(json!({"id":k,"oldName":a["name"],"name":t}));
        a["name"] = json!(t);
    }
    Ok(json!({"entries":planned}))
}
pub(super) fn apply(m: &mut Value, cmd: &Value) -> R<Value> {
    match s(&cmd["action"]) {
        "edit" | "trash" | "restore" => edit(m, cmd),
        "createCollection" | "editCollection" | "deleteCollection" => collection(m, cmd),
        "applyCuration" | "applySuggestion" => apply_suggestions(m, cmd),
        "rename" | "planRename" => rename(m, cmd),
        "changeTag" | "planTagChange" | "mergeTags" | "planTagMerges" => tag_change(m, cmd),
        _ => Err("此素材库不支持该操作。".into()),
    }
}
fn merge(m: &mut Value, snap: &Snapshot, cmd: &Value) -> R<Value> {
    if cmd["expectedRevision"] != m["revision"].to_string() {
        return Err(STALE.into());
    }
    let keeper = s(&cmd["keeperId"]);
    let mut seen = HashSet::new();
    let mut digest = None;
    let mut tags = vec![];
    let mut folders = vec![];
    for v in std::iter::once(&cmd["keeperId"]).chain(ids(&cmd["ids"])) {
        let k = s(v);
        if !seen.insert(k) || m["assets"][k]["trashed"] != false {
            return Err(STALE.into());
        }
        let p = snap.originals.get(k).ok_or(STALE)?;
        if cmd["expectedMedia"][k].as_str() != media_stamp(p).as_deref() {
            return Err(STALE.into());
        }
        let hash = digest_file(p, None)?.0;
        if digest.as_ref().is_some_and(|prev| prev != &hash) {
            return Err(STALE.into());
        }
        digest = Some(hash);
        if k != keeper {
            tags.extend(ids(&m["assets"][k]["tags"]).to_vec());
            folders.extend(ids(&m["assets"][k]["collectionIds"]).to_vec())
        }
    }
    edit(
        m,
        &json!({"action":"edit","ids":[keeper],"addTags":tags,"addCollectionIds":folders}),
    )?;
    let mut out = edit(m, &json!({"action":"trash","ids":cmd["ids"]}))?;
    out["keeperId"] = json!(keeper);
    Ok(out)
}
pub(super) fn diff(m: &Value, old: &Value, group: &Value) -> Value {
    let mut record = change(group);
    for field in ["assets", "collections"] {
        for (k, a) in old[field].as_object().into_iter().flatten() {
            if &m[field][k] != a {
                record[field].as_array_mut().unwrap().push(json!([k, a]))
            }
        }
        for k in m[field].as_object().into_iter().flatten().map(|(k, _)| k) {
            if old[field].get(k).is_none() {
                if field == "assets" {
                    record["imported"].as_array_mut().unwrap().push(json!(k))
                } else {
                    record[field].as_array_mut().unwrap().push(json!([k, null]))
                }
            }
        }
    }
    record
}
pub(super) fn journal(m: &Value) -> Vec<Value> {
    let mut projected = HashMap::new();
    let mut batches = vec![];
    for record in ids(&m["undo"]).iter().rev() {
        let mut rows = vec![];
        let meta = &record["journal"];
        for pair in ids(&record["assets"]) {
            let k = s(&pair[0]);
            let a = &pair[1];
            let b = projected.insert(k, a).unwrap_or(&m["assets"][k]);
            if meta.is_null() || b.is_null() {
                continue;
            }
            let mut fields = vec![];
            for f in [
                "name",
                "tags",
                "note",
                "collectionIds",
                "favorite",
                "rating",
                "sourceURL",
            ] {
                if a[f] != b[f] {
                    fields.push(json!({"key":f,"before":a[f],"after":b[f]}))
                }
            }
            if !fields.is_empty() {
                rows.push(
                    json!({"id":k,"name":a["name"],"folders":a["collectionIds"],"fields":fields}),
                )
            }
        }
        if !rows.is_empty() {
            batches.push(json!({"id":meta["id"],"time":meta["time"],"action":meta["action"],"atomic":!ids(&record["collections"]).is_empty()||meta["action"]=="mergeTags","rows":rows}))
        }
    }
    batches
}
fn undo_org(root: &Path, m: &mut Value, cmd: &Value) -> R<Value> {
    let batch = journal(m)
        .into_iter()
        .find(|v| v["id"] == cmd["batch"])
        .ok_or(STALE)?;
    let index = ids(&m["undo"])
        .iter()
        .position(|r| r["journal"]["id"] == cmd["batch"])
        .ok_or(STALE)?;
    let mut count = 0;
    let mut skipped = 0;
    if index + 1 == ids(&m["undo"]).len() {
        history(root, m, false)?;
        count = ids(&batch["rows"]).len();
    } else {
        if !ids(&m["undo"][index]["collections"]).is_empty() {
            return Err(STALE.into());
        }
        for row in ids(&batch["rows"]) {
            let k = s(&row["id"]);
            let mut changed = false;
            let mut conflict = false;
            for field in ids(&row["fields"]) {
                let f = s(&field["key"]);
                if m["assets"][k]["trashed"] != false
                    || m["assets"][k][f] != field["after"]
                    || ids(&m["undo"])[index + 1..].iter().any(|v| {
                        ids(&v["assets"])
                            .iter()
                            .any(|p| p[0] == k && p[1][f] != field["after"])
                    })
                    || f == "collectionIds"
                        && ids(&field["before"])
                            .iter()
                            .any(|v| m["collections"].get(s(v)).is_none())
                {
                    conflict = true;
                    continue;
                }
                m["assets"][k][f] = field["before"].clone();
                changed = true;
                for later in &mut m["undo"].as_array_mut().ok_or(INVALID)?[index + 1..] {
                    for p in later["assets"].as_array_mut().ok_or(INVALID)? {
                        if p[0] == k {
                            p[1][f] = field["before"].clone()
                        }
                    }
                }
            }
            if changed {
                count += 1
            }
            if conflict {
                skipped += 1
            }
        }
        if count == 0 || skipped > 0 && batch["atomic"] == true {
            return Err(STALE.into());
        }
        m.as_object_mut().unwrap().remove("redo");
        m["undo"].as_array_mut().unwrap().remove(index);
    }
    Ok(json!({"count":count,"skipped":skipped}))
}
fn history_records(m: &Value) -> impl Iterator<Item = &Value> {
    ids(&m["undo"]).iter().chain(
        ids(&m["redo"]["entries"])
            .iter()
            .flat_map(|v| [&v["before"], &v["after"]]),
    )
}
fn pending_filename(file: &str) -> bool {
    let base = if let Some((base, ext)) = file.split_once('.') {
        if ext.is_empty() || !ext_ok(ext) {
            return false;
        }
        base
    } else {
        file
    };
    if let Some((k, v)) = base.split_once('-') {
        hash(k) && uuid(v)
    } else {
        hash(base)
    }
}
fn release_pending(root: &Path, m: &mut Value) -> R<usize> {
    let records = ids(&m["pendingPurge"]);
    if records.is_empty() {
        return Ok(0);
    }
    let mut retained = HashSet::new();
    for asset in m["assets"]
        .as_object()
        .ok_or(INVALID)?
        .values()
        .chain(history_records(m).flat_map(|v| ids(&v["assets"]).iter().map(|pair| &pair[1])))
    {
        retained.insert(filename(asset)?);
    }
    let mut waiting = vec![];
    let stamp = media_stamp(&root.join(MANIFEST)).ok_or(STALE)?;
    for row in records {
        let f = s(&row[0]);
        if !pending_filename(f) {
            return Err(INVALID.into());
        }
        if retained.contains(f) {
            continue;
        }
        let p = root.join("originals").join(f);
        if let Ok(false) = p.try_exists() {
            continue;
        }
        if inside(root, &p, false).is_err()
            || purge_stamp(&p).as_deref() != row[1].as_str()
            || media_stamp(&root.join(MANIFEST)).as_ref() != Some(&stamp)
            || fs::remove_file(&p).is_err()
        {
            waiting.push(row.clone())
        }
    }
    let n = waiting.len();
    if n != records.len() {
        if n == 0 {
            m.as_object_mut().ok_or(INVALID)?.remove("pendingPurge");
        } else {
            m["pendingPurge"] = Value::Array(waiting)
        }
        if media_stamp(&root.join(MANIFEST)).as_ref() != Some(&stamp) {
            return Err(STALE.into());
        }
        save(root, MANIFEST, m, true)?;
    }
    Ok(n)
}
fn purge(root: &Path, m: &mut Value, snap: &Snapshot, cmd: &Value, stamp: &str) -> R<Value> {
    if cmd["catalogRevision"] != snap.rev || cmd["revision"] != m["revision"].to_string() {
        return Err(STALE.into());
    }
    let mut selected = ids(&cmd["ids"]).to_vec();
    if cmd["all"] == true {
        selected = m["assets"]
            .as_object()
            .unwrap()
            .values()
            .filter(|a| a["trashed"] == true)
            .map(|a| a["id"].clone())
            .collect()
    }
    let keys: HashSet<_> = selected.iter().map(s).collect();
    if selected.is_empty() || keys.len() != selected.len() {
        return Err(STALE.into());
    }
    let mut pending = ids(&m["pendingPurge"]).to_vec();
    let mut seen = HashSet::new();
    for k in &keys {
        let a = &m["assets"][*k];
        if a["trashed"] != true {
            return Err(STALE.into());
        }
        let p = root.join("originals").join(filename(a)?);
        let marker = purge_stamp(&p);
        if snap.library["assets"][*snap.indexes.get(*k).ok_or(STALE)?]["mediaRevision"].as_str()
            != marker.as_deref()
        {
            return Err(STALE.into());
        }
    }
    for asset in keys
        .iter()
        .map(|k| &m["assets"][*k])
        .chain(history_records(m).flat_map(|v| {
            ids(&v["assets"])
                .iter()
                .filter(|pair| keys.contains(s(&pair[0])))
                .map(|pair| &pair[1])
        }))
    {
        let f = filename(asset)?;
        if !seen.insert(f.clone()) {
            continue;
        }
        let p = root.join("originals").join(&f);
        if p.try_exists().map_err(err)? {
            inside(root, &p, false)?;
            if p.metadata().map_err(err)?.len() != asset["byteCount"].as_u64().ok_or(STALE)? {
                return Err(STALE.into());
            }
            pending.push(json!([f, purge_stamp(&p).ok_or(STALE)?]))
        }
    }
    for k in &keys {
        m["assets"].as_object_mut().unwrap().remove(*k);
    }
    m.as_object_mut().unwrap().remove("redo");
    for r in m["undo"].as_array_mut().unwrap() {
        r["assets"]
            .as_array_mut()
            .ok_or(INVALID)?
            .retain(|pair| !keys.contains(s(&pair[0])));
        r["imported"]
            .as_array_mut()
            .ok_or(INVALID)?
            .retain(|v| !keys.contains(s(v)));
    }
    m["undo"].as_array_mut().unwrap().retain(|v| {
        ["assets", "collections", "imported"]
            .iter()
            .any(|k| !ids(&v[*k]).is_empty())
    });
    m["pendingPurge"] = Value::Array(pending);
    commit(root, m, stamp)?;
    let pending = release_pending(root, m)?;
    Ok(json!({"count":keys.len(),"pendingPurge":pending,"revision":m["revision"].to_string()}))
}
// Use the exact same checks as a user-confirmed purge. Never infer the age
// of undated legacy items from their file timestamps or their import date.
pub(super) fn maintain_trash(
    root: &Path,
    entry: &Value,
    snap: &Snapshot,
    at: chrono::DateTime<chrono::Utc>,
) -> R<bool> {
    if entry["kind"] != "local"
        || snap.library["kind"] != "local"
        || snap.library["libraryId"] != entry["libraryId"]
        || snap.library["partial"] == true
    {
        return Ok(false);
    }
    if snap.library["pendingPurge"] == 0
        && !ids(&snap.library["assets"])
            .iter()
            .any(|v| v["trashed"] == true)
    {
        return Ok(false);
    }
    let (_lock, mut m, stamp) = locked(root, entry)?;
    if snap.library["revision"] != m["revision"].to_string() {
        return Err(STALE.into());
    }
    let mut expired = Vec::new();
    let mut dated = false;
    let cutoff = at - chrono::Duration::days(30);
    for (k, asset) in m["assets"].as_object_mut().ok_or(INVALID)? {
        if asset["trashed"] != true {
            continue;
        }
        let prior = &snap.library["assets"][*snap.indexes.get(k).ok_or(STALE)?];
        if prior["trashed"] != true || prior["trashedAt"] != asset["trashedAt"] {
            return Err(STALE.into());
        }
        match chrono::DateTime::parse_from_rfc3339(s(&asset["trashedAt"])) {
            Ok(when) if when < cutoff && prior["mediaRevision"].is_string() => {
                expired.push(k.clone())
            }
            Ok(_) => (),
            Err(_) => {
                asset["trashedAt"] = json!(at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
                dated = true;
            }
        }
    }
    if !expired.is_empty() {
        let cmd =
            json!({"ids":expired,"revision":snap.library["revision"],"catalogRevision":snap.rev});
        purge(root, &mut m, snap, &cmd, &stamp)?;
        return Ok(true);
    }
    if dated {
        commit(root, &mut m, &stamp)?;
    }
    let before = ids(&m["pendingPurge"]).len();
    let released = before > 0 && release_pending(root, &mut m)? < before;
    Ok(dated || released)
}

pub(super) fn mutate(root: &Path, e: &Value, snap: &Snapshot, cmd: &Value) -> R<Value> {
    let (_lock, mut m, stamp) = locked(root, e)?;
    let action = s(&cmd["action"]);
    let rev = m["revision"].to_string();
    if matches!(
        action,
        "changeTag" | "mergeTags" | "undoOrganization" | "purgeTrash"
    ) && cmd["revision"] != rev
        || cmd
            .get("revision")
            .is_some_and(|v| !v.is_null() && v != &rev)
    {
        return Err(STALE.into());
    }
    if action == "organizationHistory" {
        return Ok(json!({"batches":journal(&m),"revision":rev}));
    }
    if action == "retryPurge" {
        if cmd["catalogRevision"] != snap.rev {
            return Err(STALE.into());
        }
        let pending = release_pending(root, &mut m)?;
        return Ok(
            json!({"pendingPurge":pending,"revision":rev,"message":if pending>0{"部分文件已变化或被占用，已保留原件。"}else{"回收站原件已清理。"}}),
        );
    }
    if action == "purgeTrash" {
        return purge(root, &mut m, snap, cmd, &stamp);
    }
    let mut result;
    if matches!(action, "undo" | "redo" | "undoOrganization") {
        result = if action == "undoOrganization" {
            undo_org(root, &mut m, cmd)?
        } else {
            history(root, &mut m, action == "redo")?
        };
        if result["undone"] != false && result["redone"] != false {
            commit(root, &mut m, &stamp)?
        }
    } else {
        let previous = m.clone();
        result = if action == "mergeDuplicates" {
            merge(&mut m, snap, cmd)?
        } else {
            apply(&mut m, cmd)?
        };
        if !action.starts_with("plan") && previous != m {
            let mut record = diff(&m, &previous, &cmd["undoGroup"]);
            if matches!(
                action,
                "edit" | "rename" | "applySuggestion" | "applyCuration" | "mergeTags" | "changeTag"
            ) {
                record["journal"] = json!({"id":id(),"time":millis(),"action":action});
                result["journalID"] = record["journal"]["id"].clone();
            }
            push(&mut m, record)?;
            commit(root, &mut m, &stamp)?;
            if matches!(action, "applyCuration" | "mergeTags") {
                result["undoRevision"] = json!(m["revision"].to_string())
            }
        }
    }
    result["revision"] = json!(m["revision"].to_string());
    Ok(result)
}

impl Catalog {
    pub fn replace_picture(
        &mut self,
        k: &str,
        asset_id: &str,
        path: &Path,
        w: u64,
        h: u64,
        media_revision: &str,
    ) -> R<()> {
        self.writable(k)?;
        let root = self.root(k)?;
        let e = self.entry(k)?;
        if e["kind"] != "local"
            || !path.is_absolute()
            || !path.symlink_metadata().map_err(err)?.is_file()
            || w == 0
            || h == 0
            || w > 100_000_000
            || h > 100_000_000
        {
            return Err(INVALID.into());
        }
        let (_lock, mut m, stamp) = locked(&root, e)?;
        let old = &m["assets"][asset_id];
        if old["trashed"] == true
            || old["kind"] != "image"
            || !matches!(s(&old["extension"]), "jpg" | "jpeg" | "png" | "webp")
            || old["animated"] == true
        {
            return Err("只能替换本地静态图片。".into());
        }
        let source = self.original(k, asset_id)?;
        if media_stamp(&source).as_deref() != Some(media_revision)
            || self.get(k)?.library["revision"] != m["revision"].to_string()
        {
            return Err(STALE.into());
        }
        if old["extension"] == "webp" {
            let mut header = [0; 24];
            fs::File::open(&source)
                .map_err(err)?
                .read_exact(&mut header)
                .map_err(err)?;
            if &header[0..4] != b"RIFF"
                || &header[8..12] != b"WEBP"
                || &header[12..16] == b"VP8X" && header[20] & 2 != 0
            {
                return Err("请另存副本，无法替换动图。".into());
            }
        }
        if old["extension"] == "png" {
            let mut file = fs::File::open(&source).map_err(err)?;
            use std::io::{Seek, SeekFrom};
            file.seek(SeekFrom::Start(8)).map_err(err)?;
            for _ in 0..4096 {
                let mut header = [0; 8];
                file.read_exact(&mut header).map_err(err)?;
                if &header[4..] == b"acTL" {
                    return Err("请另存副本，无法替换动图。".into());
                }
                if &header[4..] == b"IDAT" {
                    break;
                }
                file.seek(SeekFrom::Current(
                    u32::from_be_bytes(header[..4].try_into().unwrap()) as i64 + 4,
                ))
                .map_err(err)?;
            }
        }
        let mut next = old.clone();
        next["width"] = json!(w);
        next["height"] = json!(h);
        next["fileVersion"] = json!(id());
        let base = root.join("originals");
        inside(&root, &base, true)?;
        let output = base.join(filename(&next)?);
        let mut size = 0;
        let mut digest = String::new();
        let stage = stage(&base, |dest| {
            (digest, size) = digest_file(path, Some(dest))?;
            if size == 0 {
                return Err(INVALID.into());
            }
            Ok(())
        })?;
        next["byteCount"] = json!(size);
        let mut record = change(&Value::Null);
        record["assets"] = json!([[asset_id, old]]);
        m["assets"][asset_id] = next;
        push(&mut m, record)?;
        publish(&stage, &output)?;
        remember_content(&mut m["assets"][asset_id], &output, digest);
        commit(&root, &mut m, &stamp)?;
        self.refresh(k)
    }
}
