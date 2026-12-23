use super::*;
const INVALID: &str = "裁剪范围或输出选项已变化，请重新确认。";
const NOT_VIDEO: &str = "请选择可读取的视频素材。";
const UNSUPPORTED: &str = "无法编码此视频格式。";
fn cancelled(ctx: &Context) -> bool {
    ctx.stopped() || get(ctx, "trim-cancel") == true
}
fn status(ctx: &Context, id: &str, phase: &str, fraction: f64) {
    put(
        ctx,
        "trim-progress",
        json!({"sessionId":id,"phase":phase,"progress":fraction}),
    );
}
pub(super) fn probe(ctx: &Context, path: &Path) -> Res<Value> {
    let mut cmd = tool(ctx, "ffprobe")?;
    restrict(&mut cmd);
    cmd.args([
        "-loglevel",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        "-i",
    ])
    .arg(path);
    let data = run_tool(cmd, 45, 2 * MIB, || ctx.stopped())?;
    let obj: Value = serde_json::from_slice(&data).map_err(|_| NOT_VIDEO)?;
    let streams = obj["streams"].as_array().ok_or(NOT_VIDEO)?;
    if !streams
        .iter()
        .any(|v| v["codec_type"] == "video" && v["disposition"]["attached_pic"] != 1)
        && streams.iter().any(|v| v["codec_type"] == "audio")
    {
        return Ok(json!({"hasAudio":true,"duration":n(&obj["format"]["duration"])}));
    }
    let v = streams
        .iter()
        .find(|v| v["codec_type"] == "video" && v["disposition"]["attached_pic"] != 1)
        .ok_or(NOT_VIDEO)?;
    let has_audio = streams.iter().any(|v| v["codec_type"] == "audio");
    let (mut w, mut h) = (u(&v["width"]), u(&v["height"]));
    if !(1..=16384).contains(&w) || !(1..=16384).contains(&h) || w * h > 80_000_000 {
        return Err(NOT_VIDEO.into());
    }
    let rotation = v["side_data_list"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|v| v["rotation"].as_i64())
        .unwrap_or_else(|| n(&v["tags"]["rotate"]) as i64);
    if rotation % 180 != 0 {
        std::mem::swap(&mut w, &mut h)
    }
    let fps = ["avg_frame_rate", "r_frame_rate"]
        .iter()
        .filter_map(|k| {
            let (num, den) = s(&v[*k]).split_once('/')?;
            Some(num.parse::<f64>().ok()? / den.parse::<f64>().ok()?)
        })
        .find(|f| *f > 0. && *f <= 1000.);
    let bitrate = [&v["bit_rate"], &obj["format"]["bit_rate"]]
        .into_iter()
        .map(n)
        .find(|v| *v > 0.)
        .map(|v| v.round() as u64);
    let duration = [&v["duration"], &obj["format"]["duration"]]
        .into_iter()
        .map(n)
        .find(|v| *v > 0.);
    Ok(
        json!({"duration":duration,"width":w,"height":h,"frameRate":fps,"bitrate":bitrate,"hasAudio":has_audio}),
    )
}
fn encoders(ctx: &Context, info: &mut Value) -> Res<()> {
    let mut cmd = tool(ctx, "ffmpeg")?;
    cmd.arg("-encoders");
    let list = run_tool(cmd, 15, MIB, || cancelled(ctx))?;
    let text = String::from_utf8_lossy(&list);
    let codecs = text
        .lines()
        .filter_map(|v| v.split_whitespace().nth(1))
        .collect::<HashSet<_>>();
    let h264 = ["libx264", "libopenh264", "h264_mf", "h264_videotoolbox"]
        .into_iter()
        .find(|name| codecs.contains(name));
    let mut formats = vec![];
    if h264.is_some() && (codecs.contains("aac") || info["hasAudio"] != true) {
        formats.push("mp4")
    }
    let opus = codecs.contains("libopus") || info["hasAudio"] != true;
    if codecs.contains("libvpx-vp9") && opus {
        formats.push("webm")
    }
    if h264 == Some("libopenh264") && n(&info["frameRate"]) > 60. && formats.contains(&"webm") {
        formats.retain(|format| *format == "webm");
    }
    if formats.is_empty() {
        return Err(UNSUPPORTED.into());
    }
    info["h264"] = json!(h264);
    info["formats"] = json!(formats);
    info["previewAvailable"] = json!(codecs.contains("libvpx") && opus);
    Ok(())
}
fn ranges(opts: &Value, duration: f64) -> Res<Vec<(f64, f64)>> {
    let items = opts["segments"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(opts));
    let mut result = vec![];
    let mut total = 0.;
    if !(1..=12).contains(&items.len()) {
        return Err(INVALID.into());
    }
    for seg in items {
        let start = seg["start"].as_f64().ok_or(INVALID)?;
        let end = seg["end"].as_f64().ok_or(INVALID)?;
        let duration_here = end.min(duration) - start;
        if start < 0. || duration_here < 0.095 || end > duration + 0.05 {
            return Err(INVALID.into());
        }
        total += duration_here;
        if total > 86400. {
            return Err(INVALID.into());
        }
        result.push((start, duration_here))
    }
    Ok(result)
}
fn encode(
    ctx: &Context,
    job: &Value,
    opts: &Value,
    src: &Path,
    target: &Path,
    segments: &[(f64, f64)],
    preview: bool,
) -> Res<()> {
    let id = s(&job["sessionId"]);
    let audio = job["hasAudio"] == true && opts["muted"] != true;
    let mut cmd = tool(ctx, "ffmpeg")?;
    let (mut w, mut h) = if preview {
        (960, 540)
    } else {
        match s(&opts["resolution"]) {
            "original" => (3840, 2160),
            "1080" => (1920, 1080),
            "720" => (1280, 720),
            _ => return Err(INVALID.into()),
        }
    };
    if u(&job["width"]) < u(&job["height"]) {
        std::mem::swap(&mut w, &mut h)
    }
    let (crf, vp, mf, rate) = if preview {
        (29, 37, 48, "64k")
    } else {
        match s(&opts["quality"]) {
            "small" => (29, 37, 48, "96k"),
            "standard" => (23, 30, 70, "128k"),
            "high" => (17, 23, 90, "192k"),
            _ => return Err(INVALID.into()),
        }
    };
    let format = if preview { "webm" } else { s(&opts["format"]) };
    let mp4 = format == "mp4";
    let mut filter = String::new();
    let mut labels = String::new();
    cmd.args([
        "-nostdin",
        "-loglevel",
        "error",
        "-filter_complex_threads",
        "2",
    ]);
    let mut total = 0.;
    for (i, (start, d)) in segments.iter().enumerate() {
        total += d;
        restrict(&mut cmd);
        cmd.args(["-ss", &start.to_string(), "-t", &d.to_string(), "-i"])
            .arg(src);
        filter+=&format!("[{i}:V:0]setpts=PTS-STARTPTS,scale=w='min(iw,{w})':h='min(ih,{h})':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[v{i}];");
        labels += &format!("[v{i}]");
        if audio {
            filter+=&format!("[{i}:a:0]aresample=48000:async=1:first_pts=0,apad=whole_dur={d},atrim=duration={d},asetpts=PTS-STARTPTS[a{i}];");
            labels += &format!("[a{i}]");
        }
    }
    filter += &format!(
        "{labels}concat=n={}:v=1:a={}[video]{}",
        segments.len(),
        usize::from(audio),
        if audio { "[audio]" } else { "" }
    );
    cmd.args(["-filter_complex", &filter, "-map", "[video]"]);
    if audio {
        cmd.args([
            "-map",
            "[audio]",
            "-c:a",
            if mp4 { "aac" } else { "libopus" },
            "-ar",
            "48000",
            "-ac",
            "2",
            "-b:a",
            rate,
        ]);
    }
    cmd.args([
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-threads:v",
        "4",
        "-pix_fmt",
        if mp4 && job["h264"] == "h264_mf" {
            "nv12"
        } else {
            "yuv420p"
        },
        "-t",
        &total.to_string(),
    ]);
    if preview {
        cmd.args([
            "-c:v",
            "libvpx",
            "-deadline",
            "realtime",
            "-cpu-used",
            "7",
            "-b:v",
            "1500k",
        ]);
    } else if mp4 {
        let codec = s(&job["h264"]);
        cmd.args(["-movflags", "+faststart", "-c:v", codec]);
        match codec {
            "libx264" => cmd.args(["-preset", "veryfast", "-crf", &crf.to_string()]),
            "h264_mf" => cmd.args([
                "-hw_encoding",
                "0",
                "-rate_control",
                "quality",
                "-quality",
                &mf.to_string(),
            ]),
            "h264_videotoolbox" => cmd.args(["-allow_sw", "1", "-q:v", &mf.to_string()]),
            "libopenh264" => cmd.args(["-b:v", &format!("{}k", mf * 80)]),
            _ => return Err(UNSUPPORTED.into()),
        };
    } else {
        cmd.args([
            "-c:v",
            "libvpx-vp9",
            "-crf",
            &vp.to_string(),
            "-b:v",
            "0",
            "-deadline",
            "good",
            "-cpu-used",
            "3",
            "-row-mt",
            "1",
        ]);
    }
    let file = export::create(target)?;
    let progress =
        NamedTempFile::new_in(target.parent().ok_or(INVALID)?).map_err(|_| WRITE_ERROR)?;
    cmd.arg("-progress")
        .arg(progress.path())
        .args(["-f", format, "-y"])
        .arg(file.path());
    let phase = if preview { "preview" } else { "encoding" };
    status(ctx, id, phase, 0.);
    let stamp = std::cell::Cell::new(Instant::now());
    run_tool(cmd, 600 + (total * 20.) as u64, MIB, || {
        if stamp.get().elapsed().as_millis() > 400 {
            stamp.set(Instant::now());
            let mut f = progress.as_file();
            let mut buf = String::new();
            if f.seek(SeekFrom::End(-1024))
                .or_else(|_| f.seek(SeekFrom::Start(0)))
                .is_ok()
                && f.take(1024).read_to_string(&mut buf).is_ok()
            {
                if let Some(ts) = buf
                    .lines()
                    .rev()
                    .find_map(|line| line.strip_prefix("out_time_us=")?.parse::<f64>().ok())
                {
                    status(ctx, id, phase, (ts / 1e6 / total).clamp(0., 1.))
                }
            }
        }
        cancelled(ctx)
    })?;
    let output = probe(ctx, file.path())?;
    if (audio && output["hasAudio"] != true) || (n(&output["duration"]) - total).abs() > 0.5 {
        return Err("导出时长或音频校验失败。".into());
    }
    if cancelled(ctx) {
        return Err(CANCELLED.into());
    }
    status(ctx, id, "publishing", 1.);
    export::publish(file, target)
}

fn close(ctx: &Context) {
    let v = ctx.take("trim");
    let dir = Path::new(s(&v["directory"]));
    if dir.parent() == Some(ctx.profile.join("video-work-v1").as_path())
        && Uuid::parse_str(s(&v["sessionId"])).is_ok()
    {
        let _ = fs::remove_dir_all(dir);
    }
}
fn work(ctx: &Context, op: &str, args: &[Value]) -> Res<Value> {
    let x = a(args, 0);
    if op == "video-trim:probe" {
        close(ctx);
        let session = token();
        status(ctx, &session, "copying", 0.);
        let (id, r) = (s(&x["id"]), s(&x["registrationId"]));
        let (asset, src) = {
            let c = ctx.library()?;
            if x["revision"].as_str().is_none() || x["revision"].as_str() != c.snapshot_revision(r)
            {
                return Err(INVALID.into());
            }
            let asset = c.asset(r, id)?;
            if asset["kind"] != "video"
                || asset["trashed"] == true
                || !(1..=32768 * MIB).contains(&u(&asset["byteCount"]))
            {
                return Err(NOT_VIDEO.into());
            }
            (asset, c.original(r, id)?)
        };
        let base = work_dir(ctx, "video-work-v1")?;
        let dir = tempfile::Builder::new()
            .prefix(&session)
            .tempdir_in(base)
            .map_err(|_| WRITE_ERROR)?;
        let source = dir.path().join("source.bin");
        let mut copy = File::create_new(&source).map_err(|_| WRITE_ERROR)?;
        let mut old = unique_file(&src)?;
        let original_changed = old.metadata().map_err(|_| NOT_VIDEO)?.modified().ok();
        let mut len = 0;
        let mut block = vec![0u8; 512 * 1024];
        loop {
            if cancelled(ctx) {
                return Err(CANCELLED.into());
            }
            let count = old.read(&mut block).map_err(|_| NOT_VIDEO)?;
            if count == 0 {
                break;
            }
            len += count as u64;
            if len > u(&asset["byteCount"]) {
                return Err(UNAVAILABLE.into());
            }
            copy.write_all(&block[..count]).map_err(|_| WRITE_ERROR)?;
            status(
                ctx,
                &session,
                "copying",
                len as f64 / n(&asset["byteCount"]),
            );
        }
        if len != u(&asset["byteCount"])
            || original_changed != src.metadata().and_then(|m| m.modified()).ok()
            || x["revision"].as_str() != ctx.library()?.snapshot_revision(r)
        {
            return Err(UNAVAILABLE.into());
        }
        drop(copy);
        status(ctx, &session, "probing", 0.);
        let mut info = probe(ctx, &source)?;
        if info["width"].is_null() || !(0.01..=86400.).contains(&n(&info["duration"])) {
            return Err(NOT_VIDEO.into());
        }
        encoders(ctx, &mut info)?;
        info["ok"] = json!(true);
        info["sessionId"] = json!(session);
        info["maximumSegments"] = json!(12);
        let mut job = info.clone();
        info.as_object_mut().unwrap().remove("h264");
        for k in ["id", "registrationId", "revision"] {
            job[k] = x[k].clone()
        }
        job["name"] = asset["name"].clone();
        job["directory"] = json!(dir.keep());
        put(ctx, "trim", job);
        return Ok(info);
    }
    let mut job = get(ctx, "trim");
    let id = s(&job["sessionId"]).to_owned();
    if op == "video-trim:release" {
        if id == s(x) {
            close(ctx)
        }
        return Ok(json!({"ok":true}));
    }
    if id.is_empty() {
        return Err(INVALID.into());
    }
    let dir = PathBuf::from(s(&job["directory"]));
    let source = dir.join("source.bin");
    if op == "video-trim:preview" {
        if id != s(x) || job["previewAvailable"] != true {
            return Err(INVALID.into());
        }
        if job["preview"] != true {
            encode(
                ctx,
                &job,
                &Value::Null,
                &source,
                &dir.join("preview.webm"),
                &[(0., n(&job["duration"]))],
                true,
            )?;
            job["preview"] = json!(true);
            put(ctx, "trim", job);
        }
        let scheme = if cfg!(windows) {
            "https://jiancangmedia.localhost"
        } else {
            "jiancangmedia://localhost"
        };
        return Ok(
            json!({"ok":true,"previewURL":format!("{scheme}/trim-preview/{id}/{}","0".repeat(64))}),
        );
    }
    if ["id", "sessionId", "registrationId", "revision"]
        .iter()
        .any(|k| job[*k] != x[*k])
        || !job["formats"]
            .as_array()
            .is_some_and(|v| v.contains(&x["format"]))
    {
        return Err(INVALID.into());
    }
    let segments = ranges(x, n(&job["duration"]))?;
    let fmt = s(&x["format"]);
    if op == "video-trim:destination" {
        return Ok(
            json!({"defaultName":export::filename(&format!("{} - 裁剪",s(&job["name"])),fmt),"extension":fmt}),
        );
    }
    if op != "video-trim:export" {
        return Err(INVALID.into());
    }
    let dest = export::target(ctx, a(args, 1), fmt)?;
    encode(ctx, &job, x, &source, &dest, &segments, false)?;
    Ok(json!({"ok":true}))
}
pub(super) fn handle(ctx: &Context, op: &str, args: &[Value]) -> Res<Value> {
    static LOCK: Mutex<()> = Mutex::new(());
    match op {
        "asset:video-metadata" => {
            let x = a(args, 0);
            let (r, id) = (s(&x["registrationId"]), s(&x["id"]));
            let rev = x["revision"].as_str();
            let key = format!("metadata:{r}:{id}:{}", s(&x["revision"]));
            let src = {
                let c = ctx.library()?;
                if rev.is_none() || rev != c.snapshot_revision(r) {
                    return Ok(Value::Null);
                }
                let asset = c.asset(r, id)?;
                if asset["kind"] != "video" || asset["extension"] == "livp" {
                    return Ok(Value::Null);
                }
                let old = get(ctx, &key);
                if !old.is_null() {
                    return Ok(old);
                }
                c.original(r, id)?
            };
            let data = probe(ctx, &src).unwrap_or_default();
            if rev != ctx.library()?.snapshot_revision(r) {
                return Ok(Value::Null);
            }
            put(ctx, &key, data.clone());
            Ok(data)
        }
        "video-trim:status" => Ok(get(ctx, "trim-progress")),
        "video-trim:cancel" => {
            put(ctx, "trim-cancel", json!(true));
            Ok(json!({"ok":true}))
        }
        _ => {
            if op == "video-trim:release"
                && (get(ctx, "trim")["sessionId"] == *a(args, 0)
                    || get(ctx, "trim-progress")["sessionId"] == *a(args, 0))
            {
                put(ctx, "trim-cancel", json!(true))
            }
            let _lock = LOCK.lock().map_err(|_| INVALID)?;
            put(ctx, "trim-cancel", Value::Null);
            let result = work(ctx, op, args);
            put(ctx, "trim-progress", Value::Null);
            match result {
                Err(e) if e == CANCELLED => Ok(json!({"cancelled":true})),
                r => r,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounds() {
        assert!(ranges(&json!({"start":0.01,"end":1.001}), 1.).is_ok());
        assert!(ranges(&json!({"start":-0.01,"end":1}), 1.).is_err());
        assert!(ranges(
            &json!({"segments":[{"start":0.2,"end":0.5},{"start":3,"end":4}]}),
            3.
        )
        .is_err());
    }
    #[test]
    fn synthetic_clip() {
        let Some(path) = std::env::var_os("JIANCANG_QA_VIDEO").map(PathBuf::from) else {
            return;
        };
        let d = tempfile::tempdir().unwrap();
        let ctx = Context::open(d.path(), &d.path().join("profile"), false, None).unwrap();
        let mut info = probe(&ctx, &path).unwrap();
        encoders(&ctx, &mut info).unwrap();
        assert!(n(&info["duration"]) >= 2.);
        let thumb = generate(&ctx, &path, "video", 640, None, &|| false).unwrap();
        assert!(thumb.starts_with(&[255, 216]));
        let opts = json!({"quality":"standard","resolution":"720","format":"mp4"});
        encode(
            &ctx,
            &info,
            &opts,
            &path,
            &d.path().join("out.mp4"),
            &[(0., 0.5), (1., 1.)],
            false,
        )
        .unwrap();
        encode(
            &ctx,
            &info,
            &opts,
            &path,
            &d.path().join("preview.webm"),
            &[(0., 1.)],
            true,
        )
        .unwrap();
    }
}
