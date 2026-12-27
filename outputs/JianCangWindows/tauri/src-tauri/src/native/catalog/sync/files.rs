use super::*;
const BUDGET: u64 = 1 << 30;
fn live_folder(name: &str) -> bool {
    matches!(name, "集合" | "未分类" | "回收站" | "历史原件")
}
fn component(v: &Value) -> bool {
    let t = s(v);
    childname(t)
        && t.len() <= 255
        && !t.contains(['<', '>', '"', '|', '?', '*'])
        && !t.chars().any(char::is_control)
}
fn identity(name: &str) -> Option<&str> {
    let stem = name
        .rsplit_once('.')
        .filter(|(_, ext)| ext.len() <= 32 && ext.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(|(stem, _)| stem)
        .unwrap_or(name);
    if let Some((_, code)) = stem.strip_suffix(']').and_then(|v| v.rsplit_once(" [")) {
        if code.len() == 16 {
            return Some(code);
        }
    }
    if hash(stem)
        || stem
            .split_once('.')
            .is_some_and(|(left, right)| hash(left) && uuid(right))
    {
        Some(stem)
    } else {
        None
    }
}
fn cloud(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x441000 != 0
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}
pub(super) fn locate(root: &Path, store: &Store, rows: &mut [Value], snap: &mut Snapshot) -> R<()> {
    let base = root.join("blobs");
    if !base.exists() {
        return Ok(());
    }
    inside(root, &base, true)?;
    let mut identities = HashMap::<String, String>::new();
    let mut ambiguous = HashSet::new();
    for row in rows.iter_mut() {
        let key = s(&row["id"]).to_owned();
        let state = &store.assets[&key];
        for name in std::iter::once(key.clone()).chain(
            state
                .births
                .iter()
                .filter(|i| dominates(&store.ops[**i].clock, &state.deletions))
                .map(|i| format!("{key}.{}", store.ops[*i].id)),
        ) {
            let code = sha256(name.as_bytes())[..16].to_owned();
            if identities.insert(code.clone(), key.clone()).is_some() {
                ambiguous.insert(code);
            }
            identities.insert(name, key.clone());
        }
    }
    let mut choices: HashMap<String, Vec<(usize, PathBuf)>> = HashMap::new();
    let mut stack = vec![(base.clone(), 0usize, false)];
    let mut unindexed = vec![];
    let mut seen = HashSet::new();
    let mut total = 0;
    while let Some((dir, depth, live)) = stack.pop() {
        if depth > 40 {
            return Err(LIMIT.into());
        }
        inside(root, &dir, true)?;
        for item in fs::read_dir(&dir).map_err(err)? {
            total += 1;
            if total > 200000 {
                return Err(LIMIT.into());
            }
            let item = item.map_err(err)?;
            let name = item.file_name().to_string_lossy().to_string();
            let path = item.path();
            if skip(&name) || name.ends_with(".icloud") {
                continue;
            }
            let ty = item.file_type().map_err(err)?;
            if ty.is_symlink() {
                continue;
            }
            if ty.is_dir() {
                if depth == 0 && (live_folder(&name) || name == ".incoming")
                    || depth > 0 && dir != base.join(".incoming")
                {
                    stack.push((
                        path,
                        depth + 1,
                        live || matches!(name.as_str(), "集合" | "未分类" | "回收站"),
                    ))
                }
                continue;
            }
            if !ty.is_file() {
                continue;
            }
            let Some(token) = identity(&name) else {
                if live && !name.starts_with('.') && childname(&name) {
                    unindexed.push(path)
                }
                continue;
            };
            let Some(key) = identities.get(token) else {
                continue;
            };
            if token.len() == 16 && !seen.insert(token.to_owned()) {
                ambiguous.insert(token.to_owned());
            }
            let rank = (if live { 10 } else { 20 })
                + if token.len() == 16 {
                    0
                } else if token.contains('.') {
                    1
                } else {
                    2
                };
            let options = choices.entry(key.clone()).or_default();
            if options.len() < 32 || dir == base.join(".incoming") {
                options.push((rank, path))
            }
        }
    }
    let mapping = base.join(".locations");
    if mapping.try_exists().map_err(err)? {
        inside(root, &mapping, true)?;
        let mut bytes = 0;
        for item in fs::read_dir(&mapping).map_err(err)? {
            total += 1;
            if total > 400000 {
                return Err(LIMIT.into());
            }
            let item = item.map_err(err)?;
            let name = item.file_name().to_string_lossy().to_string();
            let Some(key) = name
                .strip_suffix(".json")
                .filter(|k| k.len() >= 64)
                .and_then(|k| identities.get(k))
            else {
                continue;
            };
            let Ok(map) = load_json(root, &item.path(), 65536) else {
                continue;
            };
            bytes += map.to_string().len();
            if bytes > MAX as usize {
                return Err(LIMIT.into());
            }
            if map["version"] != 1 || ids(&map["paths"]).len() > 8 {
                continue;
            }
            for (index, parts) in ids(&map["paths"]).iter().enumerate() {
                if !(2..=41).contains(&ids(parts).len())
                    || !live_folder(s(&parts[0]))
                    || !ids(parts).iter().all(component)
                {
                    return Err(UNSAFE.into());
                }
                let p = ids(parts).iter().fold(base.clone(), |p, v| p.join(s(v)));
                choices.entry(key.clone()).or_default().push((index, p));
            }
        }
    }
    let previews = base.join(".studio/v1/previews");
    let has_preview = inside(root, &previews, true).is_ok();
    let mut pending = HashMap::<u64, HashSet<String>>::new();
    let mut mapped = HashSet::new();
    for row in rows.iter_mut() {
        let key = s(&row["id"]).to_owned();
        if has_preview {
            let preview = previews.join(format!("{key}.jpg"));
            if inside(root, &preview, false).is_ok()
                && preview
                    .metadata()
                    .is_ok_and(|f| f.len() > 0 && f.len() <= 24 * 1024 * 1024)
            {
                row["syncPreview"] = json!("present");
                snap.previews.insert(key.clone(), preview);
            } else if previews.join(format!(".{key}.jpg.icloud")).exists() {
                row["syncPreview"] = json!("placeholder")
            }
        }
        if let Some(paths) = choices.get_mut(&key) {
            paths.sort();
            let mut paths_seen = HashSet::new();
            for (rank, p) in paths {
                if *rank >= 10
                    && p.file_name()
                        .and_then(|v| v.to_str())
                        .and_then(identity)
                        .is_some_and(|t| ambiguous.contains(t))
                {
                    continue;
                }
                if !paths_seen.insert(p.clone()) || inside(root, p, false).is_err() {
                    continue;
                }
                let Ok(meta) = p.metadata() else { continue };
                if Some(meta.len()) != row["byteCount"].as_u64() {
                    continue;
                }
                // A mapped placeholder has a path and logical size, but no local bytes.
                // Use the same metadata lookup as size validation; never open it here.
                if !snap.originals.contains_key(&key) && cloud(&meta) {
                    row["originalHealth"] = json!("cloud");
                }
                mapped.insert(p.clone());
                snap.candidates
                    .entry(key.clone())
                    .or_default()
                    .push(p.clone());
                snap.originals
                    .entry(key.clone())
                    .or_insert_with(|| p.clone());
            }
        }
        if !snap.originals.contains_key(&key) && row["kind"] != "link" && row["trashed"] != true {
            row["originalHealth"] = json!("missing");
            pending
                .entry(integer(&row["byteCount"])?)
                .or_default()
                .insert(key);
        }
    }
    // Resolve unmapped iCloud/Windows names by size then streamed digest. Never
    // hydrate cloud-only files during startup and never match by basename alone.
    let mut left = BUDGET;
    for p in unindexed {
        if left == 0 || pending.is_empty() {
            break;
        }
        if mapped.contains(&p) {
            continue;
        }
        let Ok(meta) = p.symlink_metadata() else {
            continue;
        };
        let n = meta.len();
        if n == 0
            || n > left
            || !pending.contains_key(&n)
            || cloud(&meta)
            || inside(root, &p, false).is_err()
        {
            continue;
        }
        left -= n;
        if let Ok((key, _)) = digest_file(&p, None) {
            if pending.get_mut(&n).is_some_and(|keys| keys.remove(&key)) {
                if pending[&n].is_empty() {
                    pending.remove(&n);
                }
                if let Some(row) = rows.iter_mut().find(|r| r["id"] == key) {
                    row["originalHealth"] = json!("reconnected")
                }
                snap.candidates.insert(key.clone(), vec![p.clone()]);
                snap.originals.insert(key, p);
            }
        }
    }
    Ok(())
}
pub(in super::super) fn audit(root: &Path, snap: &mut Snapshot) -> R<Value> {
    if snap.library["format"] != 6 || snap.library["logIncomplete"] == true {
        return Err(WAIT.into());
    }
    let mut checked = 0;
    let mut reused = 0;
    let mut left = BUDGET;
    let verified = snap.verified.get_mut().map_err(|_| STALE)?;
    for row in snap.library["assets"].as_array_mut().ok_or(BAD)? {
        if row["kind"] == "link" || row["trashed"] == true {
            continue;
        }
        let key = s(&row["id"]).to_owned();
        let Some(paths) = snap.candidates.get(&key) else {
            continue;
        };
        let mut verdict = "unreadable";
        for (i, p) in paths.iter().enumerate() {
            if inside(root, p, false).is_err() {
                continue;
            }
            let Some(stamp) = media_stamp(p) else {
                continue;
            };
            let stamp = format!("{}:{stamp}", p.display());
            let meta = p.metadata().map_err(err)?;
            if cloud(&meta) {
                verdict = "cloud";
                continue;
            }
            if verified.get(&key) == Some(&stamp) && snap.originals.get(&key) == Some(p) {
                reused += 1
            } else {
                if meta.len() > left {
                    verdict = if meta.len() > BUDGET {
                        "oversized"
                    } else {
                        "deferred"
                    };
                    continue;
                }
                left -= meta.len();
                checked += 1;
                match digest_file(p, None) {
                    Ok((digest, _)) if digest == key => {
                        verified.insert(key.clone(), stamp);
                    }
                    Ok(_) => {
                        verdict = "mismatch";
                        continue;
                    }
                    Err(_) => continue,
                }
            }
            verdict = if i == 0 && row["originalHealth"] != "reconnected" {
                "verified"
            } else {
                "reconnected"
            };
            snap.originals.insert(key.clone(), p.clone());
            break;
        }
        row["originalHealth"] = json!(verdict);
        if verdict == "mismatch" {
            snap.originals.remove(&key);
        }
    }
    snap.prepare();
    Ok(json!({"checked":checked,"reused":reused}))
}
