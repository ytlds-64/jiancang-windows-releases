// Eagle remains the only writer to its own metadata. This module reads files
// for browsing, and validates the active library again before every API patch.
use super::*;
use unicode_normalization::UnicodeNormalization;
fn text(v: &Value, limit: usize) -> String {
    s(v).trim()
        .chars()
        .filter(|x| *x != '\0')
        .take(limit)
        .collect()
}
fn num(v: &Value) -> u64 {
    v.as_u64().or_else(|| s(v).parse().ok()).unwrap_or(0)
}
fn stamp(v: &Value) -> Value {
    let n = num(v);
    if n == 0 {
        Value::Null
    } else {
        date(if n < 100_000_000_000 {
            n as i64 * 1000
        } else {
            n as i64
        })
    }
}
fn canon(x: &str) -> String {
    x.nfc().collect::<String>().to_lowercase()
}
fn folders(v: &Value, parent: &Value, list: &mut Vec<Value>, keys: &mut HashSet<String>) -> R<()> {
    for f in ids(v) {
        let id = s(&f["id"]);
        if id.is_empty() || !keys.insert(id.into()) || s(&f["name"]).trim().is_empty() {
            continue;
        }
        if list.len() > 100000 {
            return Err(LIMIT.into());
        }
        let color = match s(&f["iconColor"]) {
            "red" => "E85454",
            "orange" => "E89942",
            "blue" => "4282E8",
            "purple" => "9256DA",
            "yellow" => "E8C842",
            _ => "46786B",
        };
        list.push(json!({"id":id,"name":text(&f["name"],1024),"color":color,"parentId":parent}));
        folders(&f["children"], &f["id"], list, keys)?
    }
    Ok(())
}
fn inspect(
    root: &Path,
    dir: &Path,
    file_id: &str,
    folders: &HashSet<String>,
    snap: &mut Snapshot,
) -> R<Value> {
    inside(root, dir, true)?;
    let m = load_json(root, &dir.join("metadata.json"), 8 * 1024 * 1024)?;
    if !m.is_object() || !m["id"].is_null() && m["id"] != file_id {
        return Err(INVALID.into());
    }
    let name = text(&m["name"], 1024);
    let mut ext = s(&m["ext"]).trim_start_matches('.').to_lowercase();
    if ext.len() > 32
        || !ext
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_+-".contains(c))
    {
        return Err(INVALID.into());
    }
    let expected = format!("{name}.{ext}");
    let mut options = vec![];
    let mut thumbs = vec![];
    for row in fs::read_dir(dir).map_err(err)?.take(1001) {
        let row = row.map_err(err)?;
        let filename = row.file_name().to_string_lossy().to_string();
        let path = row.path();
        if !row.file_type().map_err(err)?.is_file()
            || filename.starts_with('.')
            || matches!(
                filename.to_ascii_lowercase().as_str(),
                "metadata.json" | "mtime.json"
            )
        {
            continue;
        }
        let score = if filename == name || filename == expected {
            2
        } else if canon(&filename) == canon(&name) || canon(&filename) == canon(&expected) {
            1
        } else {
            0
        };
        let this_ext = path
            .extension()
            .and_then(|x| x.to_str())
            .unwrap_or("")
            .to_lowercase();
        if score == 0
            && path
                .file_stem()
                .is_some_and(|x| x.to_string_lossy().to_lowercase().ends_with("_thumbnail"))
        {
            if row.metadata().map_err(err)?.len() <= 24 * 1024 * 1024 {
                thumbs.push(path)
            }
        } else if ext.is_empty() || ext == this_ext {
            options.push((score, path, this_ext))
        }
    }
    let key = sha256(format!("eagle-item\0{}\0{file_id}", root.display()).as_bytes());
    let mut size = num(&m["size"]);
    options.sort_by_key(|x| std::cmp::Reverse(x.0));
    if let Some((_, p, kind)) = options
        .first()
        .filter(|x| options.get(1).is_none_or(|y| x.0 > y.0))
    {
        inside(root, p, false)?;
        let actual = p.metadata().map_err(err)?.len();
        if (size == 0 || actual == size) && actual > 0 && actual <= 16 * 1024 * 1024 * 1024 {
            size = actual;
            ext = kind.clone();
            snap.originals.insert(key.clone(), p.to_owned());
        }
    }
    if thumbs.len() == 1 && inside(root, &thumbs[0], false).is_ok() {
        snap.previews.insert(key.clone(), thumbs.remove(0));
    }
    let source = url::Url::parse(s(&m["url"]))
        .ok()
        .filter(|u| {
            matches!(u.scheme(), "http" | "https")
                && u.username().is_empty()
                && u.password().is_none()
        })
        .map(|_| s(&m["url"]));
    let kind = if source.is_some() && ext.is_empty() {
        "link"
    } else {
        media_kind(&ext)
    };
    let deleted = m["isDeleted"] == true
        || m["isDeleted"] == 1
        || s(&m["isDeleted"]).eq_ignore_ascii_case("true")
        || m["isDeleted"] == "1";
    let tags: Vec<_> = ids(&m["tags"])
        .iter()
        .take(256)
        .map(|t| text(t, 512))
        .filter(|t| !t.is_empty())
        .collect();
    let c: Vec<_> = ids(&m["folders"])
        .iter()
        .filter(|x| folders.contains(s(x)))
        .collect();
    let created = stamp(&m["btime"]);
    let imported = if created.is_null() {
        stamp(&m["mtime"])
    } else {
        created.clone()
    };
    Ok(
        json!({"id":key,"eagleItemId":file_id,"name":if name.is_empty(){file_id}else{&name},"extension":ext,"kind":kind,"byteCount":size,"width":num(&m["width"]).min(1_000_000),"height":num(&m["height"]).min(1_000_000),"duration":m["duration"].as_f64().filter(|n|*n>0.0),"createdAt":created,"importedAt":imported,"tags":tags,"collectionIds":c,"favorite":m["favorite"]==true,"rating":num(&m["star"]).min(5),"note":text(&m["annotation"],12288),"sourceURL":source,"trashed":deleted}),
    )
}
pub(super) fn load(root: &Path) -> R<Snapshot> {
    let head = load_json(root, &root.join("metadata.json"), 32 * 1024 * 1024)?;
    if !head.is_object() {
        return Err(INVALID.into());
    }
    let source = text(&head["id"], 1024);
    let independent = !source.is_empty();
    let key = sha256(
        format!(
            "eagle-library\0{}",
            if independent {
                source
            } else {
                root.display().to_string()
            }
        )
        .as_bytes(),
    );
    let mut name = text(&head["name"], 1024);
    if name.is_empty() {
        name = root
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string()
    }
    let images = root.join("images");
    inside(root, &images, true)?;
    let mut collections = vec![];
    let mut keys = HashSet::new();
    folders(&head["folders"], &Value::Null, &mut collections, &mut keys)?;
    let mut snap = Snapshot::default();
    let mut issues = vec![];
    let mut assets = vec![];
    let mut total = 0;
    for (i, entry) in fs::read_dir(&images).map_err(err)?.enumerate() {
        if i > 200000 {
            return Err(LIMIT.into());
        }
        let dir = entry.map_err(err)?.path();
        if dir.extension().and_then(|e| e.to_str()) != Some("info") {
            continue;
        }
        let Some(k) = dir.file_stem().and_then(|x| x.to_str()) else {
            continue;
        };
        let reason = match inspect(root, &dir, k, &keys, &mut snap) {
            Ok(a) => {
                let missing = a["kind"] != "link" && !snap.originals.contains_key(s(&a["id"]));
                assets.push(a);
                if !missing {
                    continue;
                }
                "original-missing"
            }
            Err(_) => "metadata-unreadable",
        };
        total += 1;
        if issues.len() < 100 {
            issues.push(json!({"kind":"item","itemId":k,"reason":reason,"path":format!("images/{k}.info"),"directory":format!("images/{k}.info")}))
        }
    }
    let warnings = if total == 0 {
        vec![]
    } else {
        vec![format!("有 {total} 个 Eagle 项目暂时无法完整读取。")]
    };
    snap.library = json!({"kind":"eagle","directoryName":name,"libraryId":key,"format":null,"pathIndependentIdentity":independent,"collections":collections,"warnings":warnings,"partial":total>0,"logIncomplete":false,"readingIssues":{"entries":issues,"total":total}});
    snap.library["assets"] = Value::Array(assets);
    Ok(snap)
}
fn request(route: &str, body: Option<&Value>) -> R<Value> {
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(7))
        .build()
        .map_err(|_| INVALID)?;
    let url = format!("http://127.0.0.1:41595/api/v2/{route}");
    let fail = "无法确认 Eagle 的返回结果，请检查 Eagle 是否打开此库并刷新后核对。";
    let req = if let Some(body) = body {
        client
            .post(url)
            .header("Content-Type", "application/json")
            .body(body.to_string())
    } else {
        client.get(url)
    };
    let response = req
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| fail)?;
    let mut bytes = Vec::new();
    response
        .take(16 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(LIMIT.into());
    }
    let mut data: Value = serde_json::from_slice(&bytes).map_err(|_| fail)?;
    if data["status"] != "success" || !data["data"].is_object() {
        return Err(fail.into());
    }
    Ok(data["data"].take())
}
pub(super) fn check(root: &Path) -> R<()> {
    let current = request("library/info", None)?;
    let path = Path::new(s(&current["path"]));
    if !path.is_absolute()
        || path.canonicalize().map_err(err)? != root.canonicalize().map_err(err)?
    {
        return Err("请先在 Eagle 打开相同的素材库。".into());
    }
    Ok(())
}
pub(super) fn edit(
    root: &Path,
    snap: &Snapshot,
    key: &str,
    changes: &Value,
    expected: &Value,
) -> R<()> {
    let fields = [
        ("name", "name"),
        ("tags", "tags"),
        ("note", "annotation"),
        ("sourceURL", "url"),
        ("collectionIds", "folders"),
        ("rating", "star"),
    ];
    let row = &snap.library["assets"][*snap.indexes.get(key).ok_or(STALE)?];
    let item = s(&row["eagleItemId"]);
    if item.is_empty()
        || item.len() > 128
        || !item
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
        || row["trashed"] == true
        || !changes.is_object()
    {
        return Err(INVALID.into());
    }
    check(root)?;
    let data = request(
        &format!(
            "item/get?id={item}&fields=id,isDeleted,name,tags,annotation,url,folders,star&limit=1"
        ),
        None,
    )?;
    let remote = &data["data"][0];
    if ids(&data["data"]).len() != 1
        || remote["id"] != item
        || !remote["isDeleted"].is_null() && remote["isDeleted"] != false
    {
        return Err(STALE.into());
    }
    let mut patch = json!({"id":item});
    for (k, value) in changes.as_object().ok_or(INVALID)? {
        let api = fields.iter().find(|(name, _)| k == *name).ok_or(INVALID)?.1;
        let checked = match k.as_str() {
            "tags" | "collectionIds" => {
                value.is_array()
                    && ids(value).len() <= 256
                    && ids(value).iter().all(|v| {
                        v.is_string()
                            && !s(v).trim().is_empty()
                            && s(v).len() <= 2048
                            && (k == "tags"
                                || ids(&snap.library["collections"])
                                    .iter()
                                    .any(|c| c["id"] == *v))
                    })
            }
            "rating" => value.as_u64().is_some_and(|n| n <= 5),
            "sourceURL" => {
                value.is_null()
                    || value == ""
                    || url::Url::parse(s(value)).is_ok_and(|u| {
                        matches!(u.scheme(), "http" | "https")
                            && u.username().is_empty()
                            && u.password().is_none()
                    })
            }
            _ => {
                value.is_string()
                    && !s(value).contains('\0')
                    && s(value).chars().count() <= 12288
                    && (k != "name" || !s(value).trim().is_empty())
            }
        };
        if !checked {
            return Err(INVALID.into());
        }
        if value == &remote[api] {
            continue;
        }
        if expected.get(k).is_none()
            || remote[api] != expected[k]
                && !(k == "sourceURL" && expected[k].is_null() && remote[api] == "")
        {
            return Err(STALE.into());
        }
        patch[api] = if k == "sourceURL" && value.is_null() {
            json!("")
        } else {
            value.clone()
        };
    }
    if patch.as_object().unwrap().len() == 1 {
        return Ok(());
    }
    check(root)?;
    let result = request("item/update", Some(&patch))?;
    if patch
        .as_object()
        .unwrap()
        .iter()
        .any(|(k, v)| result.get(k) != Some(v))
    {
        return Err("Eagle 尚未确认写入，请刷新后核对。".into());
    }
    Ok(())
}
pub(super) fn mutate(root: &Path, snap: &Snapshot, cmd: &Value) -> R<Value> {
    if !matches!(
        s(&cmd["action"]),
        "edit" | "rename" | "planRename" | "applySuggestion" | "applyCuration"
    ) {
        return Err("请在 Eagle 中执行此操作。".into());
    }
    let mut doc = json!({"assets":{},"collections":{}});
    for key in ["assets", "collections"] {
        for a in ids(&snap.library[key]) {
            doc[key][s(&a["id"])] = a.clone()
        }
    }
    let result = local::apply(&mut doc, cmd)?;
    if cmd["action"] == "planRename" {
        return Ok(result);
    }
    if doc["collections"].as_object().unwrap().len() != ids(&snap.library["collections"]).len() {
        return Err(INVALID.into());
    }
    for old in ids(&snap.library["assets"]) {
        let key = s(&old["id"]);
        let new = &doc["assets"][key];
        if new == old {
            continue;
        }
        let mut patch = json!({});
        for (k, v) in new.as_object().ok_or(INVALID)? {
            if old[k] != *v {
                patch[k] = v.clone()
            }
        }
        edit(root, snap, key, &patch, old)?
    }
    Ok(result)
}
