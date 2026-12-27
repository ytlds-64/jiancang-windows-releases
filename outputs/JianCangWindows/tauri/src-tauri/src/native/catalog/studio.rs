// Each writer owns one file per shared workspace document. Concurrent versions
// with different payloads stay visible as a conflict until a newer write wins.
use super::*;
const WAIT: &str = "跨设备记录仍在同步，请稍后重新读取。";
const TOTAL: u64 = 32 * 1024 * 1024;
const FILE: u64 = 768 * 1024;
const MAX: u64 = 9_007_199_254_740_991;
fn validate(kind: &str, payload: &Value) -> R<()> {
    if payload.is_null() {
        return Ok(());
    }
    let text = payload.as_str().ok_or(INVALID)?;
    if text.len() > 384 * 1024 {
        return Err(LIMIT.into());
    }
    let doc: Value = serde_json::from_str(text).map_err(|_| INVALID)?;
    if !doc.is_object() {
        return Err(INVALID.into());
    }
    if kind == "shortlist" {
        let title = s(&doc["title"]);
        let rows = doc["entries"].as_array().ok_or(INVALID)?;
        if title.trim().is_empty()
            || title.contains('\0')
            || title.encode_utf16().count() > 80
            || rows.len() > 500
        {
            return Err(INVALID.into());
        }
        let mut seen = HashSet::new();
        for row in rows {
            let key = s(&row["assetID"]);
            let title = s(&row["title"]);
            if !hash(key)
                || !seen.insert(key)
                || title.is_empty()
                || title.contains('\0')
                || title.encode_utf16().count() > 160
            {
                return Err(INVALID.into());
            }
        }
    }
    Ok(())
}
fn project(doc: &Value) -> Value {
    json!({"id":doc["id"],"writer":doc["writer"],"revision":doc["revision"],"payload":doc["payload"],"token":format!("{}:{}",doc["revision"],s(&doc["writer"])),"conflicted":false})
}
pub(super) fn command(
    profile: &Path,
    root: &Path,
    e: &Value,
    name: &str,
    args: &[Value],
) -> R<Value> {
    let kind = s(arg(args, 1));
    let scope = arg(args, 2);
    let write = name == "studio:write";
    if !matches!(
        kind,
        "board"
            | "filter"
            | "shortlist"
            | "workspace-project"
            | "video-note"
            | "continuity"
            | "picking-progress"
            | "post-covers"
            | "tag-rules"
    ) || if kind == "video-note" {
        !hash(s(scope))
    } else {
        !scope.is_null()
    } {
        return Err(INVALID.into());
    }
    let header = load_json(root, &root.join("library.json"), 1024 * 1024)?;
    if header["libraryID"] != e["libraryId"] || header["version"] != 6 {
        return Err(STALE.into());
    }
    let library = s(&e["libraryId"]).to_lowercase();
    let mut dir = root.to_owned();
    for part in ["blobs", ".studio", "v1", kind]
        .into_iter()
        .chain(scope.as_str())
    {
        let p = dir.join(part);
        if !p.try_exists().map_err(err)? {
            if part == "blobs" || dir.join(format!(".{part}.icloud")).exists() {
                return Err(WAIT.into());
            }
            if !write {
                return Ok(json!([]));
            }
            folder(&dir, part)?;
        }
        inside(root, &p, true)?;
        dir = p;
    }
    let mut winners = BTreeMap::<String, Value>::new();
    let mut bytes = 0;
    let mut count = 0;
    for child in fs::read_dir(&dir).map_err(err)? {
        count += 1;
        if count > 4096 {
            return Err(LIMIT.into());
        }
        let file = child.map_err(err)?.path();
        let fname = file.file_name().and_then(|v| v.to_str()).ok_or(INVALID)?;
        if fname == ".DS_Store" || fname.starts_with(".materialshelf-publish-") {
            continue;
        }
        if fname.ends_with(".icloud") {
            return Err(WAIT.into());
        }
        let item = load_json(root, &file, FILE.min(TOTAL - bytes))?;
        bytes += file.metadata().map_err(err)?.len();
        if bytes > TOTAL {
            return Err(LIMIT.into());
        }
        let key = s(&item["id"]);
        let writer = s(&item["writer"]);
        let rev = item["revision"].as_u64().ok_or(INVALID)?;
        if !uuid(key)
            || !uuid(writer)
            || fname != format!("{key}.{writer}.json")
            || item.as_object().is_none_or(|o| o.len() != 8)
            || item.get("scope").is_none()
            || item.get("payload").is_none()
            || item["version"] != 1
            || item["libraryID"] != library
            || item["kind"] != kind
            || item["scope"] != *scope
            || !(1..=MAX).contains(&rev)
        {
            return Err(INVALID.into());
        }
        validate(kind, &item["payload"])?;
        let win = winners.entry(key.to_owned()).or_default();
        match rev.cmp(&win["revision"].as_u64().unwrap_or(0)) {
            std::cmp::Ordering::Greater => *win = project(&item),
            std::cmp::Ordering::Equal => {
                let conflict = win["conflicted"] == true || win["payload"] != item["payload"];
                if s(&win["writer"]) < writer {
                    *win = project(&item)
                }
                win["conflicted"] = json!(conflict);
            }
            _ => {}
        }
    }
    if !write {
        return Ok(Value::Array(winners.into_values().collect()));
    }
    let key = s(arg(args, 3));
    let payload = arg(args, 4);
    let expected = arg(args, 5);
    if !uuid(key) || args.len() < 6 {
        return Err(INVALID.into());
    }
    validate(kind, payload)?;
    let prior = winners.get(key).unwrap_or(&Value::Null);
    if prior["token"] != *expected || expected.is_null() && payload.is_null() {
        return Err(STALE.into());
    }
    let writer_path = profile.join("studio-writer.json");
    let writer = if writer_path.exists() {
        read_json(&writer_path)?
    } else {
        let value = json!(id());
        write_json(&writer_path, &value)?;
        value
    };
    let writer = s(&writer);
    if !uuid(writer) {
        return Err(INVALID.into());
    }
    let rev = prior["revision"].as_u64().unwrap_or(0) + 1;
    let doc = json!({"id":key,"writer":writer,"revision":rev,"version":1,"libraryID":library,"kind":kind,"scope":scope,"payload":payload});
    let filename = format!("{key}.{writer}.json");
    let len = doc.to_string().len() as u64;
    let old = dir.join(&filename).metadata().ok().map(|v| v.len());
    if len > FILE
        || len + bytes > TOTAL + old.unwrap_or(0)
        || old.is_none() && count >= 4096
        || rev > MAX
    {
        return Err(LIMIT.into());
    }
    inside(root, &dir, true)?;
    save(&dir, &filename, &doc, true)?;
    Ok(project(&doc))
}
