// The renderer transfers encoded images, never paths to source files. Resolve
// originals twice under the catalogue lock and bind the upload to file metadata.
use super::*;
use std::sync::LazyLock;
const EXPIRED: &str = "导出准备已过期，请重新生成图片。";
const STALE: &str = "原件或写入权限已变化，请重新打开图片工具。";
const FORMAT: &str = "无法保存，生成的图像格式或尺寸不正确。";
const LOCATION: &str = "请选择素材库以外的有效保存位置。";
const UNREADABLE: &str = "无法读取生成的图片数据。";
const IMAGE_LIMIT: u64 = 96 * 1024 * 1024;
const FRAME_LIMIT: u64 = 128 * 1024 * 1024;
const LIFETIME: Duration = Duration::from_secs(600);
struct Transfer {
    token: String,
    job: V,
    source: V,
    updated: Instant,
    chunks: u16,
    data: Vec<u8>,
}
static UPLOADS: LazyLock<Mutex<HashMap<PathBuf, Transfer>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
fn extension(format: &str) -> &str {
    if format == "jpeg" {
        "jpg"
    } else {
        format
    }
}
fn encode_format(ext: &str) -> &str {
    if ext == "jpg" {
        "jpeg"
    } else {
        ext
    }
}
fn dimensions(format: &str, data: &[u8]) -> Option<(u64, u64)> {
    if data.len() < 24 {
        return None;
    }
    let be32 = |p: usize| u32::from_be_bytes(data[p..p + 4].try_into().unwrap()) as u64;
    let le32 = |p: usize| u32::from_le_bytes(data[p..p + 4].try_into().unwrap()) as u64;
    let be16 = |p: usize| u16::from_be_bytes([data[p], data[p + 1]]) as u64;
    let le16 = |p: usize| u16::from_le_bytes([data[p + 1], data[p]]) as u64;
    match format {
        "png"
            if data.starts_with(b"\x89PNG\r\n\x1a\n")
                && be32(8) == 13
                && &data[12..16] == b"IHDR" =>
        {
            let mut cursor = 8;
            let mut pixels = false;
            while cursor + 12 <= data.len() {
                let kind = &data[cursor + 4..cursor + 8];
                let size = be32(cursor) as usize;
                cursor = cursor.checked_add(12 + size)?;
                if cursor > data.len() {
                    return None;
                }
                match kind {
                    b"acTL" => return None,
                    b"IDAT" => pixels = true,
                    b"IEND" if size == 0 && cursor == data.len() && pixels => {
                        return Some((be32(16), be32(20)))
                    }
                    _ => (),
                }
            }
            None
        }
        "jpeg" if data.starts_with(b"\xff\xd8") && data.ends_with(b"\xff\xd9") => {
            let mut cursor = 2;
            let mut dimensions = None;
            while cursor + 4 <= data.len() && data[cursor] == 0xff {
                let marker = data[cursor + 1];
                if marker == 0xff {
                    cursor += 1;
                    continue;
                }
                let size = be16(cursor + 2) as usize;
                if size < 2 || cursor + 2 + size > data.len() {
                    return None;
                }
                match marker {
                    0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf if size >= 8 => {
                        dimensions = Some((be16(cursor + 7), be16(cursor + 5)))
                    }
                    0xe2 if size >= 6 && &data[cursor + 4..cursor + 8] == b"MPF\0" => return None,
                    0xda => return dimensions,
                    _ => (),
                }
                cursor += 2 + size;
            }
            None
        }
        "webp"
            if data.starts_with(b"RIFF")
                && &data[8..12] == b"WEBP"
                && le32(4) == data.len() as u64 - 8 =>
        {
            let mut cursor = 12;
            let mut canvas = None;
            let mut dimensions = None;
            while cursor + 8 <= data.len() {
                let size = le32(cursor + 4) as usize;
                let p = cursor + 8;
                if p + size > data.len() {
                    return None;
                }
                match &data[cursor..p - 4] {
                    b"VP8X" if size == 10 => {
                        if data[p] & 2 != 0 {
                            return None;
                        }
                        let le24 = |i: usize| le16(i) + ((data[i + 2] as u64) << 16);
                        canvas = Some((le24(p + 4) + 1, le24(p + 7) + 1));
                    }
                    b"ANIM" | b"ANMF" => return None,
                    b"VP8 " if size >= 10 && &data[p + 3..p + 6] == b"\x9d\x01\x2a" => {
                        dimensions = Some((le16(p + 6) & 16383, le16(p + 8) & 16383))
                    }
                    b"VP8L" if size >= 5 && data[p] == 0x2f => {
                        let bits = le32(p + 1);
                        dimensions = Some(((bits & 16383) + 1, ((bits >> 14) & 16383) + 1))
                    }
                    _ => (),
                }
                cursor = p + size + (size % 2);
            }
            if canvas.is_some() && dimensions != canvas {
                return None;
            }
            dimensions
        }
        _ => None,
    }
}
fn source(c: &Catalog, job: &V) -> Res {
    check_ref(job)?;
    let k = reg(job);
    let a = c.asset(k, id(job))?;
    let entry = c.entry(k)?;
    let frame = job["kind"] == "frame";
    if a["trashed"] == true
        || s(&a["kind"]) != (if frame { "video" } else { "image" })
        || revision(&a) != s(&job["contentRevision"])
    {
        return Err(STALE.into());
    }
    if !frame
        && (!matches!(
            s(&a["extension"]),
            "png" | "jpg" | "jpeg" | "webp" | "bmp" | "avif"
        ) || n(&a["byteCount"]) > IMAGE_LIMIT)
    {
        return Err("这张图超出图片工具支持范围。".into());
    }
    if job["mode"] != "export" {
        if !writable(entry).is_empty() {
            return Err(STALE.into());
        }
        if job["mode"] == "replace"
            && (entry["kind"] != "local"
                || job["revision"] != a["mediaRevision"]
                || encode_format(s(&a["extension"])) != s(&job["format"]))
        {
            return Err(STALE.into());
        }
        if job["mode"] == "sync-copy"
            && (entry["kind"] != "jiancang" || entry["libraryId"] != job["expectedLibraryId"])
        {
            return Err(STALE.into());
        }
    }
    let path = c.original(k, id(job))?;
    let stamp = super::super::catalog::media_stamp(&path).ok_or(STALE)?;
    if entry["kind"] == "local" && a["mediaRevision"] != stamp {
        return Err(STALE.into());
    }
    Ok(json!({"path":path,"stamp":stamp,"root":entry["root"],"libraryId":entry["libraryId"]}))
}
fn launch(ctx: &Context, kind: &V, input: &V) -> Res<Transfer> {
    if !input.is_object() || !input["id"].is_string() || input.get("assetId").is_some() {
        return Err(FORMAT.into());
    }
    let mut job = input.clone();
    let frame = kind == "frame";
    job["kind"] = kind.clone();
    if frame {
        job["mode"] = json!("export");
        job["format"] = json!("png")
    }
    let w = n(&job["width"]);
    let h = n(&job["height"]);
    let size = n(&job["byteCount"]);
    if (!frame && kind != "image")
        || !matches!(s(&job["mode"]), "export" | "replace" | "sync-copy")
        || !matches!(s(&job["format"]), "png" | "jpeg" | "webp")
        || !(1..=16384).contains(&w)
        || !(1..=16384).contains(&h)
        || !frame && w * h > 40_000_000
        || size < 24
        || size > if frame { FRAME_LIMIT } else { IMAGE_LIMIT }
    {
        return Err(FORMAT.into());
    }
    let source = source(&*ctx.library()?, &job)?;
    Ok(Transfer {
        token: uuid(),
        source,
        job,
        chunks: 0,
        updated: Instant::now(),
        data: Vec::new(),
    })
}
fn append(t: &mut Transfer, payload: &str) -> Res {
    if t.chunks >= 256 || payload.len() < 4 || payload.len() > 1024 * 1024 || payload.len() % 4 != 0
    {
        return Err(UNREADABLE.into());
    }
    let bytes = B64.decode(payload).map_err(|_| UNREADABLE)?;
    if t.data.len() + bytes.len() > n(&t.job["byteCount"]) as usize || B64.encode(&bytes) != payload
    {
        return Err(UNREADABLE.into());
    }
    t.data.extend_from_slice(&bytes);
    t.chunks += 1;
    t.updated = Instant::now();
    Ok(json!({"ok":true}))
}
fn default_name(name: &str, job: &V) -> String {
    let ext = extension(s(&job["format"]));
    let mut clean = name
        .chars()
        .take(115)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect::<String>();
    clean = clean.trim().trim_end_matches(['.', ' ']).to_string();
    if clean.is_empty() {
        clean = "见藏".into()
    }
    if job["kind"] == "frame" {
        if let Some(t) = job["seconds"].as_f64().filter(|x| *x >= 0. && *x < 1e9) {
            clean.push_str(&format!(" - {t:.3}秒"))
        }
        format!("{clean} - 视频帧.{ext}")
    } else {
        format!("{clean} - 编辑.{ext}")
    }
}
fn export_target(c: &Catalog, input: &str, ext: &str) -> Res<PathBuf> {
    static RESERVED: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(
            r"(?i)^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)",
        )
        .unwrap()
    });
    let path = Path::new(input);
    if input.len() > 32767 || input.contains('\0') || !path.is_absolute() {
        return Err(LOCATION.into());
    }
    let base = path.file_name().and_then(|x| x.to_str()).ok_or(LOCATION)?;
    if base
        .chars()
        .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || base.ends_with(['.', ' '])
        || RESERVED.is_match(base)
    {
        return Err(LOCATION.into());
    }
    let folder = path
        .parent()
        .ok_or(LOCATION)?
        .canonicalize()
        .map_err(|_| LOCATION)?;
    if folder.starts_with(c.profile().canonicalize().map_err(|_| LOCATION)?)
        || folder
            .ancestors()
            .any(|p| p.join("jiancang-local.json").exists() || p.join("library.json").exists())
        || c.entries().iter().any(|e| {
            Path::new(s(&e["root"]))
                .canonicalize()
                .is_ok_and(|p| folder.starts_with(p))
        })
    {
        return Err(LOCATION.into());
    }
    let suffix = path
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_lowercase();
    let name = if suffix == ext || ext == "jpg" && suffix == "jpeg" {
        base.to_owned()
    } else {
        format!("{base}.{ext}")
    };
    safe_join(&folder, &name)
}
fn commit(ctx: &Context, t: Transfer, filename: &V) -> Res {
    let job = &t.job;
    let format = s(&job["format"]);
    let ext = extension(format);
    let (w, h) = (n(&job["width"]), n(&job["height"]));
    if dimensions(format, &t.data) != Some((w, h)) {
        return Err(FORMAT.into());
    }
    let k = reg(job);
    let asset_id = id(job);
    let mut c = ctx.library()?;
    if source(&c, job)? != t.source || ctx.stopped() {
        return Err(STALE.into());
    }
    if job["mode"] == "export" {
        let target = export_target(&c, s(filename), ext)?;
        let mut tmp = tempfile::NamedTempFile::new_in(target.parent().ok_or(LOCATION)?)
            .map_err(|_| LOCATION)?;
        tmp.write_all(&t.data)
            .and_then(|_| tmp.as_file().sync_all())
            .map_err(|_| "无法写入图片。")?;
        tmp.persist_noclobber(target).map_err(|e| {
            if e.error.kind() == std::io::ErrorKind::AlreadyExists {
                "已存在同名文件，请改用其他文件名。"
            } else {
                LOCATION
            }
        })?;
        return Ok(if job["kind"] == "frame" {
            json!({"ok":true,"message":"已导出当前帧。"})
        } else {
            json!({"ok":true})
        });
    }
    if !filename.is_null() {
        return Err("此操作不使用外部保存位置。".into());
    }
    let temp = tempfile::tempdir_in(&ctx.profile).map_err(|_| LOCATION)?;
    let output = temp.path().join(format!("edited.{ext}"));
    fs::write(&output, &t.data).map_err(|_| "无法写入编辑副本。")?;
    let asset = c.asset(k, asset_id)?;
    if job["mode"] == "replace" {
        let mut data = vec![];
        fs::File::open(c.original(k, asset_id)?)
            .map_err(|_| STALE)?
            .take(IMAGE_LIMIT + 1)
            .read_to_end(&mut data)
            .map_err(|_| STALE)?;
        if data.len() as u64 != n(&asset["byteCount"]) || dimensions(format, &data).is_none() {
            return Err("请将多帧、动图或不支持格式的图片导出为副本。".into());
        }
        c.replace_picture(k, asset_id, &output, w, h, s(&job["revision"]))?;
        Ok(json!({"ok":true,"id":asset_id,"state":c.state()}))
    } else {
        let meta = json!({"editedSourceId":asset_id,"filename":default_name(s(&asset["name"]),job),"name":asset["name"],"width":w,"height":h,"kind":"image"});
        let result = c.import_with(k, None, &output, &meta)?;
        Ok(
            json!({"ok":true,"id":result["id"],"state":c.state(),"message":"已将编辑副本写入同步库。"}),
        )
    }
}
pub(super) fn handle(ctx: &Context, name: &str, args: &[V]) -> Res {
    let key = &ctx.profile;
    let a = arg(args, 0);
    let b = arg(args, 1);
    let mut uploads = UPLOADS.lock().map_err(|_| EXPIRED)?;
    uploads.retain(|_, t| t.updated.elapsed() < LIFETIME);
    if name == "edit:upload-begin" {
        if uploads.contains_key(key) {
            return Err("正在准备另一项编辑导出。".into());
        }
        let transfer = launch(ctx, a, b)?;
        let token = transfer.token.clone();
        uploads.insert(key.clone(), transfer);
        let path = key.clone();
        let expected = token.clone();
        std::thread::spawn(move || {
            let mut wait = LIFETIME;
            loop {
                std::thread::sleep(wait);
                let Ok(mut uploads) = UPLOADS.lock() else {
                    return;
                };
                let Some(t) = uploads.get(&path).filter(|t| t.token == expected) else {
                    return;
                };
                wait = LIFETIME.saturating_sub(t.updated.elapsed());
                if wait.is_zero() {
                    uploads.remove(&path);
                    return;
                }
            }
        });
        return Ok(json!({"token":token}));
    }
    if name == "edit:upload-discard" {
        if uploads.get(key).is_some_and(|t| t.token == s(a)) {
            uploads.remove(key);
        }
        return Ok(json!({"ok":true}));
    }
    let t = uploads
        .get_mut(key)
        .filter(|t| t.token == s(a))
        .ok_or(EXPIRED)?;
    if name == "edit:upload-append" {
        return append(t, s(b));
    }
    if t.data.len() as u64 != n(&t.job["byteCount"]) {
        return Err("生成的图片还未传输完毕，请重试。".into());
    }
    match name {
        "edit:destination" => {
            let c = ctx.library()?;
            if source(&c, &t.job)? != t.source {
                return Err(STALE.into());
            }
            if t.job["mode"] != "export" {
                return Ok(V::Null);
            }
            let a = c.asset(reg(&t.job), id(&t.job))?;
            Ok(
                json!({"defaultName":default_name(s(&a["name"]),&t.job),"extension":extension(s(&t.job["format"]))}),
            )
        }
        "edit:save" => {
            let transfer = uploads.remove(key).ok_or(EXPIRED)?;
            drop(uploads);
            commit(ctx, transfer, b)
        }
        _ => Err(EXPIRED.into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frame_upload_and_dimensions() {
        let mut data = vec![];
        {
            let mut w = png::Encoder::new(&mut data, 2, 3).write_header().unwrap();
            w.write_image_data(&[10; 6]).unwrap();
        }
        assert_eq!(dimensions("png", &data), Some((2, 3)));
        assert_eq!(dimensions("jpeg", &data), None);
        let mut t = Transfer {
            token: uuid(),
            job: json!({"kind":"frame","format":"png","seconds":2.5,"byteCount":data.len()}),
            source: V::Null,
            chunks: 0,
            data: vec![],
            updated: Instant::now(),
        };
        assert_eq!(default_name("样本", &t.job), "样本 - 2.500秒 - 视频帧.png");
        assert!(append(&mut t, "!@#$").is_err());
        append(&mut t, &B64.encode(&data[..24])).unwrap();
        append(&mut t, &B64.encode(&data[24..])).unwrap();
        assert_eq!(t.data, data);
        assert!(append(&mut t, "AAAA").is_err());
    }
}
