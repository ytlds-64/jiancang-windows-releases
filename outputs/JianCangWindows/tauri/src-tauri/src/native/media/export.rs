use super::*;
use std::collections::BTreeMap;
use unicode_normalization::UnicodeNormalization;

const INVALID: &str = "请选择素材库和程序目录以外的保存位置。";
fn bad_char(c: char) -> bool {
    c.is_control() || "<>:\"/\\|?*".contains(c)
}
fn short(v: &str, max: usize) -> String {
    let mut out = String::new();
    for c in v.chars() {
        if out.len() + c.len_utf8() > max {
            break;
        }
        out.push(c)
    }
    out
}
pub(super) fn filename(name: &str, ext: &str) -> String {
    let ext =
        if !ext.is_empty() && ext.len() <= 20 && ext.chars().all(|c| c.is_ascii_alphanumeric()) {
            format!(".{ext}")
        } else {
            String::new()
        };
    let normalized = name.nfc().collect::<String>();
    let mut leaf = normalized.trim().trim_matches('.').replace(bad_char, "_");
    if !ext.is_empty() && leaf.to_lowercase().ends_with(&ext.to_lowercase()) {
        leaf.truncate(leaf.len() - ext.len())
    }
    leaf = short(&leaf, 196).trim_end_matches(['.', ' ']).to_owned();
    if leaf.is_empty() {
        leaf = "素材".into();
    }
    let base = leaf
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .nfkc()
        .collect::<String>()
        .to_ascii_uppercase();
    if matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || (["COM", "LPT"].iter().any(|v| base.starts_with(v))
        && base.len() == 4
        && base.ends_with(|c: char| c.is_ascii_digit()))
    {
        leaf.insert(0, '_')
    }
    leaf + &ext
}
fn allocate(name: &str, ext: &str, used: &mut HashSet<String>) -> (String, bool) {
    let leaf = filename(name, ext);
    if used.insert(leaf.to_lowercase()) {
        return (leaf, false);
    }
    let (stem, suffix) = if !ext.is_empty() && leaf.ends_with(&format!(".{ext}")) {
        leaf.split_at(leaf.len() - ext.len() - 1)
    } else {
        (leaf.as_str(), "")
    };
    let mut i = 2;
    loop {
        let value = format!("{stem} ({i}){suffix}");
        if used.insert(value.to_lowercase()) {
            return (value, true);
        }
        i += 1;
    }
}
pub(super) fn outside(ctx: &Context, path: &Path) -> Res<PathBuf> {
    if !path.is_absolute()
        || !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir() && !m.is_symlink())
    {
        return Err(INVALID.into());
    }
    let root = path.canonicalize().map_err(|_| INVALID)?;
    let blocked = |p: &Path| p.canonicalize().is_ok_and(|p| root.starts_with(p));
    if blocked(&ctx.profile)
        || blocked(&ctx.root)
        || ctx
            .library()?
            .entries()
            .iter()
            .any(|e| blocked(Path::new(s(&e["root"]))))
    {
        return Err(INVALID.into());
    }
    Ok(root)
}
pub(super) fn target(ctx: &Context, input: &Value, ext: &str) -> Res<PathBuf> {
    let path = Path::new(s(input));
    let parent = outside(ctx, path.parent().ok_or(INVALID)?)?;
    let mut name = path
        .file_name()
        .and_then(|v| v.to_str())
        .filter(|v| !v.contains(bad_char))
        .ok_or(INVALID)?
        .to_owned();
    if !ext.is_empty() && !name.to_lowercase().ends_with(&format!(".{ext}")) {
        name.push('.');
        name.push_str(ext)
    }
    if name.trim_end_matches(['.', ' ']) != name
        || filename(&name, "").starts_with(&format!("_{name}"))
    {
        return Err(INVALID.into());
    }
    super::super::safe_join(&parent, &name)
}
pub(super) fn new_dir(parent: &Path, name: &str) -> Res<PathBuf> {
    for i in 1..=10000 {
        let path = parent.join(if i == 1 {
            name.into()
        } else {
            format!("{name} ({i})")
        });
        match fs::create_dir(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            _ => break,
        }
    }
    Err(WRITE_ERROR.into())
}
pub(super) fn create(path: &Path) -> Res<NamedTempFile> {
    if path.symlink_metadata().is_ok() {
        return Err("目标已存在，请换一个名称。".into());
    }
    NamedTempFile::new_in(path.parent().ok_or(INVALID)?).map_err(|_| WRITE_ERROR.into())
}
pub(super) fn publish(file: NamedTempFile, path: &Path) -> Res<()> {
    file.as_file().sync_all().map_err(|_| WRITE_ERROR)?;
    file.persist_noclobber(path)
        .map(|_| ())
        .map_err(|_| WRITE_ERROR.into())
}
pub(super) fn save(path: &Path, data: &[u8]) -> Res<()> {
    let mut file = create(path)?;
    file.write_all(data).map_err(|_| WRITE_ERROR)?;
    publish(file, path)
}
fn copy(src: &Path, dst: &Path) -> Res<()> {
    let mut file = create(dst)?;
    let mut original = unique_file(src)?;
    let len = original.metadata().map_err(|_| UNAVAILABLE)?.len();
    if io::copy(&mut original, &mut file).map_err(|_| WRITE_ERROR)? != len {
        return Err(UNAVAILABLE.into());
    }
    publish(file, dst)
}
fn choose(ctx: &Context, input: &Value) -> Res<Value> {
    let dir = outside(ctx, Path::new(s(input)))?;
    let key = token();
    put(ctx, &format!("export:{key}"), json!(dir));
    Ok(json!({"path":s(input),"token":key}))
}
fn chosen(ctx: &Context, input: &Value) -> Res<PathBuf> {
    let dir = get(ctx, &format!("export:{}", s(input)));
    let path = Path::new(s(&dir));
    let checked = outside(ctx, path)?;
    if checked != path {
        return Err(INVALID.into());
    }
    Ok(checked)
}
fn stamp(md: &fs::Metadata) -> Value {
    json!(md
        .modified()
        .ok()
        .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|m| m.as_nanos().to_string()))
}
// Enumerating old tickets must never delay the current native drag.
fn schedule_drag_cleanup(root: &Path) {
    use std::sync::atomic::{AtomicI64, Ordering};
    static NEXT: AtomicI64 = AtomicI64::new(0);
    let now = chrono::Utc::now().timestamp();
    let next = NEXT.load(Ordering::Relaxed);
    if (next > now && next <= now + 300)
        || NEXT.compare_exchange(next, now + 300, Ordering::Relaxed, Ordering::Relaxed).is_err()
    {
        return;
    }
    let root = root.to_owned();
    let _ = std::thread::Builder::new()
        .name("drag-cleanup".into())
        .spawn(move || {
            for entry in root.read_dir().into_iter().flatten().flatten().take(256) {
                if Uuid::parse_str(&entry.file_name().to_string_lossy()).is_ok()
                    && entry.file_type().is_ok_and(|m| m.is_dir())
                    && entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.elapsed().ok())
                        .is_some_and(|t| t.as_secs() > 86400)
                {
                    // Only reclaim the single, previously recorded copy. Never
                    // recursively delete an unknown directory or user-added files.
                    let dir = entry.path();
                    let marker = dir.join(".ticket");
                    if !dir
                        .canonicalize()
                        .ok()
                        .zip(root.canonicalize().ok())
                        .is_some_and(|(p, r)| p == r.join(entry.file_name()))
                    {
                        continue;
                    }
                    if let Some(meta) = bounded(&marker, 2048)
                        .ok()
                        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    {
                        if meta["id"] != entry.file_name().to_string_lossy().as_ref() {
                            continue;
                        }
                        let leaf = s(&meta["file"]);
                        if Path::new(leaf).components().count() != 1
                            || leaf.contains(['/', '\\', ':'])
                            || leaf == ".ticket"
                        {
                            continue;
                        }
                        let Ok(file) = super::super::safe_join(&dir, leaf) else {
                            continue;
                        };
                        if let Ok(md) = file.symlink_metadata() {
                            if !md.is_file()
                                || md.len() != u(&meta["size"])
                                || stamp(&md) != meta["stamp"]
                            {
                                continue;
                            }
                            if fs::remove_file(file).is_err() {
                                continue;
                            }
                        }
                        if fs::remove_file(marker).is_ok() {
                            let _ = fs::remove_dir(dir);
                        }
                    }
                }
            }
        });
}
fn prepare(ctx: &Context, id: &str, r: &str, drag: bool) -> Res<Value> {
    let (asset, src) = {
        let c = ctx.library()?;
        (c.asset(r, id)?, c.original(r, id)?)
    };
    if asset["trashed"] == true {
        return Err("请先从回收站恢复素材。".into());
    }
    let key = token();
    let dir = if drag {
        let root = work_dir(ctx, "native-drag-v1")?;
        schedule_drag_cleanup(&root);
        let dir = root.join(&key);
        fs::create_dir(&dir).map_err(|_| WRITE_ERROR)?;
        dir
    } else {
        let dir = outside(ctx, &ctx.downloads)?.join("见藏拖出");
        if !dir.exists() {
            fs::create_dir(&dir).map_err(|_| WRITE_ERROR)?;
        }
        outside(ctx, &dir)?
    };
    let mut used = HashSet::new();
    for e in dir.read_dir().map_err(|_| WRITE_ERROR)?.flatten() {
        used.insert(e.file_name().to_string_lossy().to_lowercase());
    }
    let dst = dir.join(allocate(s(&asset["name"]), s(&asset["extension"]), &mut used).0);
    copy(&src, &dst)?;
    if !drag {
        return Ok(json!(dst));
    }
    let md = dst.metadata().map_err(|_| UNAVAILABLE)?;
    let stamp = stamp(&md);
    save(&dir.join(".ticket"),json!({"id":key,"file":dst.file_name().and_then(|n|n.to_str()),"size":md.len(),"stamp":stamp}).to_string().as_bytes())?;
    let expiry = time_ms() + 120000;
    put(
        ctx,
        &format!("drag:{key}"),
        json!({"source":src,"file":dst,"registration":r,"id":id,"size":md.len(),"stamp":stamp,"expires":expiry}),
    );
    Ok(json!({"ok":true,"token":key,"expiresAt":expiry}))
}
fn display(v: &Value) -> String {
    if v.is_null() {
        String::new()
    } else if let Some(v) = v.as_str() {
        v.to_string()
    } else {
        v.to_string()
    }
}
fn tags(v: &Value, sep: &str) -> String {
    v["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .map(s)
        .collect::<Vec<_>>()
        .join(sep)
}
fn link(v: &Value) -> Option<String> {
    let url = url::Url::parse(s(&v["sourceURL"])).ok()?;
    (matches!(url.scheme(), "https" | "http")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none())
    .then(|| url.to_string())
}
pub(super) fn sheet(v: &str) -> String {
    if v.nfkc().find(|c|!c.is_control()&&!c.is_whitespace()&&!matches!(c,'\u{feff}'|'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}')).is_some_and(|c|"=+-@".contains(c)){format!("’{v}")}else{v.into()}
}
fn clip(ctx: &Context, refs: &Value, mode: &str) -> Res<Value> {
    let refs = refs
        .as_array()
        .filter(|v| v.len() <= if mode == "paths" { 128 } else { 10000 })
        .ok_or("请分批选择素材。")?;
    let mut seen = HashSet::new();
    let mut copied = 0usize;
    let mut text = String::new();
    if mode == "table" {
        text.push_str(
            "素材名称\t素材库\t格式\t宽度\t高度\t大小（字节）\t评分\t标签\t来源网址\t备注",
        )
    }
    for item in refs {
        let (r, id) = (s(&item["registrationId"]), s(&item["id"]));
        if !seen.insert((r, id)) {
            continue;
        }
        let c = ctx.library()?;
        let Ok(v) = c.asset(r, id) else { continue };
        let clean = |x: &str| {
            x.replace(['\n', '\r', '\t', '\u{2028}', '\u{2029}'], " ")
                .trim()
                .to_string()
        };
        let line = match mode {
            "names" => clean(s(&v["name"])),
            "paths" => c
                .original(r, id)
                .ok()
                .map(|p| p.to_string_lossy().into_owned())
                .filter(|p| !p.contains(['\n', '\r', '\t']))
                .unwrap_or_default(),
            "sources" => link(&v).unwrap_or_default(),
            "table" => [
                display(&v["name"]),
                display(&c.entry(r)?["name"]),
                display(&v["extension"]),
                display(&v["width"]),
                display(&v["height"]),
                display(&v["byteCount"]),
                display(&v["rating"]),
                tags(&v, "、"),
                link(&v).unwrap_or_default(),
                display(&v["note"]),
            ]
            .iter()
            .map(|v| sheet(&clean(v)))
            .collect::<Vec<_>>()
            .join("\t"),
            _ => return Err("请选择要复制的素材信息。".into()),
        };
        if !line.is_empty() {
            if !text.is_empty() {
                text.push_str("\r\n")
            }
            text.push_str(&line);
            copied += 1;
        }
        if text.len() > 2 * 1024 * 1024 {
            return Err("请分批复制。".into());
        }
    }
    if copied == 0 {
        return Err("所选素材暂无可复制的内容。".into());
    }
    Ok(
        json!({"ok":true,"copied":copied,"skipped":refs.len()-copied,"text":text,"message":format!("已复制 {copied} 项。")}),
    )
}
fn convert(ctx: &Context, src: &Path, dst: &Path, v: &Value) -> Res<()> {
    let mut cmd = tool(ctx, "ffmpeg")?;
    restrict(&mut cmd);
    let edge = u(&v["maximumSide"]);
    let q = u(&v["quality"]);
    let mut scale=format!("scale=w='min(iw,{edge})':h='min(ih,{edge})':force_original_aspect_ratio=decrease:flags=lanczos,format=rgba");
    if v["format"] == "jpeg" {
        scale+=",split[photo][paper];[paper]drawbox=c=white:t=fill:replace=1[white];[white][photo]overlay=shortest=1:format=rgb,format=yuvj444p";
    }
    cmd.args(["-max_pixels", "80000000", "-i"]).arg(src).args([
        "-filter_threads",
        "1",
        "-threads",
        "1",
        "-an",
        "-sn",
        "-vf",
        &scale,
        "-frames:v",
        "1",
        "-map_metadata",
        "-1",
    ]);
    match s(&v["format"]) {
        "png" => cmd.args(["-c:v", "png"]),
        "webp" => cmd.args([
            "-c:v",
            "libwebp",
            "-quality",
            &q.to_string(),
            "-pix_fmt",
            "bgra",
        ]),
        "jpeg" => cmd.args([
            "-c:v",
            "mjpeg",
            "-q:v",
            &(2 + ((100 - q) * 9 + 20) / 40).to_string(),
            "-pix_fmt",
            "yuvj444p",
        ]),
        _ => return Err("格式不可用。".into()),
    };
    cmd.args(["-f", "image2pipe", "pipe:1"]);
    let data = run_tool(cmd, 90, MAX_BODY, || {
        ctx.stopped() || get(ctx, "conversion-cancel") == true
    })?;
    if data.len() < 12 {
        return Err(UNAVAILABLE.into());
    }
    save(dst, &data)
}

fn memberships(asset: &Value, collections: &[Value]) -> Vec<Vec<(String, String)>> {
    let mut paths = vec![];
    for id in asset["collectionIds"].as_array().into_iter().flatten() {
        let mut current = id;
        let mut chain: Vec<(String, String)> = vec![];
        while let Some(node) = collections.iter().find(|c| c["id"] == *current) {
            if chain.len() >= 128 || chain.iter().any(|c| c.0 == s(current)) {
                break;
            }
            chain.push((s(current).to_string(), s(&node["name"]).into()));
            current = &node["parentId"];
            if current.is_null() {
                break;
            }
        }
        if !chain.is_empty() {
            chain.reverse();
            paths.push(chain)
        }
    }
    paths.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.last().cmp(&b.last())));
    paths
}
fn csv_row(data: &[String]) -> String {
    data.iter()
        .map(|v| format!("\"{}\"", sheet(v).replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(",")
        + "\r\n"
}
static EXPORT_LOCK: Mutex<()> = Mutex::new(());
fn batch(ctx: &Context, op: &str, args: &[Value]) -> Res<Value> {
    let plain = op == "assets:export-batch";
    let plan = op == "structured-export:plan";
    let options = a(args, 1);
    let conversion = if op == "image-conversion:start" {
        options
    } else {
        &options["conversion"]
    };
    let convert_images = conversion.is_object();
    let refs = a(args, 0).as_array().ok_or(UNAVAILABLE)?;
    if refs.is_empty() || refs.len() > if convert_images { 1000 } else { 20000 } {
        return Err("请选择有效数量的素材。".into());
    }
    if convert_images
        && (!matches!(s(&conversion["format"]), "jpeg" | "png" | "webp")
            || !(64..=4096).contains(&u(&conversion["maximumSide"]))
            || !(20..=100).contains(&u(&conversion["quality"])))
    {
        return Err("图片转换设置无效。".into());
    }
    if plan && !convert_images && a(args, 2) == true {
        let ids = refs
            .iter()
            .filter_map(|v| v["registrationId"].as_str())
            .collect::<HashSet<_>>();
        for id in ids {
            if ctx.library()?.entry(id).is_ok() {
                let _ = ctx.library()?.handle("library:refresh", &[json!(id)]);
            }
        }
    }
    let layout = options["layout"] == "collections" && !convert_images;
    let meta = options["includeMetadata"] == true && !convert_images;
    let status = if convert_images {
        "conversion-progress"
    } else {
        "structured-progress"
    };
    if !plan && convert_images {
        put(ctx, "conversion-cancel", Value::Null);
    }
    let plan_available = if plan && !convert_images && options["destinationToken"].is_string() {
        let parent = chosen(ctx, &options["destinationToken"])?;
        delivery::destination(ctx, &parent, options)?;
        delivery::space(&parent)
    } else {
        None
    };
    let directory = if plan {
        if convert_images && !options["destinationToken"].is_null() {
            Some(chosen(ctx, &options["destinationToken"])?)
        } else {
            None
        }
    } else if plain {
        Some(outside(ctx, Path::new(s(options)))?)
    } else {
        let dest = chosen(ctx, a(args, 2))?;
        Some(if convert_images {
            dest
        } else {
            match delivery::destination(ctx, &dest, options)? {
                Some(directory) => directory,
                None => new_dir(&dest, "见藏导出")?,
            }
        })
    };
    let mut checkpoint = if op == "structured-export:start" && !convert_images {
        let mut job = delivery::Checkpoint::begin(ctx, refs, options)?;
        job.bind(ctx, directory.as_deref().ok_or(INVALID)?)?;
        Some(job)
    } else {
        None
    };
    let mut paused = false;
    let mut reused = 0usize;
    let mut required_bytes = 0u64;
    let mut names: HashMap<String, HashSet<String>> = HashMap::new();
    let mut folders: BTreeMap<String, String> = BTreeMap::new();
    let mut failures = vec![];
    let mut failed_refs = vec![];
    let mut seen = HashSet::new();
    let mut folders_used = HashSet::new();
    let (mut available, mut renamed, mut written) = (0usize, 0, 0);
    let mut filenames = vec![];
    let mut examples = vec![];
    let mut manifest="\u{feff}素材名称,素材库,所属集合,格式,大小（字节）,尺寸,创建时间,导入时间,标签,评分,收藏,备注,来源网址,相对文件路径,导出结果,灵感板顺序,灵感板备注,原件版本,SHA-256\r\n".to_string();
    for (i, item) in refs.iter().enumerate() {
        if checkpoint.is_some() && (ctx.stopped() || get(ctx, "export-pause") == true) {
            paused = true;
            failed_refs.extend(&refs[i..]);
            break;
        }
        if ctx.stopped() || (!plan && convert_images && get(ctx, "conversion-cancel") == true) {
            break;
        }
        let (r, id) = (s(&item["registrationId"]), s(&item["id"]));
        if !seen.insert((r, id)) {
            continue;
        }
        let (asset, library, paths) = {
            let c = ctx.library()?;
            let v = c.asset(r, id).unwrap_or_default();
            let lib = c
                .entry(r)
                .map(|v| s(&v["name"]).to_owned())
                .unwrap_or_else(|_| "素材库".into());
            let paths = if layout || meta {
                memberships(&v, c.collections(r))
            } else {
                vec![]
            };
            (v, lib, paths)
        };
        let mut name = s(&asset["name"]).to_owned();
        if name.is_empty() {
            name = s(&item["board"]["title"]).to_owned()
        }
        let mut ext = s(&asset["extension"]);
        let mut ok =
            asset["available"] == true && (item["board"].is_null() || asset["trashed"] != true);
        if convert_images {
            ok &= asset["kind"] == "image"
                && asset["trashed"] != true
                && matches!(
                    ext,
                    "jpg" | "jpeg" | "webp" | "png" | "bmp" | "heif" | "heic" | "avif"
                )
                && u(&asset["byteCount"]) <= 64 * MIB;
            if name.to_lowercase().ends_with(&format!(".{ext}")) {
                name.truncate(name.len() - ext.len() - 1)
            }
            ext = match s(&conversion["format"]) {
                "jpeg" => "jpg",
                v => v,
            };
            if conversion["naming"] == "numbered" {
                let prefix = s(&conversion["prefix"]).trim();
                if prefix.is_empty() || prefix.chars().count() > 48 || prefix.contains(bad_char) {
                    return Err("请设置有效的导出文件名前缀。".into());
                }
                name = format!(
                    "{prefix}-{:0width$}",
                    i + 1,
                    width = refs.len().to_string().len().max(3)
                );
            }
        }
        let mut folder = String::new();
        if ok && layout {
            let mut chain = vec![(r.to_owned(), library.clone())];
            if let Some(first) = paths.first() {
                chain.extend_from_slice(first)
            } else {
                chain.push(("unfiled".into(), "未分类".into()))
            }
            let mut key = String::new();
            for (slug, label) in chain {
                key.push('/');
                key.push_str(&slug);
                if let Some(allocated) = folders.get(&key) {
                    folder = allocated.clone();
                    continue;
                }
                let allocated = allocate(
                    &short(&filename(&label, ""), 92),
                    "",
                    names.entry(folder.clone()).or_default(),
                )
                .0;
                if !folder.is_empty() {
                    folder.push('/')
                }
                folder.push_str(&allocated);
                folders.insert(key.clone(), folder.clone());
            }
        }
        let mut relative = String::new();
        let result = (|| -> Res<()> {
            if !ok {
                return Err(UNAVAILABLE.into());
            }
            let used = names.entry(folder.clone()).or_default();
            if folders_used.insert(folder.clone()) {
                if meta && folder.is_empty() {
                    used.insert("素材清单.csv".into());
                }
                if let Some(dir) = &directory {
                    let path = dir.join(&folder);
                    if !plan && !folder.is_empty() {
                        let mut subdir = dir.clone();
                        for part in folder.split('/') {
                            subdir.push(part);
                            if !subdir.exists() {
                                fs::create_dir(&subdir).map_err(|_| WRITE_ERROR)?
                            }
                            if !subdir
                                .symlink_metadata()
                                .is_ok_and(|md| md.is_dir() && !md.is_symlink())
                                || subdir.canonicalize().ok().as_deref() != Some(subdir.as_path())
                            {
                                return Err(INVALID.into());
                            }
                        }
                    }
                    for e in path.read_dir().map_err(|_| WRITE_ERROR)?.flatten() {
                        used.insert(e.file_name().to_string_lossy().to_lowercase());
                    }
                }
            }
            let (leaf, renamed_file) = allocate(&name, ext, used);
            if renamed_file {
                renamed += 1;
            }
            available += 1;
            required_bytes = required_bytes.saturating_add(u(&asset["byteCount"]));
            let proposed = if let Some(prior) = checkpoint.as_ref().and_then(|j| j.prior(i)) {
                prior.to_owned()
            } else if folder.is_empty() {
                leaf
            } else {
                format!("{folder}/{leaf}")
            };
            if filenames.len() < 3 {
                filenames.push(proposed.clone());
            }
            if examples.len() < 4 && !examples.iter().any(|v: &Value| v["folder"] == folder) {
                examples.push(json!({"name":name,"folder":folder}));
            }
            if plan {
                return Ok(());
            }
            let dir = directory.as_ref().ok_or(INVALID)?;
            let target = super::super::safe_join(dir, &proposed)?;
            let source = ctx.library()?.original(r, id)?;
            if convert_images {
                convert(ctx, &source, &target, conversion)?
            } else if let Some(job) = checkpoint.as_mut() {
                if job.transfer(i, &asset, &proposed, &source, &target)? {
                    reused += 1;
                }
            } else {
                copy(&source, &target)?
            }
            relative = proposed;
            written += 1;
            Ok(())
        })();
        if plan {
            continue;
        }
        if let Err(e) = &result {
            failures.push(json!({"name":name,"message":e}));
            failed_refs.push(item);
        }
        if meta {
            let groups = paths
                .iter()
                .map(|p| {
                    p.iter()
                        .map(|v| v.1.as_str())
                        .collect::<Vec<_>>()
                        .join(" / ")
                })
                .collect::<Vec<_>>()
                .join(" | ");
            let dims = if n(&asset["width"]) > 0. {
                format!("{} × {}", asset["width"], asset["height"])
            } else {
                String::new()
            };
            manifest += &csv_row(&[
                name.clone(),
                library,
                groups,
                ext.into(),
                display(&asset["byteCount"]),
                dims,
                display(&asset["createdAt"]),
                display(&asset["importedAt"]),
                tags(&asset, " | "),
                display(&asset["rating"]),
                if asset["favorite"] == true {
                    "是".into()
                } else {
                    "否".into()
                },
                display(&asset["note"]),
                display(&asset["sourceURL"]),
                relative,
                result.err().unwrap_or_else(|| "已导出".into()),
                display(&item["board"]["order"]),
                display(&item["board"]["note"]),
                display(&asset["mediaRevision"]),
                checkpoint
                    .as_ref()
                    .map_or("", |job| job.digest(i))
                    .to_owned(),
            ]);
        }
        put(
            ctx,
            status,
            json!({"current":name,"processed":i+1,"total":refs.len(),"written":written,"phase":"copying"}),
        );
    }
    let total = seen.len();
    if plan {
        return Ok(
            json!({"availableBytes":plan_available,"requiredBytes":required_bytes,"filenames":filenames,"renamed":renamed,"total":total,"available":available,"unavailable":total-available,"folderCount":folders_used.len(),"examples":examples}),
        );
    }
    let mut result = json!({"ok":written>0,"written":written,"failed":failures,"failedReferences":failed_refs,"total":refs.len(),"directory":directory,"manifest":null,"cancelled":convert_images&&get(ctx,"conversion-cancel")==true});
    if meta && failed_refs.is_empty() {
        let path = directory.as_ref().ok_or(INVALID)?.join("素材清单.csv");
        let saved = if path.exists()
            && bounded(&path, manifest.len() as u64).is_ok_and(|v| v == manifest.as_bytes())
        {
            Ok(())
        } else {
            save(&path, manifest.as_bytes())
        };
        match saved {
            Ok(()) => result["manifest"] = json!("素材清单.csv"),
            Err(e) => result["manifestError"] = json!(e),
        }
    }
    if let Some(job) = checkpoint {
        result["paused"] = json!(paused);
        result["reused"] = json!(reused);
        let mut finished = failed_refs.is_empty() && result["manifestError"].is_null();
        if finished {
            if let Err(e) = job.receipt(ctx, refs.len()) {
                finished = false;
                result["manifestError"] = json!(e);
            }
        }
        if !finished {
            result["resume"] = json!(job.id);
        }
        job.end(ctx, finished)?;
    }
    Ok(result)
}
pub(super) fn handle(ctx: &Context, op: &str, args: &[Value]) -> Res<Value> {
    let id = s(a(args, 0));
    let r = s(a(args, 1));
    match op {
        "asset:link-url" => link(&ctx.library()?.asset(r, id)?)
            .map(Value::String)
            .ok_or_else(|| "此素材没有有效的网址。".into()),
        "asset:reveal-path" | "asset:default-path" => {
            let c = ctx.library()?;
            let path = c.original(r, id)?;
            let asset = c.asset(r, id)?;
            let ext = s(&asset["extension"]);
            if op=="asset:default-path"&&(asset["trashed"]==true||!"jpg jpeg png gif webp bmp avif heic heif tif tiff psd mp4 mov m4v mkv webm avi wmv mpeg mpg mp3 wav m4a aac flac ogg opus wma aif aiff pdf txt md csv tsv json log docx xlsx pptx".split_whitespace().any(|v|v==ext)||!path.extension().and_then(|e|e.to_str()).is_some_and(|e|e.eq_ignore_ascii_case(ext))){return Err("请先导出这个格式的原件。".into())}
            Ok(json!(path))
        }
        "asset:export-name" => {
            let asset = ctx.library()?.asset(r, id)?;
            Ok(json!(filename(s(&asset["name"]), s(&asset["extension"]))))
        }
        "asset:export" => {
            let file = ctx.library()?.original(r, id)?;
            copy(&file, &target(ctx, a(args, 2), "")?)?;
            Ok(json!({"ok":true}))
        }
        "asset:prepare-drag" | "file-transfer:clipboard-path" => {
            prepare(ctx, id, r, op == "asset:prepare-drag")
        }
        "file-transfer:drag-path" => {
            let key = format!("drag:{id}");
            let entry = ctx.take(&key);
            if n(&entry["expires"]) <= time_ms() as f64 {
                return Err("拖出副本已过期。".into());
            }
            let src = ctx
                .library()?
                .original(s(&entry["registration"]), s(&entry["id"]))?;
            let file = Path::new(s(&entry["file"]));
            if stamp(&file.symlink_metadata().map_err(|_| UNAVAILABLE)?) != entry["stamp"]
                || Path::new(s(&entry["source"])) != src
                || unique_file(file)?
                    .metadata()
                    .map_err(|_| UNAVAILABLE)?
                    .len()
                    != u(&entry["size"])
                || file.canonicalize().ok()
                    != work_dir(ctx, "native-drag-v1")?
                        .canonicalize()
                        .ok()
                        .map(|dir| dir.join(id).join(file.file_name().unwrap_or_default()))
            {
                return Err(UNAVAILABLE.into());
            }
            Ok(entry["file"].clone())
        }
        "file-transfer:drag-finished" => {
            put(ctx, &format!("drag:{id}"), Value::Null);
            Ok(json!({"ok":true}))
        }
        "assets:write-clipboard" => clip(ctx, a(args, 0), r),
        "assets:copy-preview-text" => {
            let c = ctx.library()?;
            if c.snapshot_revision(r) != a(args, 2).as_str() {
                return Err(UNAVAILABLE.into());
            }
            let text = text_preview(&c.original(r, id)?, &c.asset(r, id)?)?;
            if text["ok"] == true && s(&text["text"]).is_empty() {
                return Ok(json!({"ok":false,"message":"文件中没有可复制的文本。"}));
            }
            Ok(text)
        }
        "structured-export:pause" => {
            put(ctx, "export-pause", json!(true));
            Ok(json!({"ok":true}))
        }
        "structured-export:pending" => delivery::pending(ctx),
        "structured-export:recover" => delivery::recover(ctx, id),
        "structured-export:discard" | "structured-export:enqueue" => {
            let _guard = EXPORT_LOCK.try_lock().map_err(|_| "请等待当前导出完成。")?;
            if op == "structured-export:discard" {
                return delivery::remove(ctx, id);
            }
            let refs = a(args, 0).as_array().ok_or(UNAVAILABLE)?;
            let job = delivery::Checkpoint::begin(ctx, refs, a(args, 1))?;
            Ok(json!({"ok":true,"id":job.id}))
        }
        "structured-export:choose" => choose(ctx, a(args, 0)),
        "structured-export:status" => Ok(get(ctx, "structured-progress")),
        "image-conversion:status" => Ok(get(ctx, "conversion-progress")),
        "image-conversion:cancel" => {
            put(ctx, "conversion-cancel", json!(true));
            Ok(json!({"ok":true}))
        }
        "structured-export:plan" => batch(ctx, op, args),
        "assets:export-batch" | "image-conversion:start" | "structured-export:start" => {
            let _guard = EXPORT_LOCK
                .try_lock()
                .map_err(|_| "已有导出任务正在进行。")?;
            put(ctx, "export-pause", Value::Null);
            let result = batch(ctx, op, args);
            for key in [
                "conversion-cancel",
                "structured-progress",
                "conversion-progress",
            ] {
                put(ctx, key, Value::Null);
            }
            result
        }
        _ => Err("无法识别此导出操作。".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filenames_and_csv() {
        let mut occupied = HashSet::new();
        assert_eq!(allocate("con", "jpg", &mut occupied).0, "_con.jpg");
        assert_eq!(allocate("CON", "jpg", &mut occupied).0, "_CON (2).jpg");
        assert_eq!(filename("../abc:1", ""), "_abc_1");
        assert_eq!(sheet(" ＝42"), "’ ＝42");
        assert!(csv_row(&["a\"b".into()]).contains("a\"\"b"));
    }
    #[test]
    fn atomic_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("abc.jpg");
        save(&f, b"keep").unwrap();
        assert!(save(&f, b"replace").is_err());
        assert_eq!(fs::read(f).unwrap(), b"keep");
    }
}

#[cfg(test)]
#[test]
fn export_metadata_drag_and_tool_conversions() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let ctx = Context::open(&base.join("app"), &base.join("profile"), false, Some(&base)).unwrap();
    let state = ctx
        .library()
        .unwrap()
        .handle("local:create", &[json!("素材库"), json!(base)])
        .unwrap();
    let r = s(&state["activeLibraryId"]);
    let file = base.join("海报.png");
    {
        let mut encoder = png::Encoder::new(File::create(&file).unwrap(), 32, 32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut output = encoder.write_header().unwrap();
        output.write_image_data(&vec![0; 4096]).unwrap();
    }
    let mut meta = json!({"filename":"海报.png"});
    enrich(&ctx, &file, &mut meta);
    assert_eq!(meta["width"], 32);
    let folder = ctx
        .library()
        .unwrap()
        .mutate(r, &json!({"action":"createCollection","name":"广告"}))
        .unwrap()["id"]
        .clone();
    let item = ctx
        .library()
        .unwrap()
        .import_with(r, folder.as_str(), &file, &meta)
        .unwrap();
    let id = &item["id"];
    let refs = json!([{"registrationId":r,"id":id}]);
    let opts = json!({"includeMetadata":true,"layout":"collections"});
    let mut pending = refs.clone();
    pending
        .as_array_mut()
        .unwrap()
        .push(json!({"registrationId":r,"id":"second"}));
    let mut job = delivery::Checkpoint::begin(&ctx, pending.as_array().unwrap(), &opts).unwrap();
    let task_id = job.id.clone();
    job.recorded(0).unwrap();
    job.end(&ctx, false).unwrap();
    let remaining = delivery::read(&ctx, &task_id).unwrap();
    assert_eq!(
        remaining["refs"],
        json!([{"registrationId":r,"id":"second"}])
    );
    assert!(delivery::Checkpoint::begin(
        &ctx,
        refs.as_array().unwrap(),
        &json!({"resume":task_id})
    )
    .is_err());
    assert!(delivery::read(&ctx, "../../bad").is_err());
    delivery::remove(&ctx, &task_id).unwrap();
    assert_eq!(delivery::pending(&ctx).unwrap()["jobs"], json!([]));
    let plan = handle(
        &ctx,
        "structured-export:plan",
        &[refs.clone(), opts.clone(), json!(true)],
    )
    .unwrap();
    assert_eq!(plan["filenames"][0], "素材库/广告/海报.png");
    let destination = handle(&ctx, "structured-export:choose", &[json!(base)]).unwrap();
    let export = handle(
        &ctx,
        "structured-export:start",
        &[refs.clone(), opts, destination["token"].clone()],
    )
    .unwrap();
    assert_eq!(export["written"], 1, "{export}");
    assert!(Path::new(s(&export["directory"]))
        .join("素材清单.csv")
        .is_file());
    let receipt = delivery::pending(&ctx).unwrap()["recent"][0].clone();
    let saved = delivery::recover(&ctx, s(&receipt["id"])).unwrap();
    assert_eq!(
        saved["items"][0]["sha256"],
        sha256(&fs::read(&file).unwrap())
    );
    let flat = json!({"layout":"flat","includeMetadata":false});
    for mode in ["interrupted", "missing", "changed"] {
        let mut job = delivery::Checkpoint::begin(&ctx, refs.as_array().unwrap(), &flat).unwrap();
        let dir = new_dir(&base, "见藏导出").unwrap();
        job.bind(&ctx, &dir).unwrap();
        let task = job.id.clone();
        let mut resume = flat.clone();
        resume["resume"] = json!(task);
        assert!(delivery::destination(&ctx, &base.join("wrong"), &resume).is_err());
        let target = dir.join("海报.png");
        let asset = ctx.library().unwrap().asset(r, s(id)).unwrap();
        let mut changed = asset.clone();
        changed["mediaRevision"] = json!("changed");
        assert!(job
            .transfer(0, &changed, "海报.png", &file, &target)
            .is_err());
        assert!(!target.exists());
        assert!(!job.transfer(0, &asset, "海报.png", &file, &target).unwrap());
        drop(job); // crash after publication, before acknowledgement
        if mode == "missing" {
            fs::remove_file(&target).unwrap()
        }
        if mode == "changed" {
            fs::write(&target, b"changed").unwrap()
        }
        let retry = handle(
            &ctx,
            "structured-export:start",
            &[refs.clone(), resume, destination["token"].clone()],
        )
        .unwrap();
        if mode == "changed" {
            assert_eq!(retry["written"], 0);
            assert_eq!(retry["resume"], task);
            assert_eq!(fs::read(&target).unwrap(), b"changed");
            delivery::remove(&ctx, &task).unwrap();
        } else {
            assert_eq!(retry["written"], 1, "{retry}");
            assert_eq!(retry["reused"], if mode == "missing" { 0 } else { 1 });
            assert_eq!(fs::read(&target).unwrap(), fs::read(&file).unwrap());
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }
    let drag = handle(&ctx, "asset:prepare-drag", &[id.clone(), json!(r)]).unwrap();
    let paths = [drag["token"].clone()];
    let target = handle(&ctx, "file-transfer:drag-path", &paths).unwrap();
    assert_eq!(fs::read(s(&target)).unwrap(), fs::read(&file).unwrap());
    assert!(handle(&ctx, "file-transfer:drag-path", &paths).is_err());
    let root = ctx.library().unwrap().root(r).unwrap();
    assert!(outside(&ctx, &root).is_err());
    if std::env::var_os("JIANCANG_TEST_FFMPEG").is_none() {
        return;
    }
    for kind in ["jpeg", "webp", "png"] {
        let opts = json!({"format":kind,"quality":86,"maximumSide":1600,"naming":"numbered","prefix":"export"});
        let result = handle(
            &ctx,
            "image-conversion:start",
            &[refs.clone(), opts, destination["token"].clone()],
        )
        .unwrap();
        assert_eq!(result["written"], 1, "{kind}: {result}");
        let ext = if kind == "jpeg" { "jpg" } else { kind };
        let data = fs::read(base.join(format!("export-001.{ext}"))).unwrap();
        assert_eq!(dimensions(&data), Some((32, 32)), "{kind}");
    }
}
