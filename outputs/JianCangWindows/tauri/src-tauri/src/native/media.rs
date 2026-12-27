//! Local media protocol, verified source access and native desktop exports.
use super::{sha256, Context};
use http::{Response, StatusCode};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Condvar, LazyLock, Mutex},
    time::{Duration, Instant},
};
use tempfile::NamedTempFile;
use uuid::Uuid;
mod backup;
mod board;
pub(super) mod scenes;
mod delivery;
mod export;
mod video;
pub fn start(ctx: &Context) {
    backup::start(ctx)
}

type Res<T> = Result<T, String>;
type MediaResponse = Result<Response<Vec<u8>>, StatusCode>;
const MIB: u64 = 1024 * 1024;
const MAX_BODY: u64 = 96 * MIB;
const UNAVAILABLE: &str = "原件暂不可用，请刷新素材库。";
const CANCELLED: &str = "任务已取消。";
const WRITE_ERROR: &str = "文件写入失败，请确认空间和写入权限。";

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn u(v: &Value) -> u64 {
    v.as_u64().unwrap_or_default()
}
fn n(v: &Value) -> f64 {
    v.as_f64()
        .or_else(|| s(v).parse().ok())
        .filter(|f| f.is_finite())
        .unwrap_or_default()
}
fn a(args: &[Value], i: usize) -> &Value {
    args.get(i).unwrap_or(&Value::Null)
}
fn token() -> String {
    Uuid::new_v4().to_string()
}
fn time_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn get(ctx: &Context, key: &str) -> Value {
    ctx.cache
        .lock()
        .ok()
        .and_then(|m| m.get(key).cloned())
        .unwrap_or(Value::Null)
}
fn put(ctx: &Context, key: &str, v: Value) {
    if let Ok(mut cache) = ctx.cache.lock() {
        if v.is_null() {
            cache.remove(key);
        } else {
            cache.insert(key.into(), v);
        }
    }
}
fn unique_file(path: &Path) -> Res<File> {
    let meta = path.symlink_metadata().map_err(|_| UNAVAILABLE)?;
    if !meta.is_file() || meta.is_symlink() {
        return Err(UNAVAILABLE.into());
    }
    File::open(path).map_err(|_| UNAVAILABLE.into())
}
fn bounded(path: &Path, max: u64) -> Res<Vec<u8>> {
    let mut data = Vec::new();
    unique_file(path)?
        .take(max + 1)
        .read_to_end(&mut data)
        .map_err(|_| UNAVAILABLE)?;
    if data.len() as u64 > max {
        return Err("文件过大。".into());
    }
    Ok(data)
}
fn work_dir(ctx: &Context, name: &str) -> Res<PathBuf> {
    let dir = ctx.profile.join(name);
    fs::create_dir_all(&dir).map_err(|_| WRITE_ERROR)?;
    if !dir
        .symlink_metadata()
        .is_ok_and(|md| md.is_dir() && !md.is_symlink())
    {
        return Err(WRITE_ERROR.into());
    }
    Ok(dir)
}
fn image(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => return None,
    })
}
fn movie(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        _ => return None,
    })
}
fn audio(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "wma" => "audio/x-ms-wma",
        "aif" | "aiff" => "audio/aiff",
        "ape" => "audio/ape",
        _ => return None,
    })
}
fn range_for(range: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = range.strip_prefix("bytes=")?.split_once('-')?;
    if size == 0 || !a.bytes().chain(b.bytes()).all(|x| x.is_ascii_digit()) {
        return None;
    }
    if a.is_empty() {
        let n = b.parse::<u64>().ok()?;
        return (n > 0).then_some((size.saturating_sub(n), size - 1));
    }
    let start = a.parse::<u64>().ok()?;
    let end = if b.is_empty() {
        size - 1
    } else {
        b.parse::<u64>().ok()?.min(size - 1)
    };
    (start <= end).then_some((start, end))
}
fn stream(
    mut reader: impl Read + Seek,
    mime: &str,
    range: Option<&str>,
    head: bool,
) -> MediaResponse {
    let broken = StatusCode::INTERNAL_SERVER_ERROR;
    let size = reader.seek(SeekFrom::End(0)).map_err(|_| broken)?;
    let mut response = Response::builder()
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Type", mime);
    if mime == "application/pdf" {
        response = response
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header("Content-Disposition", "attachment");
    }
    let (offset, count) = if let Some(range) = range {
        let Some((start, end)) = range_for(range, size) else {
            return response
                .status(416)
                .header("Content-Range", format!("bytes */{size}"))
                .body(Vec::new())
                .map_err(|_| broken);
        };
        response = response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{end}/{size}"));
        (start, end - start + 1)
    } else {
        (0, size)
    };
    let mut body = Vec::new();
    if !head {
        if count > MAX_BODY {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        body.resize(count as usize, 0);
        reader.seek(SeekFrom::Start(offset)).map_err(|_| broken)?;
        reader.read_exact(&mut body).map_err(|_| broken)?;
    }
    response
        .header("Content-Length", count)
        .body(body)
        .map_err(|_| broken)
}
fn text_preview(path: &Path, asset: &Value) -> Res<Value> {
    if asset["kind"] != "document"
        || !matches!(
            s(&asset["extension"]),
            "txt" | "text" | "md" | "markdown" | "csv" | "tsv" | "json" | "jsonl" | "log"
        )
    {
        return Err("此格式不支持文字预览。".into());
    }
    const LIMIT: usize = 256 * 1024;
    let mut bytes = Vec::new();
    unique_file(path)?
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    let limited = bytes.len() > LIMIT;
    bytes.truncate(LIMIT);
    let mut encoding = "UTF-8";
    let text = if bytes.starts_with(&[255, 254]) || bytes.starts_with(&[254, 255]) {
        let le = bytes[0] == 255;
        encoding = if le { "UTF-16LE" } else { "UTF-16BE" };
        let mut units = bytes[2..]
            .chunks_exact(2)
            .map(|b| {
                if le {
                    u16::from_le_bytes([b[0], b[1]])
                } else {
                    u16::from_be_bytes([b[0], b[1]])
                }
            })
            .collect::<Vec<_>>();
        if limited && units.last().is_some_and(|c| (0xd800..=0xdbff).contains(c)) {
            units.pop();
        }
        if bytes.len() % 2 != 0 {
            None
        } else {
            String::from_utf16(&units).ok()
        }
    } else {
        let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes);
        match std::str::from_utf8(bytes) {
            Ok(text) => Some(text.to_owned()),
            Err(e) if limited && e.error_len().is_none() => {
                std::str::from_utf8(&bytes[..e.valid_up_to()])
                    .ok()
                    .map(str::to_owned)
            }
            _ => None,
        }
    };
    let Some(text) = text else {
        return Ok(
            json!({"ok":false,"message":"无法按 UTF-8 或带 BOM 的 UTF-16 读取。可导出原件后查看。"}),
        );
    };
    if text
        .chars()
        .any(|c| c.is_ascii_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Ok(json!({"ok":false,"message":"文件中有非文本数据。"}));
    }
    Ok(json!({"ok":true,"encoding":encoding,"limited":limited,"text":text}))
}

// Never extract a ZIP path to disk. Read just the requested part, checking
// compressed/uncompressed bounds and stream CRC through the ZIP reader.
pub(super) fn live(path: &Path, motion: bool) -> Res<(String, Vec<u8>)> {
    let file = unique_file(path)?;
    if file.metadata().map_err(|_| UNAVAILABLE)?.len() > 513 * MIB {
        return Err(UNAVAILABLE.into());
    }
    let mut archive = zip::ZipArchive::new(file).map_err(|_| UNAVAILABLE)?;
    if !(2..=64).contains(&archive.len()) {
        return Err(UNAVAILABLE.into());
    }
    let mut pair: [Option<(usize, String)>; 2] = [None, None];
    for i in 0..archive.len() {
        let f = archive.by_index(i).map_err(|_| UNAVAILABLE)?;
        if f.is_symlink() || f.enclosed_name().is_none() {
            return Err(UNAVAILABLE.into());
        }
        if !f.is_file()
            || f.name()
                .split('/')
                .any(|v| v.starts_with('.') || v == "__MACOSX")
        {
            continue;
        }
        let ext = f
            .name()
            .rsplit('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let index = match ext.as_str() {
            "mov" => 1,
            "heif" | "heic" | "jpeg" | "jpg" | "png" => 0,
            _ => continue,
        };
        if f.size() == 0
            || f.size() > 256 * MIB
            || f.compressed_size() > 256 * MIB
            || pair[index].replace((i, ext)).is_some()
        {
            return Err(UNAVAILABLE.into());
        }
    }
    if pair.iter().any(Option::is_none) {
        return Err(UNAVAILABLE.into());
    }
    let (i, ext) = pair[usize::from(motion)].take().ok_or(UNAVAILABLE)?;
    let entry = archive.by_index(i).map_err(|_| UNAVAILABLE)?;
    let expected = entry.size();
    let mut out = Vec::new();
    entry
        .take(expected + 1)
        .read_to_end(&mut out)
        .map_err(|_| UNAVAILABLE)?;
    if expected != out.len() as u64 {
        return Err(UNAVAILABLE.into());
    }
    Ok((ext, out))
}

fn tool(ctx: &Context, name: &str) -> Res<Command> {
    let mut path = ctx.root.join("vendor/media/bin").join(name);
    if cfg!(windows) {
        path.set_extension("exe");
    }
    #[cfg(test)]
    if let Some(env) = std::env::var_os(if name == "ffmpeg" {
        "JIANCANG_TEST_FFMPEG"
    } else {
        "JIANCANG_TEST_FFPROBE"
    }) {
        path = env.into();
    }
    if !path.is_absolute()
        || !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && !m.is_symlink())
    {
        return Err("媒体组件不可用，请重新安装见藏。".into());
    }
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .arg("-hide_banner");
    Ok(cmd)
}
fn run_tool(mut cmd: Command, seconds: u64, limit: u64, cancel: impl Fn() -> bool) -> Res<Vec<u8>> {
    if cancel() {
        return Err(CANCELLED.into());
    }
    let mut child = cmd.spawn().map_err(|_| "无法启动媒体处理。")?;
    let mut pipe = child.stdout.take().ok_or(UNAVAILABLE)?.take(limit + 1);
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        pipe.read_to_end(&mut out).map(|_| out)
    });
    let started = Instant::now();
    let result = loop {
        if cancel() {
            break Err(CANCELLED.to_owned());
        }
        if started.elapsed() > Duration::from_secs(seconds) {
            break Err("媒体处理超时。".to_owned());
        }
        match child.try_wait() {
            Ok(None) => {
                std::thread::sleep(Duration::from_millis(8));
            }
            Ok(Some(status)) if status.success() => break Ok(()),
            _ => break Err("无法读取该媒体格式或编码。".to_owned()),
        }
    };
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let out = reader.join().ok().and_then(Result::ok).ok_or(UNAVAILABLE)?;
    result?;
    if out.len() as u64 > limit {
        return Err("媒体处理结果过大。".into());
    }
    Ok(out)
}
const DEMUX:&str="mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,ogg,avi,mpegts,mpeg,mpegvideo,m4v,asf,flv,rm,mxf,heif,image2,jpeg_pipe,png_pipe,webp_pipe,bmp_pipe,tiff_pipe,gif,mjpeg,mp3,wav,flac,aac,aiff,ape";
fn restrict(cmd: &mut Command) {
    cmd.args([
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        DEMUX,
        "-max_alloc",
        "134217728",
        "-probesize",
        "16000000",
        "-max_streams",
        "64",
        "-threads",
        "1",
    ]);
}
fn generate(
    ctx: &Context,
    path: &Path,
    kind: &str,
    edge: u32,
    seek: Option<u32>,
    cancel: &impl Fn() -> bool,
) -> Res<Vec<u8>> {
    let mut cmd = tool(ctx, "ffmpeg")?;
    cmd.args(["-nostdin", "-loglevel", "error", "-filter_threads", "1"]);
    restrict(&mut cmd);
    if let Some(seek) = seek {
        cmd.args(["-ss", &format!("{:.3}", seek as f64 / 1000.)]);
    }
    if kind == "audio" {
        cmd.args(["-t", "7200"]);
    }
    if kind == "video" {
        cmd.args(["-t", "2"]);
    }
    cmd.arg("-i").arg(path);
    let codec = if kind == "audio" {
        cmd.args(["-filter_complex_threads","1","-filter_complex","[0:a:0]aformat=channel_layouts=mono,aresample=2000,apad=whole_len=640,showwavespic=s=640x320:colors=0x7d8086:scale=sqrt,format=rgba[wave]","-map","[wave]"]);
        "png"
    } else {
        let mut filter = format!(
            "scale=w='min(iw,{edge})':h='min(ih,{edge})':force_original_aspect_ratio=decrease"
        );
        if kind == "video" && seek.is_none() {
            filter=format!("blackframe=amount=0:threshold=24,metadata=mode=select:key=lavfi.blackframe.pblack:function=less:value=95,{filter}");
        }
        cmd.args([
            "-map",
            if kind == "video" { "0:V:0" } else { "0:v:0" },
            "-an",
            "-vf",
            &filter,
            "-q:v",
            "3",
        ]);
        "mjpeg"
    };
    cmd.args([
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-c:v",
        codec,
        "-threads",
        "1",
        "pipe:1",
    ]);
    match run_tool(cmd, 25, 4 * MIB, cancel) {
        Ok(bytes) if bytes.starts_with(&[255, 216]) || bytes.starts_with(b"\x89PNG") => Ok(bytes),
        _ if kind == "video" && seek.is_none() && !cancel() => {
            generate(ctx, path, kind, edge, Some(0), cancel)
        }
        _ => Err(UNAVAILABLE.into()),
    }
}

// Only two decoder processes may run at once. Thumbnail requests for the same
// rendition share its disk result; a newly visible item precedes prefetch.
#[derive(Default)]
struct Queue {
    active: HashSet<String>,
    waiting: Vec<(String, bool, String)>,
    cancelled: HashMap<String, Instant>,
}
static QUEUE: LazyLock<(Mutex<Queue>, Condvar)> = LazyLock::new(Default::default);
struct Slot(String);
impl Drop for Slot {
    fn drop(&mut self) {
        if let Ok(mut q) = QUEUE.0.lock() {
            q.active.remove(&self.0);
            QUEUE.1.notify_all();
        }
    }
}
fn slot(key: &str, poster: Option<(&str, &str)>) -> Res<Slot> {
    let id = poster.map(|p| p.0.to_string()).unwrap_or_else(token);
    let mut q = QUEUE.0.lock().map_err(|_| UNAVAILABLE)?;
    q.cancelled.retain(|_, v| v.elapsed().as_secs() < 60);
    if q.waiting.len() >= 128 {
        return Err("预览队列繁忙".into());
    }
    q.waiting.push((
        id.clone(),
        poster.is_some_and(|p| p.1 == "prefetch"),
        key.to_owned(),
    ));
    loop {
        if q.cancelled.contains_key(&id) {
            q.waiting.retain(|x| x.0 != id);
            QUEUE.1.notify_all();
            return Err(CANCELLED.into());
        }
        let turn = q
            .waiting
            .iter()
            .filter(|x| !q.active.contains(&x.2))
            .min_by_key(|x| x.1)
            .is_some_and(|x| x.0 == id);
        if turn && q.active.len() < 2 {
            q.waiting.retain(|x| x.0 != id);
            q.active.insert(key.to_string());
            return Ok(Slot(key.into()));
        }
        q = QUEUE.1.wait(q).map_err(|_| UNAVAILABLE)?;
    }
}
fn cancelled(p: Option<(&str, &str)>) -> bool {
    p.is_some_and(|p| QUEUE.0.lock().is_ok_and(|q| q.cancelled.contains_key(p.0)))
}
fn cache_prune(dir: &Path) {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let Ok(mut last) = LAST.lock() else { return };
    if last.is_some_and(|t| t.elapsed() < Duration::from_secs(1800)) {
        return;
    }
    *last = Some(Instant::now());
    let dir = dir.to_owned();
    std::thread::spawn(move || {
        let mut files = Vec::new();
        let mut size = 0;
        let Ok(entries) = dir.read_dir() else { return };
        for row in entries.flatten() {
            let path = row.path();
            let Ok(md) = path.symlink_metadata() else {
                continue;
            };
            if !md.is_file() || path.extension().and_then(|e| e.to_str()) != Some("thumb") {
                continue;
            }
            if let Ok(t) = md.modified() {
                files.push((t, md.len(), path));
                size += md.len();
            }
        }
        files.sort_by_key(|f| f.0);
        for (i, (_, len, path)) in files.iter().enumerate() {
            if size <= 512 * MIB && files.len() - i <= 15000 {
                break;
            }
            if fs::remove_file(path).is_ok() {
                size -= len;
            }
        }
    });
}
fn poster_bytes(
    ctx: &Context,
    scope: &str,
    id: &str,
    seek: Option<u32>,
    edge: u32,
    poster: Option<(&str, &str)>,
    rebuild: bool,
    import: Option<&Value>,
) -> Res<(Vec<u8>, &'static str)> {
    let (asset, preview, root) = if let Some(info) = import {
        (info.clone(), None, PathBuf::from(s(&info["path"])))
    } else {
        let catalog = ctx.library()?;
        (
            catalog.asset(scope, id)?,
            catalog.preview(scope, id),
            catalog.root(scope)?,
        )
    };
    let ext = s(&asset["extension"]);
    let kind = s(&asset["kind"]);
    let waveform = kind == "audio";
    if ext == "ico" || seek.is_some() && kind != "video" {
        return Err(UNAVAILABLE.into());
    }
    let mime = if waveform { "image/png" } else { "image/jpeg" };
    let key = sha256(
        json!([
            root,
            scope,
            id,
            asset["mediaRevision"],
            asset["byteCount"],
            ext,
            edge,
            seek
        ])
        .to_string()
        .as_bytes(),
    );
    let dir = work_dir(ctx, "native-thumbnails-v1")?;
    let target = dir.join(format!("{key}.thumb"));
    let cached = || -> Option<Vec<u8>> {
        if rebuild {
            return None;
        }
        bounded(&target, 4 * MIB).ok().filter(|b| {
            if waveform {
                b.starts_with(b"\x89PNG")
            } else {
                b.starts_with(&[255, 216])
            }
        })
    };
    if let Some(data) = cached() {
        return Ok((data, mime));
    }
    if !rebuild && !waveform && edge == 640 && seek.is_none() {
        if let Some(p) = preview {
            if let Ok(data) = bounded(&p, 4 * MIB) {
                let shared = if data.starts_with(&[255, 216]) {
                    Some("image/jpeg")
                } else if data.starts_with(b"\x89PNG") {
                    Some("image/png")
                } else if data.get(8..12) == Some(b"WEBP") {
                    Some("image/webp")
                } else {
                    None
                };
                if let Some(shared) = shared {
                    return Ok((data, shared));
                }
            }
        }
    }
    if !matches!(kind, "image" | "video" | "audio") && ext != "livp" {
        return Err(UNAVAILABLE.into());
    }
    let _guard = slot(&key, poster)?;
    if let Some(data) = cached() {
        return Ok((data, mime));
    }
    let mut source = if import.is_some() {
        root
    } else {
        ctx.library()?.original(scope, id)?
    };
    let mut temp = None;
    if ext == "livp" {
        let (suffix, part) = live(&source, false)?;
        let mut file = tempfile::Builder::new()
            .suffix(&format!(".{suffix}"))
            .tempfile_in(&dir)
            .map_err(|_| WRITE_ERROR)?;
        file.write_all(&part).map_err(|_| WRITE_ERROR)?;
        source = file.path().to_owned();
        temp = Some(file);
    }
    let filesize = source.symlink_metadata().map_err(|_| UNAVAILABLE)?;
    let limit = match kind {
        "audio" => 256 * MIB,
        "video" => 32 * 1024 * MIB,
        _ => 64 * MIB,
    };
    if !filesize.is_file() || filesize.len() > limit || (waveform && n(&asset["duration"]) > 7200.)
    {
        return Err(UNAVAILABLE.into());
    }
    let bytes = generate(
        ctx,
        &source,
        if ext == "livp" { "image" } else { kind },
        edge,
        seek,
        &|| cancelled(poster) || ctx.stopped(),
    )
    .map_err(|e| {
        if cancelled(poster) {
            CANCELLED.into()
        } else {
            e
        }
    })?;
    drop(temp);
    if seek.is_none() && !cancelled(poster) {
        if edge == 640 && import.is_none() && poster.is_some() {
            super::projects::offer(ctx, scope, id, &bytes)
        }
        if let Ok(mut file) = NamedTempFile::new_in(&dir) {
            if file.write_all(&bytes).is_ok() {
                let _ = file.persist(&target);
            }
        }
        cache_prune(&dir);
    }
    Ok((bytes, mime))
}
#[allow(dead_code)]
pub fn serve(
    ctx: &Context,
    path: &str,
    range: Option<&str>,
    head: bool,
    seek: Option<u32>,
) -> MediaResponse {
    serve_poster(ctx, path, range, head, seek, None)
}
pub fn serve_poster(
    ctx: &Context,
    path: &str,
    range: Option<&str>,
    head: bool,
    seek: Option<u32>,
    poster: Option<(&str, &str)>,
) -> MediaResponse {
    let missing = StatusCode::NOT_FOUND;
    let parts = path
        .strip_prefix('/')
        .ok_or(missing)?
        .split('/')
        .collect::<Vec<_>>();
    let [role, r, id] = parts.as_slice() else {
        return Err(missing);
    };
    let (role, r, id) = (*role, *r, *id);
    if role == "trim-preview" {
        let job = get(ctx, "trim");
        if s(&job["sessionId"]) != r || id != "0".repeat(64) || job["preview"] != true {
            return Err(missing);
        }
        return stream(
            unique_file(
                Path::new(s(&job["directory"]))
                    .join("preview.webm")
                    .as_path(),
            )
            .map_err(|_| missing)?,
            "video/webm",
            range,
            head,
        );
    }
    if role == "import-thumbnail" {
        let item = get(ctx, &format!("import-thumbnail:{r}:{id}"));
        let (key, info) = if let Some(asset_id) = item.as_str() {
            (asset_id, None)
        } else if item.is_object() {
            (id, Some(&item))
        } else {
            return Err(missing);
        };
        let (bytes, mime) =
            poster_bytes(ctx, r, key, None, 640, poster, false, info).map_err(|_| missing)?;
        return stream(io::Cursor::new(bytes), mime, range, head);
    }
    let asset = ctx
        .library()
        .map_err(|_| missing)?
        .asset(r, id)
        .map_err(|_| missing)?;
    let ext = s(&asset["extension"]);
    let still = matches!(
        role,
        "thumbnail" | "original" | "board-image" | "palette-image"
    );
    if role == "thumbnail" || (still && matches!(ext, "heic" | "heif")) {
        match poster_bytes(
            ctx,
            r,
            id,
            seek,
            if role == "thumbnail" { 640 } else { 1600 },
            poster,
            false,
            None,
        ) {
            Ok((bytes, mime)) => return stream(io::Cursor::new(bytes), mime, range, head),
            Err(error) if error == CANCELLED || seek.is_some() => return Err(missing),
            Err(error) if error == "预览队列繁忙" => {
                return Err(StatusCode::TOO_MANY_REQUESTS)
            }
            _ => {}
        }
    }
    let path = ctx
        .library()
        .map_err(|_| missing)?
        .original(r, id)
        .map_err(|_| missing)?;
    if role == "text-preview" {
        let data = text_preview(&path, &asset).map_err(|_| missing)?;
        return stream(
            io::Cursor::new(data.to_string().into_bytes()),
            "application/json; charset=utf-8",
            range,
            head,
        );
    }
    if ext == "livp" && (still || role == "live-motion") {
        let (ext, data) = live(&path, role == "live-motion").map_err(|_| missing)?;
        if matches!(ext.as_str(), "heic" | "heif") {
            let (bytes, mime) =
                poster_bytes(ctx, r, id, None, 1600, poster, false, None).map_err(|_| missing)?;
            return stream(io::Cursor::new(bytes), mime, range, head);
        }
        return stream(
            io::Cursor::new(data),
            image(&ext).or_else(|| movie(&ext)).ok_or(missing)?,
            range,
            head,
        );
    }
    let mime = match role {
        "video" if asset["kind"] == "video" => movie(ext),
        "pdf-original" if asset["kind"] == "pdf" && ext == "pdf" => Some("application/pdf"),
        "original" => image(ext).or_else(|| movie(ext)).or_else(|| audio(ext)),
        "thumbnail" | "board-image" | "palette-image" | "edit-image" => image(ext),
        _ => None,
    }
    .ok_or(missing)?;
    stream(unique_file(&path).map_err(|_| missing)?, mime, range, head)
}
pub fn handle(ctx: &Context, name: &str, args: &[Value]) -> Res<Value> {
    let first = a(args, 0);
    match name {
        "poster:cancel-requests" => {
            let mut q = QUEUE.0.lock().map_err(|_| UNAVAILABLE)?;
            q.cancelled.retain(|_, v| v.elapsed().as_secs() < 60);
            if q.cancelled.len() > 8192 {
                q.cancelled.clear();
            }
            for item in first.as_array().into_iter().flatten().take(128) {
                let id = s(item);
                if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
                    q.cancelled.insert(id.to_owned(), Instant::now());
                }
            }
            QUEUE.1.notify_all();
            Ok(json!({"ok":true}))
        }
        "poster:regenerate" => {
            let (r, id) = (s(first), s(a(args, 1)));
            if ctx.library()?.asset(r, id)?["kind"] != "video" {
                return Err("请选择视频素材。".into());
            }
            poster_bytes(ctx, r, id, None, 640, None, true, None)?;
            Ok(json!({"ok":true}))
        }
        "asset:reference-info" => {
            let id = s(first);
            let r = s(a(args, 1));
            let c = ctx.library()?;
            let asset = c.asset(r, id)?;
            if asset["kind"] != "image" && asset["extension"] != "livp" {
                return Err("参考窗可打开图片。".into());
            }
            Ok(
                json!({"assetId":id,"registrationId":r,"name":asset["name"],"originalAvailable":asset["available"]==true}),
            )
        }
        "asset:video-metadata" => video::handle(ctx, name, args),
        "asset:save-markers" | "asset:save-markers-name" => board::handle(ctx, name, args),
        _ if name.starts_with("board:") => board::handle(ctx, name, args),
        _ if name.starts_with("video-trim:") => video::handle(ctx, name, args),
        _ if name.starts_with("local-backup:") => backup::handle(ctx, name, args),
        _ => export::handle(ctx, name, args),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn byte_ranges_and_pdf_headers() {
        let data = b"abcdef";
        for (range, want) in [
            ("bytes=4-", "ef"),
            ("bytes=-3", "def"),
            ("bytes=2-3", "cd"),
            ("bytes=3-999", "def"),
        ] {
            let response =
                stream(io::Cursor::new(data), "application/pdf", Some(range), false).unwrap();
            assert_eq!(response.status(), 206);
            assert_eq!(response.body(), want.as_bytes());
            assert_eq!(
                response.headers()["content-security-policy"],
                "sandbox; default-src 'none'"
            );
        }
        for range in [
            "bytes=6-",
            "bytes=5-2",
            "bytes=-0",
            "bytes=1-2,4-6",
            "bytes=+1-",
        ] {
            assert_eq!(
                stream(io::Cursor::new(data), "video/mp4", Some(range), false)
                    .unwrap()
                    .status(),
                416
            );
        }
        let response = stream(io::Cursor::new(data), "video/mp4", Some("bytes=2-4"), true).unwrap();
        assert!(response.body().is_empty());
        assert_eq!(response.headers()["content-length"], "3");
    }
    #[test]
    fn utf16_and_binary() {
        let file = NamedTempFile::new().unwrap();
        let asset = json!({"kind":"document","extension":"txt"});
        fs::write(file.path(), b"\xff\xfe\x2d\x4e").unwrap();
        assert_eq!(text_preview(file.path(), &asset).unwrap()["text"], "中");
        fs::write(file.path(), b"x\0z").unwrap();
        assert_eq!(text_preview(file.path(), &asset).unwrap()["ok"], false);
    }
}

fn exif_swapped(v: &[u8]) -> Option<bool> {
    let v = v.strip_prefix(b"Exif\0\0")?;
    let le = match v.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let word = |i: usize| -> Option<u16> {
        let b = v.get(i..i + 2)?.try_into().ok()?;
        Some(if le {
            u16::from_le_bytes(b)
        } else {
            u16::from_be_bytes(b)
        })
    };
    let bytes = v.get(4..8)?.try_into().ok()?;
    let start = (if le {
        u32::from_le_bytes(bytes)
    } else {
        u32::from_be_bytes(bytes)
    }) as usize;
    for idx in 0..word(start)?.min(512) as usize {
        let i = start + 2 + 12 * idx;
        if word(i)? == 0x112 && word(i + 2)? == 3 {
            return Some((5..=8).contains(&word(i + 8)?));
        }
    }
    None
}
pub(super) fn dimensions(v: &[u8]) -> Option<(u32, u32)> {
    let be = |i| u16::from_be_bytes([v[i], v[i + 1]]) as u32;
    let le = |i| u16::from_le_bytes([v[i], v[i + 1]]) as u32;
    let (w, h) = if v.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") {
        (
            u32::from_be_bytes(v.get(16..20)?.try_into().ok()?),
            u32::from_be_bytes(v.get(20..24)?.try_into().ok()?),
        )
    } else if v.len() >= 10 && (v.starts_with(b"GIF87a") || v.starts_with(b"GIF89a")) {
        (le(6), le(8))
    } else if v.len() >= 30 && v.starts_with(b"RIFF") && v.get(8..12) == Some(b"WEBP") {
        match &v[12..16] {
            b"VP8X" => (
                1 + le(24) + ((v[26] as u32) << 16),
                1 + le(27) + ((v[29] as u32) << 16),
            ),
            b"VP8L" if v[20] == 0x2f => (
                1 + (le(21) & 0x3fff),
                1 + ((le(22) >> 6) + (u32::from(v[24] & 15) << 10)),
            ),
            b"VP8 " if v[23..26] == [0x9d, 0x01, 0x2a] => (le(26) & 0x3fff, le(28) & 0x3fff),
            _ => return None,
        }
    } else if v.len() >= 26 && v.starts_with(b"BM") {
        (
            u32::from_le_bytes(v[18..22].try_into().ok()?),
            i32::from_le_bytes(v[22..26].try_into().ok()?).unsigned_abs(),
        )
    } else if v.starts_with(&[255, 216]) {
        let mut p = 2;
        let mut swap = false;
        loop {
            if v.get(p) != Some(&255) {
                return None;
            }
            while v.get(p) == Some(&255) {
                p += 1
            }
            let code = *v.get(p)?;
            p += 1;
            if p + 2 > v.len() {
                return None;
            }
            let len = be(p) as usize;
            if len < 2 || p + len > v.len() {
                return None;
            }
            if code == 225 {
                swap = exif_swapped(&v[p + 2..p + len]).unwrap_or(swap)
            }
            if matches!(code,192..=195|197..=199|201..=203|205..=207) && len >= 8 {
                let (w, h) = (be(p + 5), be(p + 3));
                break if swap { (h, w) } else { (w, h) };
            }
            p += len;
        }
    } else {
        return None;
    };
    (w > 0 && h > 0 && w <= 100000 && h <= 100000).then_some((w, h))
}
pub(super) fn enrich(c: &Context, p: &Path, meta: &mut Value) {
    if !meta.is_object() || c.stopped() {
        return;
    }
    let ext = Path::new(s(&meta["filename"]))
        .extension()
        .or_else(|| p.extension())
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if ext == "livp" || image(&ext).is_some() || meta["kind"] == "image" {
        let data = if ext == "livp" {
            live(p, false).map(|v| v.1)
        } else {
            unique_file(p).and_then(|f| {
                let mut data = vec![];
                f.take(256 * 1024)
                    .read_to_end(&mut data)
                    .map_err(|_| UNAVAILABLE)?;
                Ok(data)
            })
        };
        if let Some((w, h)) = data.as_deref().ok().and_then(dimensions) {
            meta["width"] = json!(w);
            meta["height"] = json!(h);
            return;
        }
        if ext == "livp" {
            return;
        }
    } else if movie(&ext).is_none()
        && audio(&ext).is_none()
        && !matches!(
            ext.as_str(),
            "heic"
                | "heif"
                | "mkv"
                | "avi"
                | "mts"
                | "m2ts"
                | "ts"
                | "wmv"
                | "flv"
                | "mpeg"
                | "mpg"
                | "3gp"
                | "tiff"
                | "tif"
        )
        && !matches!(s(&meta["kind"]), "video" | "audio")
    {
        return;
    }
    if let Ok(info) = video::probe(c, p) {
        for key in ["width", "height", "duration"] {
            if n(&info[key]) > 0. {
                meta[key] = info[key].clone();
            }
        }
    }
}
pub(super) fn shared_thumbnail(ctx: &Context, registration: &str, id: &str) -> Res<Vec<u8>> {
    let (data, mime) = poster_bytes(ctx, registration, id, None, 640, None, false, None)?;
    if mime != "image/jpeg" {
        return Err(UNAVAILABLE.into());
    }
    Ok(data)
}

#[cfg(test)]
#[test]
fn waveform_and_audio_probe() {
    if std::env::var_os("JIANCANG_TEST_FFMPEG").is_none() {
        return;
    }
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap();
    let ctx = Context::open(&root.join("app"), &root.join("profile"), false, None).unwrap();
    let path = root.join("test.wav");
    let mut cmd = tool(&ctx, "ffmpeg").unwrap();
    cmd.args([
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        "-ac",
        "2",
    ])
    .arg(&path);
    run_tool(cmd, 10, MIB, || false).unwrap();
    let data = generate(&ctx, &path, "audio", 640, None, &|| false).unwrap();
    assert_eq!(dimensions(&data), Some((640, 320)));
    let mut metadata = json!({});
    enrich(&ctx, &path, &mut metadata);
    assert!((n(&metadata["duration"]) - 1.).abs() < 0.01);
}
