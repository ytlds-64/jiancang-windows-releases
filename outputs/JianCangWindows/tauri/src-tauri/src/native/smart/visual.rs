use super::*;
use std::process::{Command, Stdio};

const INDEX: &str = "visual-rust-v1";
const STATUS: &str = "visual-progress";
fn key(r: &V) -> String {
    format!("{}:{}", ident(r), s(&r["revision"]))
}
pub(super) fn cached(ctx: &Context, r: &V) -> Option<V> {
    let v = saved(ctx, INDEX, &key(r))?;
    (v["assetId"] == id(r) && v["registrationId"] == reg(r) && v["revision"] == r["revision"])
        .then_some(v)
}
fn palette(colors: &V, format: &str) -> Res {
    let colors = list(colors);
    if colors.is_empty() || colors.len() > 5 || !colors.iter().all(|x| valid_hex(s(x))) {
        return Err("没有可复制的色值。".into());
    }
    if format == "hex" {
        return Ok(
            json!({"ok":true,"text":colors.iter().map(|x|s(x).to_uppercase()).collect::<Vec<_>>().join("\n")}),
        );
    }
    if format != "png" {
        return Err("色板格式不支持。".into());
    }
    let mut buf = Vec::new();
    let line = colors
        .iter()
        .flat_map(|x| rgb(x).unwrap().repeat(128))
        .collect::<Vec<_>>();
    {
        let mut enc = png::Encoder::new(&mut buf, 128 * colors.len() as u32, 80);
        enc.set_color(png::ColorType::Rgb);
        enc.write_header()
            .map_err(|_| "色板编码失败")?
            .write_image_data(&line.repeat(80))
            .map_err(|_| "色板编码失败")?;
    }
    Ok(json!({"ok":true,"png":B64.encode(buf)}))
}
pub(super) fn rgb(v: &V) -> Option<[u8; 3]> {
    let x = s(v);
    if !valid_hex(x) {
        return None;
    }
    let b = u32::from_str_radix(&x[1..], 16).ok()?.to_be_bytes();
    Some([b[1], b[2], b[3]])
}
fn bucket(r: f64, g: f64, b: f64) -> u32 {
    let hi = r.max(g.max(b));
    let lo = r.min(g.min(b));
    let light = (hi + lo) / 510.;
    let d = hi - lo;
    if d < 17.
        || !(0.10..=0.91).contains(&light)
        || d / (255. * (1. - (light * 2. - 1.).abs())) < 0.16
    {
        return ((light * 5.) as u32).min(4);
    }
    let h = if hi == r {
        (g - b) / d
    } else if hi == g {
        (b - r) / d + 2.
    } else {
        (r - g) / d + 4.
    };
    5 + ((h * 2. + 12.).round() as u32 % 12) * 3 + ((light * 3.) as u32).min(2)
}
fn hash(grid: &[f64; 1024]) -> String {
    static WAVES: std::sync::OnceLock<[[f64; 32]; 8]> = std::sync::OnceLock::new();
    let waves = WAVES.get_or_init(|| {
        std::array::from_fn(|k| {
            std::array::from_fn(|x| {
                (std::f64::consts::PI * (x as f64 + 0.5) * k as f64 / 32.).cos()
            })
        })
    });
    let mut h = [[0.; 8]; 32];
    for y in 0..32 {
        for k in 0..8 {
            h[y][k] = (0..32).map(|x| grid[y * 32 + x] * waves[k][x]).sum::<f64>();
        }
    }
    let values: [f64; 63] = std::array::from_fn(|i| {
        let v = (i + 1) / 8;
        let u = (i + 1) % 8;
        let c = (0..32).map(|y| h[y][u] * waves[v][y]).sum::<f64>();
        if c.abs() < 0.00001 {
            0.
        } else {
            c
        }
    });
    let mut sorted = values;
    sorted.sort_unstable_by(f64::total_cmp);
    let bits = values
        .iter()
        .fold(0u64, |b, &c| (b << 1) | u64::from(c > sorted[31]));
    format!("{bits:016x}")
}
fn analyse(buf: &[u8], max: u32) -> Res {
    let err = "图片分析尺寸或格式无效。";
    if buf.len() > 16 * 1024 * 1024 {
        return Err(err.into());
    }
    let mut d = png::Decoder::new(buf);
    d.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = d.read_info().map_err(|_| err)?;
    let (w, h) = reader.info().size();
    if w == 0 || h == 0 || w > max || h > max {
        return Err(err.into());
    }
    let (w, h) = (w as usize, h as usize);
    let mut raw = vec![0; reader.output_buffer_size()];
    let out = reader.next_frame(&mut raw).map_err(|_| err)?;
    if out.width as usize != w || out.height as usize != h {
        return Err(err.into());
    }
    let px = |x: usize, y: usize| {
        let p = &raw[(y * w + x) * out.color_type.samples()..];
        let [r, g, b, a] = match out.color_type {
            png::ColorType::Rgba => [p[0], p[1], p[2], p[3]],
            png::ColorType::Rgb => [p[0], p[1], p[2], 255],
            png::ColorType::GrayscaleAlpha => [p[0], p[0], p[0], p[1]],
            _ => [p[0], p[0], p[0], 255],
        };
        let (r, g, b, a) = (r as f64, g as f64, b as f64, a as f64 / 255.);
        (
            r,
            g,
            b,
            a,
            (r * 0.2126 + g * 0.7152 + b * 0.0722) * a + 240. * (1. - a),
        )
    };
    let mut grid = [0.; 1024];
    let mut cnt = [0u32; 1024];
    // 5 neutral bins and 12 hues × 3 lightness levels. An index into
    // encounter order preserves stable palette tie-breaking with O(1) lookup.
    let mut slots = [usize::MAX; 41];
    let mut colors: Vec<[f64; 4]> = Vec::with_capacity(slots.len());
    let stride = ((w * h) as f64 / 131072.).sqrt().ceil() as usize;
    for y in (0..h).step_by(stride) {
        for x in (0..w).step_by(stride) {
            let (r, g, b, a, luma) = px(x, y);
            let c = (y * 32 / h) * 32 + x * 32 / w;
            grid[c] += luma;
            cnt[c] += 1;
            if a < 24. / 255. {
                continue;
            }
            let slot = &mut slots[bucket(r, g, b) as usize];
            if *slot == usize::MAX {
                *slot = colors.len();
                colors.push([0.; 4]);
            }
            let c = &mut colors[*slot];
            c[0] += a;
            c[1] += r * a;
            c[2] += g * a;
            c[3] += b * a;
        }
    }
    colors.sort_by(|a, b| b[0].total_cmp(&a[0]));
    let total: f64 = colors.iter().map(|c| c[0]).sum();
    let weights = colors
        .iter()
        .take(5)
        .map(|c| c[0] / total)
        .collect::<Vec<_>>();
    let palette = colors
        .iter()
        .map(|c| {
            format!(
                "#{:02x}{:02x}{:02x}",
                (c[1] / c[0]).round() as u8,
                (c[2] / c[0]).round() as u8,
                (c[3] / c[0]).round() as u8
            )
        })
        .collect::<Vec<_>>();
    let tail = colors
        .iter()
        .zip(&palette)
        .skip(5)
        .map(|(c, hex)| json!([hex, c[0] / total]))
        .collect::<Vec<_>>();
    let palette = &palette[..palette.len().min(5)];
    let (mut low, mut high) = (255f64, 0f64);
    for i in 0..1024 {
        grid[i] = if cnt[i] > 0 {
            grid[i] / cnt[i] as f64
        } else {
            px((i % 32 * 2 + 1) * w / 64, (i / 32 * 2 + 1) * h / 64).4
        };
        low = low.min(grid[i]);
        high = high.max(grid[i]);
    }
    let mut regions = [0u32; 16];
    for (i, value) in grid.iter().enumerate() {
        regions[i / 256 * 4 + (i % 32) / 8] += value.round() as u32;
    }
    let regions = regions.map(|n| n / 64);
    Ok(
        json!({"regions":regions,"palette":palette,"paletteWeights":weights,"colorTail":tail,"primaryColor":palette.first(),"flat":high-low<12.,"visualHash":hash(&grid),"previewHash":sha256(buf),"aspect":w as f64/h as f64,"ocrStatus":"none","text":""}),
    )
}
fn run(ctx: &Context, input: &Path, side: u32, at: Option<f64>) -> Res<Vec<u8>> {
    let ff = ctx.root.join("vendor/media/bin/ffmpeg.exe");
    #[cfg(not(windows))]
    let ff = std::env::var_os("JIANCANG_FFMPEG_PATH")
        .map(PathBuf::from)
        .unwrap_or(ff);
    let dir = tempfile::tempdir_in(&ctx.profile).map_err(|_| "临时目录不可用")?;
    let target = dir.path().join("frame.png");
    let mut cmd = Command::new(ff);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args([
        "-loglevel",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-max_alloc",
        "134217728",
        "-probesize",
        "8000000",
        "-max_streams",
        "16",
        "-threads",
        "1",
    ]);
    if let Some(t) = at {
        cmd.args([
            "-format_whitelist",
            "mov,avi,mpeg,mpegts,matroska,webm,asf,flv,ogg",
            "-ss",
            &format!("{t:.3}"),
        ]);
    } else {
        cmd.args([
            "-format_whitelist",
            "image2,mov,heif,jpeg_pipe,png_pipe,webp_pipe,webp_anim,bmp_pipe,tiff_pipe,gif,mjpeg",
        ]);
    }
    let mut child = cmd
        .arg("-i")
        .arg(input)
        .args([
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            &format!(
                "scale='min(iw,{side})':'min(ih,{side})':force_original_aspect_ratio=decrease"
            ),
            "-frames:v",
            "1",
            "-c:v",
            "png",
            "-pix_fmt",
            "rgba",
            "-threads",
            "1",
            "-update",
            "1",
        ])
        .arg(&target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "缺少本机图片解码组件。")?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(exit)) => {
                if !exit.success() {
                    return Err("本机无法解码这张图片。".into());
                }
                break;
            }
            Ok(None) if !ctx.stopped() && started.elapsed() < Duration::from_secs(20) => {
                std::thread::sleep(Duration::from_millis(10))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("图片解码超时。".into());
            }
        }
    }
    if !fs::metadata(&target).is_ok_and(|m| m.len() > 0 && m.len() <= 16 * 1024 * 1024) {
        return Err("图片无法解码。".into());
    }
    fs::read(target).map_err(|_| "图片解码失败。".into())
}
pub(super) fn png(ctx: &Context, r: &V, side: u32) -> Res<Vec<u8>> {
    let a = current(ctx, r)?;
    if !image(&a) {
        return Err("请选择图片。".into());
    }
    let (orig, thumb) = {
        let c = ctx.library()?;
        (
            c.original(reg(r), id(r)).ok(),
            c.thumbnail(reg(r), id(r)).ok(),
        )
    };
    for source in orig.iter().chain(thumb.iter()) {
        if !source.metadata().is_ok_and(|v| v.len() <= 64 * 1024 * 1024) {
            continue;
        }
        // Stage one contained image, never pass user paths containing image2 patterns to FFmpeg.
        let dir = tempfile::tempdir_in(&ctx.profile).map_err(|_| "分析目录不可用")?;
        let mut input = dir.path().join("image.img");
        let mut content = Vec::new();
        let file = match fs::File::open(source) {
            Ok(f) => f,
            Err(_) => continue,
        };
        if a["extension"] == "livp" && Some(source) == orig.as_ref() {
            let Ok(mut zip) = zip::ZipArchive::new(file) else {
                continue;
            };
            for i in 0..zip.len().min(64) {
                let Ok(part) = zip.by_index(i) else { continue };
                let ext = Path::new(part.name())
                    .extension()
                    .and_then(|x| x.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if matches!(
                    ext.as_str(),
                    "jpg" | "jpeg" | "png" | "heic" | "heif" | "webp"
                ) && part.size() <= 64 * 1024 * 1024
                {
                    input.set_extension(ext);
                    if part
                        .take(64 * 1024 * 1024 + 1)
                        .read_to_end(&mut content)
                        .is_ok()
                    {
                        break;
                    }
                    content.clear();
                }
            }
        } else {
            if let Some(ext) = source
                .extension()
                .and_then(|v| v.to_str())
                .filter(|v| v.len() <= 8 && v.bytes().all(|c| c.is_ascii_alphanumeric()))
            {
                input.set_extension(ext);
            }
            if file
                .take(64 * 1024 * 1024 + 1)
                .read_to_end(&mut content)
                .is_err()
            {
                continue;
            }
        }
        if content.is_empty() || content.len() > 64 * 1024 * 1024 {
            continue;
        }
        fs::write(&input, content).map_err(|_| "无法暂存分析图片")?;
        if let Ok(bytes) = run(ctx, &input, side, None) {
            current(ctx, r)?;
            return Ok(bytes);
        }
    }
    Err("无法生成分析缩略图，请检查原件是否可用。".into())
}

#[cfg(windows)]
fn ocr(bytes: &[u8]) -> Res<String> {
    use windows::{
        Graphics::Imaging::BitmapDecoder,
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
        Win32::System::Com::*,
    };
    let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };
    let result = (|| -> windows::core::Result<String> {
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::new()?;
        writer.WriteBytes(bytes)?;
        stream.WriteAsync(&writer.DetachBuffer()?)?.get()?;
        stream.Seek(0)?;
        let image = BitmapDecoder::CreateAsync(&stream)?
            .get()?
            .GetSoftwareBitmapAsync()?
            .get()?;
        let text = OcrEngine::TryCreateFromUserProfileLanguages()?
            .RecognizeAsync(&image)?
            .get()?
            .Text()?
            .to_string();
        Ok(text.nfkc().take(8192).collect())
    })();
    if initialized {
        unsafe { CoUninitialize() }
    }
    result.map_err(|_| "Windows OCR 不可用，请安装系统语言识别包。".to_string())
}
#[cfg(not(windows))]
fn ocr(_: &[u8]) -> Res<String> {
    Err("Windows OCR 仅适用于 Windows。".into())
}
pub(super) fn index(ctx: &Context, r: &V, want_ocr: bool, retry: bool) -> Res {
    let a = current(ctx, r)?;
    let prior = cached(ctx, r);
    let mut row = match prior {
        Some(v)
            if v["paletteWeights"].is_array() || (!retry && v["analysisStatus"] == "failed") =>
        {
            v
        }
        _ => {
            let mut v = match png(ctx, r, 256).and_then(|bytes| analyse(&bytes, 256)) {
                Ok(v) => v,
                Err(e) => {
                    // A previous version may have cached OCR for a now-offline
                    // original. Never replace that useful record with a failure.
                    if prior
                        .as_ref()
                        .is_some_and(|v| v["analysisStatus"] != "failed")
                    {
                        return Err(e);
                    }
                    let _ = save(
                        ctx,
                        INDEX,
                        &key(r),
                        &json!({"assetId":id(r),"registrationId":reg(r),"revision":r["revision"],"analysisStatus":"failed"}),
                    );
                    return Err(e);
                }
            };
            if let Some(old) = prior.filter(|v| v["ocrStatus"] == "done") {
                v["ocrStatus"] = json!("done");
                v["text"] = old["text"].clone();
            }
            v["assetId"] = json!(id(r));
            v["registrationId"] = json!(reg(r));
            v["revision"] = r["revision"].clone();
            if ctx.library()?.entry(reg(r))?["kind"] == "jiancang" {
                v["contentHash"] = a["id"].clone()
            }
            v
        }
    };
    if row["analysisStatus"] == "failed" {
        return Err("原图暂不可读。".into());
    }
    if want_ocr && row["ocrStatus"] != "done" {
        match png(ctx, r, 1400).and_then(|bytes| ocr(&bytes)) {
            Ok(text) => {
                row["text"] = json!(text);
                row["ocrStatus"] = json!("done");
            }
            Err(_) => row["ocrStatus"] = json!("failed"),
        }
    }
    save(ctx, INDEX, &key(r), &row)?;
    Ok(row)
}
fn start(ctx: &Context, refs: &V, ocr: bool, retry: bool) -> Res {
    let old = get(ctx, STATUS);
    if old["status"] == "running" {
        return Ok(old);
    }
    let mut seen = HashSet::new();
    let items = list(refs)
        .iter()
        .filter(|r| seen.insert(ident(r)) && current(ctx, r).is_ok_and(|a| image(&a)))
        .cloned()
        .collect::<Vec<_>>();
    if items.is_empty() || items.len() > 10000 {
        return Err("请先选择 1 至 10,000 份可分析的图片。".into());
    }
    let mut job = json!({"jobId":uuid(),"status":"running","ocr":ocr,"processed":0,"indexed":0,"skipped":0,"failed":0,"ocrFailed":0,"total":items.len()});
    begin(ctx, STATUS, &job)?;
    let result = job.clone();
    let ctx = ctx.clone();
    std::thread::spawn(move || {
        for r in items {
            if !active(&ctx, STATUS, &job) {
                return;
            }
            let prev = cached(&ctx, &r);
            if prev.as_ref().is_some_and(|v| {
                (v["analysisStatus"] == "failed" && !retry)
                    || (v["analysisStatus"] != "failed"
                        && v["paletteWeights"].is_array()
                        && (!ocr
                            || v["ocrStatus"] == "done"
                            || (!retry && v["ocrStatus"] == "failed")))
            }) {
                inc(&mut job, "skipped")
            } else {
                match index(&ctx, &r, ocr, retry) {
                    Ok(v) => {
                        inc(&mut job, "indexed");
                        if v["ocrStatus"] == "failed" {
                            inc(&mut job, "ocrFailed")
                        }
                    }
                    Err(_) => inc(&mut job, "failed"),
                }
            }
            inc(&mut job, "processed");
            if !publish(&ctx, STATUS, &job) {
                return;
            }
        }
        job["status"] = json!("completed");
        publish(&ctx, STATUS, &job);
    });
    Ok(result)
}
// A finished index may still be sampled ("partial"). Keep incomplete work
// separate so an earlier client cannot mistake a paused batch for a result.
const SCENE_PROGRESS: &str = "video-shot-progress-v1";
#[derive(serde::Serialize, serde::Deserialize)]
struct SceneProgress {
    shots: Vec<super::super::media::scenes::Shot>,
    next: usize,
    frames: Vec<V>,
    partial: bool,
}

fn scene_progress(ctx: &Context, key: &str) -> Option<SceneProgress> {
    let state: SceneProgress = serde_json::from_value(saved(ctx, SCENE_PROGRESS, key)?).ok()?;
    (state.shots.len() <= 24
        && state.next > 0
        && state.next < state.shots.len()
        && state.frames.len() <= state.next
        && state.shots.iter().all(|s| 0. <= s.start && s.start <= s.seconds && s.seconds <= s.end))
        .then_some(state)
}

fn video_frames(
    ctx: &Context,
    path: &Path,
    duration: Option<f64>,
    detailed: bool,
    checkpoint: Option<&str>,
) -> Res {
    let prior = checkpoint.and_then(|k| scene_progress(ctx, k));
    let mut progress = if let Some(saved) = prior {
        saved
    } else {
        let (shots, partial) = super::super::media::scenes::sample(ctx, path, duration, detailed)?;
        SceneProgress { shots, partial, next: 0, frames: vec![] }
    };
    let resumed = progress.next;
    let began = Instant::now();
    while progress.next < progress.shots.len() {
        if ctx.stopped() {
            return Err("任务已取消。".into());
        }
        // Return to the UI between pairs so pause, cancel and window close
        // can stop work inside one long movie as well as between movies.
        if let Some(k) = checkpoint {
            if progress.next - resumed >= 2 {
                save(ctx, SCENE_PROGRESS, k, &json!(&progress))?;
                return Ok(json!({"pending":true,"cursor":progress.next,"total":progress.shots.len(),"resumed":resumed}));
            }
        } else if began.elapsed() > Duration::from_secs(if detailed { 90 } else { 45 }) {
            progress.partial = true;
            break;
        }
        let shot = &progress.shots[progress.next];
        progress.next += 1;
        let Ok(bytes) = run(ctx, path, 1080, Some(shot.seconds)) else {
            progress.partial = true;
            continue;
        };
        let Ok(mut frame) = analyse(&bytes, 1080) else {
            progress.partial = true;
            continue;
        };
        if let Ok(text) = ocr(&bytes) {
            frame["text"] = json!(text.chars().take(2048).collect::<String>());
            frame["ocrStatus"] = json!("done");
        } else {
            frame["ocrStatus"] = json!("failed");
        }
        frame["seconds"] = json!(shot.seconds);
        frame["start"] = json!(shot.start);
        frame["end"] = json!(shot.end);
        progress.frames.push(frame);
    }
    if progress.frames.is_empty() {
        return Err("没有可解码的画面，请检查视频原件。".into());
    }
    let text = progress.frames.iter().filter_map(|f| f["text"].as_str()).collect::<Vec<_>>().join("\n");
    Ok(json!({"text":text,"cached":false,"partial":progress.partial,"frames":progress.frames,"resumed":resumed}))
}

fn video(ctx: &Context, r: &V) -> Res {
    const VIDEO: &str = "video-shots-rust-v2";
    let a = current(ctx, r)?;
    let live = a["extension"] == "livp";
    if a["kind"] != "video" && !live {
        return Err("请选择视频或实况。".into());
    }
    let detailed = r["detailed"] == true;
    let k = if detailed {
        format!("detailed:{}", key(r))
    } else {
        key(r)
    };
    if let Some(mut res) = saved(ctx, VIDEO, &k).filter(|v| !list(&v["frames"]).is_empty()) {
        res["cached"] = json!(true);
        return Ok(res);
    }
    let path = ctx.library()?.original(reg(r), id(r))?;
    let result = if live {
        // Reuse playback's validated pair reader. Never extract archive paths.
        let (_, motion) = super::super::media::live(&path, true)?;
        let mut file = tempfile::Builder::new()
            .suffix(".mov")
            .tempfile()
            .map_err(|_| "无法临时读取实况。")?;
        file.write_all(&motion).map_err(|_| "无法临时读取实况。")?;
        drop(motion);
        video_frames(ctx, file.path(), None, detailed, None)?
    } else {
        let checkpoint = (r["step"] == true).then_some(k.as_str());
        video_frames(ctx, &path, a["duration"].as_f64(), detailed, checkpoint)?
    };
    current(ctx, r)?;
    if result["pending"] == true {
        return Ok(result);
    }
    save(ctx, VIDEO, &k, &result)?;
    if let Ok(file) = cache_path(ctx, SCENE_PROGRESS, &k) {
        let _ = fs::remove_file(file);
    }
    Ok(result)
}
fn similar(ctx: &Context, source: &V, refs: &V, exact_only: bool) -> Res {
    let preview = source["previewPNG"].is_string();
    let seed = if preview {
        let b = s(&source["previewPNG"]);
        if b.len() > 400000 {
            return Err("参考图预览无效。".into());
        }
        analyse(&B64.decode(b).map_err(|_| "预览图无效")?, 256)?
    } else {
        current(ctx, source)?;
        match cached(ctx, source) {
            Some(v) if v["visualHash"].is_string() => v,
            _ => return Ok(json!([])),
        }
    };
    let mut out = vec![];
    for r in list(refs) {
        if ident(r) == ident(source) || current(ctx, r).is_err() {
            continue;
        }
        let Some(row) = cached(ctx, r) else { continue };
        let (Ok(a), Ok(b)) = (
            u64::from_str_radix(s(&seed["visualHash"]), 16),
            u64::from_str_radix(s(&row["visualHash"]), 16),
        ) else {
            continue;
        };
        let dist = (a ^ b).count_ones();
        let color = match (rgb(&seed["primaryColor"]), rgb(&row["primaryColor"])) {
            (Some(x), Some(y)) => x
                .iter()
                .zip(y)
                .map(|(a, b)| (*a as f64 - b as f64).powi(2))
                .sum::<f64>()
                .sqrt(),
            (None, None) => 0.,
            _ => 255.,
        };
        let delta = (seed["aspect"].as_f64().unwrap_or(1.) / row["aspect"].as_f64().unwrap_or(1.))
            .ln()
            .abs();
        let exact = seed["contentHash"].is_string() && seed["contentHash"] == row["contentHash"];
        let same = seed["previewHash"] == row["previewHash"];
        if !exact
            && !same
            && (exact_only
                || dist > if preview { 20 } else { 12 }
                || delta > 0.5
                || seed["flat"] != row["flat"]
                || (seed["flat"] == true && color > 42.))
        {
            continue;
        }
        let score = if exact {
            1.
        } else if same {
            0.999
        } else {
            (1. - (dist as f64 / 64. + color / 1400. + delta / 8.)).max(0.)
        };
        out.push(json!({"registrationId":reg(r),"assetId":id(r),"revision":r["revision"],"distance":dist,"score":score,"exact":exact,"samePreview":same}));
    }
    out.sort_by(|a, b| {
        b["score"]
            .as_f64()
            .partial_cmp(&a["score"].as_f64())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out.truncate(200);
    Ok(json!(out))
}
// Compact in-memory rows from visual:lookup. No disk reads, OCR text or
// paths cross the bridge during ranking. Keep each request bounded so a
// new query only has to wait for the current chunk.
struct Sample {
    palette: Vec<([f64; 3], f64)>,
    regions: [u8; 16],
    hash: u64,
}

impl Sample {
    fn read(v: &V) -> Option<Self> {
        let mut regions = [0; 16];
        if list(&v[1]).len() != 16 || !(1..=64).contains(&list(&v[2]).len()) {
            return None;
        }
        for (i, x) in list(&v[1]).iter().enumerate() {
            regions[i] = u8::try_from(x.as_u64()?).ok()?;
        }
        let mut palette = Vec::new();
        for row in list(&v[2]) {
            let mut color = [0.; 3];
            for (i, c) in color.iter_mut().enumerate() {
                *c = u8::try_from(row[i].as_u64()?).ok()? as f64;
            }
            palette.push((color, row[3].as_f64()?.clamp(0., 1.)));
        }
        Some(Self {
            palette,
            regions,
            hash: u64::from_str_radix(s(&v[0]), 16).ok()?,
        })
    }

    fn covered(&self, other: &Self) -> f64 {
        let mut result = 0.;
        for (a, part) in &self.palette {
            let mut amount = 0.;
            for (b, weight) in &other.palette {
                let d = (a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2);
                if d < 18000. {
                    amount += weight * (-d / 1800.).exp();
                }
                if amount >= *part {
                    break;
                }
            }
            result += amount.min(*part);
        }
        result
    }

    // Exposure-normalized 4×4 layout, including mirrored framing.
    // Same acceptance criteria as ui/smart-curation.js.
    fn layout_evidence(&self, other: &Self, mirror: bool) -> f64 {
        let flip = if mirror { 3 } else { 0 };
        let (mut x, mut y, mut xx, mut yy, mut xy) = (0., 0., 0., 0., 0.);
        for i in 0..16 {
            let l = f64::from(self.regions[i]);
            let r = f64::from(other.regions[i ^ flip]);
            x += l;
            y += r;
            xx += l * l;
            yy += r * r;
            xy += l * r;
        }
        let vx = 16. * xx - x * x;
        let vy = 16. * yy - y * y;
        if vx < 36864. || vy < 36864. {
            return 0.;
        }
        let correlation = (16. * xy - x * y) / (vx * vy).sqrt();
        if correlation < 0.8 {
            return correlation;
        }
        let offset = (x - y) / 16.;
        if offset.abs() > 40. {
            return 0.;
        }
        let aligned = (0_usize..16)
            .filter(|&i| {
                (f64::from(self.regions[i]) - f64::from(other.regions[i ^ flip]) - offset).abs()
                    <= 17.
            })
            .count();
        if aligned >= 11 { correlation } else { 0. }
    }

    fn score(&self, other: &Self, series: bool) -> f64 {
        let d = (self.hash ^ other.hash).count_ones();
        let layout = 1.
            - self
                .regions
                .iter()
                .zip(other.regions)
                .map(|(a, b)| a.abs_diff(b) as f64)
                .sum::<f64>()
                / 4080.;
        let palette = (self.covered(other) + other.covered(self)) * 0.5;
        let value = (0.64 * palette + 0.20 * layout + 0.16 * (1. - f64::from(d) / 64.)).min(0.99);
        if d <= 6 && layout >= 0.88 && palette > 0.33 {
            return value.max(0.86);
        }
        if value >= 0.77 {
            return value;
        }
        if palette < 0.40 || value < 0.48 {
            return 0.;
        }
        let structure = self.layout_evidence(other, false);
        let reversed = d <= 38 && palette >= 0.48 && self.layout_evidence(other, true) >= 0.86;
        if !series && value >= 0.69 {
            return if d >= 24 && structure < -0.15 && !reversed { 0. } else { value };
        }
        if palette >= 0.54 && layout >= 0.84 && d <= 34
            && value >= (if series { 0.59 } else { 0.62 })
            && self.regions.iter().zip(other.regions).filter(|(a, b)| a.abs_diff(*b) <= 15).take(8).count() == 8
            && [self, other].iter().all(|sample| sample.palette.iter().filter(|(_, w)| *w >= 0.08).take(3).count() == 3)
        {
            return value;
        }
        if (!series || palette >= 0.54) && ((d <= 26 && structure >= 0.8) || reversed) {
            return value.min(0.68);
        }
        0.
    }
}

// A renderer assigns an opaque key to each immutable, revision-checked
// visual record. Never cache source paths, OCR data or asset metadata here.
// A bounded ring keeps this acceleration disposable (including on reload).
#[derive(Default)]
pub(crate) struct RankCache {
    slots: HashMap<u64, (u64, Sample)>,
    generation: String,
}
impl RankCache {
    fn ranked(&mut self, queries: &V, candidates: &V, options: &V) -> Res {
        let rows = list(candidates);
        let generation = s(&options["generation"]);
        if !(1..=4).contains(&list(queries).len())
            || rows.len() > 1024
            || !(1..=64).contains(&generation.len())
        {
            return Err("请缩小参考图查询范围".into());
        }
        let seeds = list(queries)
            .iter()
            .map(Sample::read)
            .collect::<Option<Vec<_>>>()
            .ok_or("参考图特征无效")?;
        if self.generation != generation {
            self.slots.clear();
            self.generation = generation.into();
        }
        let series = options["series"] == true;
        let all = options["all"] == true;
        let mut matches = Vec::new();
        let mut missing = Vec::new();
        for (index, entry) in rows.iter().enumerate() {
            let key = entry[0].as_u64().ok_or("候选图片索引无效")?;
            let slot = key % 16384;
            if !entry[1].is_null() {
                let Some(row) = Sample::read(&entry[1]) else {
                    missing.push(index);
                    continue;
                };
                self.slots.insert(slot, (key, row));
            }
            let Some((_, row)) = self.slots.get(&slot).filter(|(id, _)| *id == key) else {
                missing.push(index);
                continue;
            };
            let score = seeds
                .iter()
                .map(|q| q.score(row, series))
                .reduce(if all { f64::min } else { f64::max })
                .unwrap_or_default();
            if score > 0. {
                matches.push((index, score));
            }
        }
        // Stable ties follow catalog order. Only positive hits cross the
        // bridge. The renderer resolves the ordinals to IDs for this batch.
        matches.sort_by(|a, b| b.1.total_cmp(&a.1));
        Ok(json!({"ordered":matches,"missing":missing}))
    }
}

#[test]
fn compact_rank_keeps_ties_combination_and_session_boundaries() {
    let red = json!(["0000000000000000", vec![122; 16], [[220, 12, 5, 1.]]]);
    let blue = json!(["0000000000000000", vec![122; 16], [[2, 6, 240, 1.]]]);
    let mut cache = RankCache::default();
    let mut config = json!({"generation":"A"});
    let refs = json!([red, blue]);
    let items = json!([[1, blue], [2, red], [3, red]]);
    let first = cache.ranked(&refs, &items, &config).unwrap();
    assert_eq!(first["ordered"], json!([[0, 0.99], [1, 0.99], [2, 0.99]]));
    let warmed = json!([[1], [2], [3]]);
    assert_eq!(cache.ranked(&refs, &warmed, &config).unwrap(), first);
    config["all"] = json!(true);
    assert_eq!(
        cache.ranked(&refs, &warmed, &config).unwrap()["ordered"],
        json!([])
    );
    cache
        .ranked(&refs, &json!([[16385, red]]), &config)
        .unwrap();
    assert_eq!(
        cache.ranked(&refs, &warmed, &config).unwrap()["missing"],
        json!([0])
    );
    config["generation"] = json!("B");
    assert_eq!(
        cache.ranked(&refs, &warmed, &config).unwrap()["missing"],
        json!([0, 1, 2])
    );
    assert!(cache
        .ranked(&refs, &json!(vec![vec![1]; 1025]), &config)
        .is_err());
}

fn rank_samples(queries: &V, rows: &V, series: bool) -> Res {
    if !(1..=4).contains(&list(queries).len()) || list(rows).len() > 256 {
        return Err("参考图或候选图片数量超限".into());
    }
    let refs: Vec<_> = list(queries).iter().map(Sample::read).collect();
    Ok(V::Array(
        list(rows)
            .iter()
            .map(|row| {
                let Some(item) = Sample::read(row) else {
                    return V::Null;
                };
                V::Array(
                    refs.iter()
                        .map(|q| json!(q.as_ref().map(|seed| seed.score(&item, series))))
                        .collect(),
                )
            })
            .collect(),
    ))
}

#[test]
fn ranking_allows_changed_pose_but_rejects_unrelated_colours() {
    let layout = vec![122; 16];
    let q = json!([["0000000000000000", layout, [[225, 210, 200, 1.0]]]]);
    let shifted = json!(["ffffffff00000000", layout, [[221, 211, 201, 1.0]]]);
    let blue = json!(["0000000000000000", layout, [[2, 6, 240, 1.0]]]);
    let scored = rank_samples(&q, &json!([shifted, blue, null]), false).unwrap();
    assert!(scored[0][0].as_f64().unwrap() > 0.8);
    assert_eq!(scored[1][0], 0.);
    assert!(scored[2].is_null());
    assert!(rank_samples(&q, &json!(vec![0; 257]), false).is_err());
    let reference=json!([["0000000000000000",layout,[[225,210,200,0.32],[10,20,10,0.29],[30,160,180,0.39]]]]);
    let sibling=json!(["ffffffff00000000",layout,[[225,210,200,0.32],[10,20,10,0.29],[190,25,100,0.39]]]);
    let unrelated=json!(["ffffffff00000000",vec![2;16],sibling[2]]);
    let result=rank_samples(&reference,&json!([sibling,unrelated]),false).unwrap();
    let rescued=result[0][0].as_f64().unwrap();
    assert!(rescued>0.62&&rescued<0.69);
    assert_eq!(result[1][0],0.);
}

#[test]
fn exposure_and_mirror_require_nonflat_consistent_structure() {
    let grid = [35, 67, 124, 169, 44, 86, 114, 160, 67, 105, 122, 158, 59, 96, 153, 200];
    let reference = json!([["0000000000000000", grid, [[20,100,180,0.52],[218,60,30,0.48]]]]);
    let changed = json!([[20,100,180,0.52],[80,210,60,0.48]]);
    let mirrored: Vec<_> = (0..16).map(|i| grid[i ^ 3] + 30).collect();
    let shifted = grid.map(|x| x + 30);
    let rows = json!([
        ["0000000000ffffff", shifted, changed],
        ["0000000fffffffff", mirrored, changed],
        ["0000000000ffffff", vec![117;16], changed],
        ["0000000000ffffff", grid.map(|x| x+50), changed]
    ]);
    let result = rank_samples(&reference, &rows, false).unwrap();
    assert!(result[0][0].as_f64().unwrap() > 0.);
    assert!(result[1][0].as_f64().unwrap() > 0.);
    assert_eq!(result[2][0], 0.);
    assert_eq!(result[3][0], 0.);
    let series = rank_samples(&reference, &rows, true).unwrap();
    assert_eq!(series[0][0], 0.);
}

pub(super) fn handle(ctx: &Context, name: &str, args: &[V]) -> Res {
    let (a, b, c) = (arg(args, 0), arg(args, 1), arg(args, 2));
    if matches!(name, "visual:start" | "visual:lookup" | "visual:similar")
        && list(if name == "visual:similar" { b } else { a }).len() > 10000
    {
        return Err("请缩小分析范围。".into());
    }
    match name {
        "visual:copy-color" if valid_hex(s(a)) => Ok(json!({"ok":true,"text":s(a).to_uppercase()})),
        "visual:copy-palette" => palette(a, s(b)),
        "visual:copy-text" => {
            current(ctx, a)?;
            let hit = cached(ctx, a).unwrap_or_default();
            Ok(if !s(&hit["text"]).is_empty() {
                json!({"ok":true,"text":hit["text"]})
            } else {
                json!({"ok":false,"message":"没有可复制的识别文字。"})
            })
        }
        "visual:lookup" => Ok(V::Array(
            list(a)
                .iter()
                .filter(|r| current(ctx, r).is_ok())
                .filter_map(|r| cached(ctx, r))
                .collect(),
        )),
        "visual:start" => start(ctx, a, *b == true, *c != false),
        "visual:cancel" => Ok(cancel(ctx, STATUS, a)),
        "visual:status" => Ok(get(ctx, STATUS)),
        "visual:video-text" => video(ctx, a),
        "visual:similar" if c["ordered"] == true => ctx
            .visual_ranks
            .try_lock()
            .map_err(|_| "检索忙")?
            .ranked(a, b, c),
        "visual:similar" if c["rank"] == true => rank_samples(a, b, c["series"] == true),
        "visual:similar" if c["describe"] == true => {
            let raw = s(&a["previewPNG"]);
            if raw.len() > 400000 {
                return Err("图片过大".into());
            }
            analyse(&B64.decode(raw).map_err(|_| "预览图无效")?, 256)
        }
        "visual:similar" => similar(ctx, a, b, c["exactOnly"] == true),
        _ => Err("图片分析操作无效。".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn solid_and_palette() {
        let png = palette(&json!(["#0077ff"]), "png").unwrap();
        let bytes = B64.decode(s(&png["png"])).unwrap();
        let v = analyse(&bytes, 256).unwrap();
        assert_eq!(v["primaryColor"], "#0077ff");
        assert_eq!(v["visualHash"], "0000000000000000");
        assert_eq!(v["flat"], true);
        assert_eq!(v["regions"].as_array().unwrap().len(), 16);
        assert!(analyse(&bytes, 64).is_err());
    }
    #[test]
    fn proportions_count_visible_pixels_and_preserve_palette_order() {
        let png = palette(&json!(["#ff0000", "#00ff00", "#ff0000", "#0000ff"]), "png").unwrap();
        let bytes = B64.decode(s(&png["png"])).unwrap();
        let v = analyse(&bytes, 512).unwrap();
        assert_eq!(v["palette"], json!(["#ff0000", "#00ff00", "#0000ff"]));
        assert_eq!(v["paletteWeights"], json!([0.5, 0.25, 0.25]));
    }
    #[test]
    fn scene_analysis_keeps_color_when_ocr_is_unavailable() {
        let Some(ffmpeg) = std::env::var_os("JIANCANG_TEST_FFMPEG") else {
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let ctx = Context::open(&root.join("app"), &root.join("profile"), false, None).unwrap();
        let path = root.join("three-shots.mp4");
        let ok = Command::new(ffmpeg)
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=red:s=160x90:r=12:d=2",
                "-f",
                "lavfi",
                "-i",
                "color=blue:s=160x90:r=12:d=2",
                "-f",
                "lavfi",
                "-i",
                "color=yellow:s=160x90:r=12:d=2",
                "-filter_complex",
                "[0:v][1:v][2:v]concat=n=3:v=1:a=0",
                "-c:v",
                "mpeg4",
            ])
            .arg(&path)
            .status()
            .unwrap();
        assert!(ok.success());
        let first = video_frames(&ctx, &path, Some(6.), false, Some("clip:revA")).unwrap();
        assert_eq!(first["cursor"], 2);
        assert!(scene_progress(&ctx, "clip:revB").is_none());
        assert!(scene_progress(&ctx, "detailed:clip:revA").is_none());
        drop(ctx);
        let ctx = Context::open(&root.join("app"), &root.join("profile"), false, None).unwrap();
        let v = video_frames(&ctx, &path, Some(6.), false, Some("clip:revA")).unwrap();
        assert_eq!(v["resumed"], 2);
        let one_shot = video_frames(&ctx, &path, Some(6.), false, None).unwrap();
        assert_eq!(v["frames"], one_shot["frames"]);
        let frames = list(&v["frames"]);
        assert_eq!(frames.len(), 3);
        assert_eq!(frames[1]["seconds"], 3.);
        assert_eq!(frames[1]["paletteWeights"], json!([1.0]));
        assert!(rgb(&frames[1]["primaryColor"]).unwrap()[2] > 245);
        assert!(rgb(&frames[2]["primaryColor"]).unwrap()[0] > 245);
        assert_eq!(frames[2]["start"], 4.);
    }
    #[test]
    fn invalid_colour() {
        assert!(palette(&json!(["#123"]), "png").is_err());
        assert!(palette(&json!(["#110033"]), "bad").is_err());
        assert!(analyse(&[1u8; 10], 256).is_err());
    }
}
