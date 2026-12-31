// Format 6 location journal. Commit the new alias before the exclusive move.
// An interrupted run can resolve either name (including the birth slot).
use super::*;
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};
const ISSUE: &str = "NAS 目录或索引不一致，请检查原件后重试。";
fn fold(v: &str) -> String {
    v.nfkd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase()
}
fn clean(v: &str, n: usize, fallback: &str) -> String {
    let trim = |c: char| c == '.' || c.is_whitespace();
    let mut a = String::new();
    for c in v
        .nfc()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .skip_while(|c| trim(*c))
    {
        if a.len() + c.len_utf8() > n {
            break;
        }
        a.push(c);
    }
    let b = a.trim_matches(trim);
    if b.is_empty() {
        return fallback.into();
    }
    let stem = fold(b.split('.').next().unwrap_or("").trim());
    if matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || (1..=9).any(|i| stem == format!("com{i}") || stem == format!("lpt{i}"))
    {
        let mut out = String::from("_");
        for c in b.chars() {
            if out.len() + c.len_utf8() > n {
                break;
            }
            out.push(c)
        }
        return out;
    }
    b.into()
}
fn groups(source: &Store, target: &Store) -> R<HashMap<String, Vec<String>>> {
    let mut nodes = HashMap::new();
    for db in [target, source] {
        for (id, v) in db.data["collections"].as_object().ok_or(BAD)? {
            nodes.insert(
                id.clone(),
                (
                    s(&v["parentId"]).to_owned(),
                    clean(s(&v["name"]), 60, "集合"),
                ),
            );
        }
    }
    let mut counts = HashMap::new();
    for (p, n) in nodes.values() {
        *counts.entry((p.clone(), fold(n))).or_insert(0) += 1;
    }
    let mut used: HashSet<_> = counts.keys().cloned().collect();
    let mut keys: Vec<_> = nodes.keys().cloned().collect();
    keys.sort();
    for id in &keys {
        let (p, name) = nodes.get_mut(id).unwrap();
        if counts[&(p.clone(), fold(name))] > 1 {
            let digest = sha256(id.as_bytes());
            let mut found = false;
            for len in (8..=52).step_by(4) {
                let u = format!("{} ({})", clean(name, 60 - len - 3, "集合"), &digest[..len]);
                if used.insert((p.clone(), fold(&u))) {
                    *name = u;
                    found = true;
                    break;
                }
            }
            if !found {
                return Err(ISSUE.into());
            }
        }
    }
    let mut out = HashMap::new();
    for id in keys {
        let mut next = &id;
        let mut parts = Vec::new();
        let mut seen = HashSet::new();
        while let Some((p, n)) = nodes.get(next) {
            if !seen.insert(next) || seen.len() > 1024 {
                return Err(ISSUE.into());
            }
            parts.push(n.clone());
            next = p;
        }
        parts.reverse();
        if parts.len() > 8 {
            let last = parts.pop().unwrap();
            parts.truncate(7);
            parts.push(last)
        }
        parts.insert(0, "集合".to_owned());
        out.insert(id, parts);
    }
    Ok(out)
}
#[cfg(windows)]
fn exclusive_move(from: &Path, to: &Path) -> R<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileW;
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let (a, b) = (wide(from), wide(to));
    if unsafe { MoveFileW(a.as_ptr(), b.as_ptr()) } == 0 {
        return Err(err(std::io::Error::last_os_error()));
    }
    Ok(())
}
#[cfg(not(windows))]
fn exclusive_move(from: &Path, to: &Path) -> R<()> {
    fs::hard_link(from, to).map_err(err)?;
    fs::remove_file(from).map_err(err)
}

pub(super) fn organize(
    ctx: &Context,
    plan: &Plan,
    p: &mut Progress,
    root: &Path,
    source: &Store,
    target: &Store,
) -> R<()> {
    if target.header["version"] != 6 || target.header["namingDeviceID"] != plan.device {
        if p.repair {
            return Err("请在创建该六版 NAS 库的命名设备上执行目录修复。".into());
        }
        return Ok(());
    }
    let base = root.join("blobs");
    inside(root, &base, true)?;
    let maps = folder(&base, ".locations")?;
    let dirs = groups(source, target)?;
    let mut keys: Vec<_> = target.data["assets"]
        .as_object()
        .ok_or(BAD)?
        .keys()
        .cloned()
        .collect();
    keys.sort();
    let snap = locate(root, target, &keys)?;
    let mut claims = HashMap::new();
    let mut ordinals = HashMap::new();
    for entry in fs::read_dir(&maps).map_err(err)? {
        checkpoint(ctx)?;
        let path = entry.map_err(err)?.path();
        if path.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let identity = path
            .file_stem()
            .and_then(|x| x.to_str())
            .ok_or(UNSAFE)?
            .to_owned();
        let record = load_json(root, &path, 65536)?;
        if record["version"] != 1 || !record["paths"].is_array() || ids(&record["paths"]).len() > 8
        {
            return Err(ISSUE.into());
        }
        for parts in ids(&record["paths"]) {
            let token = fold(&ids(parts).iter().map(s).collect::<Vec<_>>().join("/"));
            if claims
                .insert(token, identity.clone())
                .is_some_and(|old| old != identity)
            {
                return Err(ISSUE.into());
            }
        }
    }
    p.stage_total = keys.len();
    p.stage_done = 0;
    if p.repair {
        p.total = keys.len()
    }
    for key in &keys {
        checkpoint(ctx)?;
        p.report(ctx, "正在整理 NAS 目录");
        let row = &target.data["assets"][key];
        let original = &source.data["assets"][key];
        let info = if !plan.sync_metadata && original.is_object() && original["trashed"] != true {
            original
        } else {
            row
        };
        let size = integer(&row["byteCount"])?;
        let state = &target.assets[key];
        let mut live = state
            .births
            .iter()
            .filter(|i| dominates(&target.ops[**i].clock, &state.deletions));
        let birth = &target.ops[*live.next().ok_or(ISSUE)?];
        if live.next().is_some() {
            return Err(ISSUE.into());
        }
        let identity = format!("{key}.{}", birth.id);
        let mut parts = if row["trashed"] == true {
            vec!["回收站".into()]
        } else {
            ids(&info["collectionIds"])
                .iter()
                .map(s)
                .filter(|id| dirs.contains_key(*id))
                .min_by_key(|id| (std::cmp::Reverse(dirs[*id].len()), *id))
                .map(|id| dirs[id].clone())
                .unwrap_or_else(|| vec!["未分类".into()])
        };
        let mut dir = base.clone();
        for part in &parts {
            dir = folder(&dir, part)?;
        }
        let paths = snap.candidates.get(key).ok_or(ISSUE)?;
        let [from] = paths.as_slice() else {
            return Err(ISSUE.into());
        };
        let record = format!("{identity}.json");
        let map = maps.join(&record);
        let old = if map.try_exists().map_err(err)? {
            load_json(root, &map, 65536)?
        } else {
            json!({"paths":[]})
        };
        let rel = from
            .strip_prefix(&base)
            .map_err(|_| UNSAFE)?
            .iter()
            .map(|v| v.to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        if rel.first().is_some_and(|x| x == ".incoming") {
            if from.file_stem().and_then(|x| x.to_str()) != Some(&identity)
                && from.file_name().and_then(|x| x.to_str()) != Some(&identity)
            {
                return Err(ISSUE.into());
            }
        } else if !ids(&old["paths"]).contains(&json!(rel)) {
            return Err(ISSUE.into());
        }
        let extension = s(&birth.descriptor["fileExtension"]).to_ascii_lowercase();
        let ext = if !extension.is_empty()
            && extension.len() <= 16
            && extension.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            format!(".{extension}")
        } else {
            String::new()
        };
        let mut stem = s(&info["name"]).trim();
        while !ext.is_empty() && stem.to_ascii_lowercase().ends_with(&ext) {
            stem = stem[..stem.len() - ext.len()].trim()
        }
        let bucket = (dir.clone(), fold(stem), ext.clone());
        let mut index = if rel.first().is_some_and(|x| x == ".incoming") {
            *ordinals.get(&bucket).unwrap_or(&1)
        } else {
            1
        };
        let (to, token) = loop {
            let suffix = if index == 1 {
                String::new()
            } else {
                format!(" ({index})")
            };
            let name = format!(
                "{}{suffix}{ext}",
                clean(stem, 180 - suffix.len() - ext.len(), "原件")
            );
            let to = dir.join(&name);
            let token = fold(&format!("{}/{}", parts.join("/"), name));
            if claims.get(&token).is_none_or(|v| v == &identity)
                && (from == &to || !to.try_exists().map_err(err)?)
            {
                ordinals.insert(bucket, index + 1);
                parts.push(name);
                break (to, token);
            }
            index += 1;
            if index > 100000 {
                return Err(LIMIT.into());
            }
        };
        let moving = from != &to;
        session::verify(ctx, root, from, key, size, !moving && !p.repair)?;
        let path = json!(parts);
        if old["paths"][0] != path {
            let mut aliases = vec![path.clone()];
            aliases.extend(
                ids(&old["paths"])
                    .iter()
                    .filter(|x| **x != path)
                    .take(7)
                    .cloned(),
            );
            inspect(root, Some(&plan.target_id))?;
            inside(root, &maps, true)?;
            save(
                &maps,
                &record,
                &json!({"version":1,"paths":aliases}),
                !ids(&old["paths"]).is_empty(),
            )?;
            claims.insert(token, identity);
        }
        if moving {
            checkpoint(ctx)?;
            inspect(root, Some(&plan.target_id))?;
            inside(root, from, false)?;
            inside(root, &dir, true)?;
            exclusive_move(from, &to)?;
            if let Err(e) = session::verify(ctx, root, &to, key, size, false) {
                if inspect(root, Some(&plan.target_id)).is_ok() && inside(root, &to, false).is_ok()
                {
                    let _ = exclusive_move(&to, from);
                }
                return Err(e);
            }
        }
        if load_json(root, &map, 65536)?["paths"][0] != path {
            return Err(ISSUE.into());
        }
        p.stage_done += 1;
        if p.repair {
            p.done += 1;
            p.existing += 1;
        }
    }
    Ok(())
}
