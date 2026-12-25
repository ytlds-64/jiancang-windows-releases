// Windows Tauri updates. The public key is part of the host, never loaded
// from the downloaded folder. Signing stays compatible with 0.60.1.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use std::{
    io::{Read, Seek, SeekFrom},
    time::{Duration, Instant},
};
const KEY: &str = "MCowBQYDK2VwAyEASeRYCM9fHrurS6BjgenHmpFUfvSb1h1tMvRD8naj24U=";
const OFFICIAL: &str =
    "https://github.com/ytlds-64/jiancang-windows-releases/releases/download/tauri-windows-x64/";
const PAGE: &str =
    "https://github.com/ytlds-64/jiancang-windows-releases/releases/tag/tauri-windows-x64";
const MANIFEST: &str = "jiancang-windows-webview2-x64-update.json";
fn version(v: &str) -> Option<[u32; 3]> {
    let p: Vec<_> = v
        .split('.')
        .filter_map(|s| {
            if s.is_empty()
                || s.len() > 5
                || !s.bytes().all(|c| c.is_ascii_digit())
                || s.len() > 1 && s.starts_with('0')
            {
                None
            } else {
                s.parse().ok()
            }
        })
        .collect();
    if v.split('.').count() != 3 {
        return None;
    }
    p.try_into().ok()
}
fn signed(payload: Value, sig: &Value) -> bool {
    let Ok(key) = STANDARD.decode(KEY) else {
        return false;
    };
    let Ok(key) = VerifyingKey::from_bytes(key[12..].try_into().expect("SPKI")) else {
        return false;
    };
    let Some(sig) = sig
        .as_str()
        .and_then(|s| STANDARD.decode(s).ok())
        .and_then(|b| Signature::from_slice(&b).ok())
    else {
        return false;
    };
    key.verify_strict(payload.to_string().as_bytes(), &sig)
        .is_ok()
}
fn manifest(mut r: Value) -> Answer {
    let v = string(&r["version"]);
    let h = string(&r["sha256"]);
    if r["format"] != 1
        || version(v).is_none()
        || r["file"] != format!("JianCang-Windows-{v}-x64-Setup.exe")
        || !r["bytes"]
            .as_u64()
            .is_some_and(|n| (1..=1073741824).contains(&n))
        || h.len() != 64
        || !h
            .bytes()
            .all(|x| x.is_ascii_hexdigit() && !x.is_ascii_uppercase())
    {
        return Err("更新清单格式有误。".into());
    }
    if !signed(
        json!([MANIFEST, v, r["file"], r["bytes"], h]),
        &r["signature"],
    ) {
        return Err("无法验证更新签名。".into());
    }
    let n = &r["notes"];
    if !signed(
        json!([
            "jiancang-release-notes-v1",
            MANIFEST,
            v,
            r["bytes"],
            h,
            n["title"],
            n["items"]
        ]),
        &r["notesSignature"],
    ) {
        r["notes"] = Value::Null
    }
    Ok(r)
}
fn root(ctx: &Context) -> PathBuf {
    ctx.profile.join("windows-webview2-updates")
}
fn source(v: &Value) -> Answer {
    if let Some(s) = v["folder"].as_str().filter(|v| Path::new(v).is_absolute()) {
        return Ok(json!({"folder":s}));
    }
    let err = "请输入有效的 HTTPS 更新地址。";
    let mut u = url::Url::parse(string(&v["url"]).trim()).map_err(|_| err)?;
    if u.scheme() != "https"
        || u.password().is_some()
        || !u.username().is_empty()
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err(err.into());
    }
    if !u.path().ends_with('/') {
        u.set_path(&format!("{}/", u.path()))
    }
    if u.as_str()
        == "https://github.com/ytlds-64/jiancang-windows-releases/releases/latest/download/"
    {
        return Ok(json!({"url":OFFICIAL}));
    }
    Ok(json!({"url":u.as_str()}))
}
const RELEASE_API: &str =
    "https://api.github.com/repos/ytlds-64/jiancang-windows-releases/releases";
const INTERRUPTED: &str = "更新下载中断，请重试。";
const SHORT_READ: &str = "更新下载未完成。";
const OFFLINE: &str = "更新通道连接失败，请检查网络或系统代理。";
const TIMEOUT: &str = "更新通道连接超时，请稍后重试。";

fn network_error(e: reqwest::Error) -> String {
    if e.is_timeout() { TIMEOUT } else { OFFLINE }.into()
}

fn transient(error: &str) -> bool {
    matches!(error, OFFLINE | TIMEOUT | INTERRUPTED | SHORT_READ)
        || error
            .strip_prefix("更新通道返回 HTTP ")
            .and_then(|v| v.split_whitespace().next())
            .is_some_and(|v| {
                matches!(
                    v,
                    "400" | "403" | "404" | "408" | "416" | "429" | "500" | "502" | "503" | "504"
                )
            })
}

// Retry the complete operation so a broken response body also gets a new CDN
// URL. download_once saves a partial file and hashes it again on every attempt.
fn retry<T>(
    ctx: &Context,
    remote: bool,
    mut attempt: impl FnMut(usize) -> Result<T, String>,
) -> Result<T, String> {
    for i in 0..3 {
        if i > 0 {
            for _ in 0..(4 * i * i) {
                if ctx.stopped() || ctx.get("cancel-update") == true {
                    return Err("下载已取消。".into());
                }
                #[cfg(not(test))]
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        match attempt(i) {
            Err(e) if i < 2 && remote && transient(&e) => continue,
            result => return result,
        }
    }
    unreachable!()
}

fn release_asset(client: &reqwest::blocking::Client, file: &str) -> Result<url::Url, String> {
    let response = client
        .get(format!("{RELEASE_API}/tags/tauri-windows-x64"))
        .timeout(Duration::from_secs(15))
        .header("Cache-Control", "no-cache")
        .send()
        .map_err(network_error)?;
    if !response.status().is_success() {
        return Err(format!("更新通道返回 HTTP {}", response.status()));
    }
    let mut body = Vec::new();
    response
        .take(1024 * 1024)
        .read_to_end(&mut body)
        .map_err(|_| INTERRUPTED)?;
    let data: Value = serde_json::from_slice(&body).map_err(|_| INTERRUPTED)?;
    let asset = data["assets"]
        .as_array()
        .and_then(|a| {
            a.iter()
                .find(|v| v["name"] == file && v["state"] == "uploaded")
        })
        .and_then(|a| a["id"].as_u64())
        .ok_or(SHORT_READ)?;
    url::Url::parse(&format!("{RELEASE_API}/assets/{asset}")).map_err(|_| OFFLINE.into())
}

fn request(
    src: &Value,
    file: &str,
    offset: u64,
    attempt: usize,
) -> Result<(Box<dyn Read>, u64), String> {
    if let Some(p) = src["folder"].as_str() {
        let mut f =
            fs::File::open(safe_join(Path::new(p), file)?).map_err(|_| "找不到更新文件。")?;
        if offset != 0 {
            f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
        }
        return Ok((Box::new(f), offset));
    }
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("JianCang-Windows")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(if file == MANIFEST {
            30
        } else {
            1800
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let via_api = attempt == 1 && src["url"] == OFFICIAL;
    let mut url = if via_api {
        release_asset(&client, file)?
    } else {
        url::Url::parse(&format!("{}{file}", string(&src["url"])))
            .map_err(|_| "更新通道地址无效")?
    };
    for _ in 0..4 {
        let mut req = client
            .get(url.clone())
            .header("Cache-Control", "no-cache")
            .header("Accept-Encoding", "identity");
        if via_api {
            req = req.header("Accept", "application/octet-stream");
        }
        if offset > 0 {
            req = req.header("Range", format!("bytes={offset}-"))
        }
        let r = req.send().map_err(network_error)?;
        if r.status().is_redirection()
            && (url.host_str() == Some("github.com")
                || (via_api && url.host_str() == Some("api.github.com")))
        {
            let to = r
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| url.join(v).ok())
                .ok_or("下载地址无效")?;
            if to.scheme() != "https"
                || !to.username().is_empty()
                || to.password().is_some()
                || to.port().is_some()
                || !matches!(
                    to.host_str(),
                    Some(
                        "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                            | "github.com"
                    )
                )
            {
                return Err("更新文件跳转地址无效。".into());
            }
            url = to;
            continue;
        }
        if r.status().as_u16() == 200 {
            return Ok((Box::new(r), 0));
        }
        if offset > 0
            && r.status().as_u16() == 206
            && r.headers()
                .get("Content-Range")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|s| s.starts_with(&format!("bytes {offset}-")))
        {
            return Ok((Box::new(r), offset));
        }
        return Err(format!("更新通道返回 HTTP {}", r.status()));
    }
    Err("更新通道跳转过多。".into())
}
fn receipt(ctx: &Context) -> Option<(String, String, String)> {
    let file = safe_join(&root(ctx), "install-receipt.txt").ok()?;
    if fs::metadata(&file).ok()?.len() > 128 {
        return None;
    }
    let content = fs::read_to_string(file).ok()?;
    let mut it = content.trim().split('|');
    let v = it.next()?;
    version(v)?;
    Some((v.into(), it.next()?.into(), it.next().unwrap_or("").into()))
}
fn historical(v: &str, stage: &str) -> Value {
    let msg = match stage {
        "installed" => "已安装，等待启动",
        "reopened" => "已安装并重新打开",
        "previous-restored" => "已恢复旧版本",
        "installing" => "安装中",
        _ => "请检查安装结果",
    };
    json!({"version":v,"stage":stage,"message":msg})
}
pub fn start(ctx: &Context) {
    let mut st = json!({"ok":true,"installed":ctx.installed&&ctx.production,"version":ctx.version,"phase":"idle","bytes":0,"bytesPerSecond":0,"automatic":true,"message":"","localOnly":!ctx.production,"autoReopen":ctx.production&&ctx.installed});
    if ctx.production {
        st["defaultSource"] = json!({"url":OFFICIAL});
        st["source"] = st["defaultSource"].clone();
    }
    if ctx.production && ctx.installed {
        let saved = read_json(&root(ctx).join("channel.json")).unwrap_or_default();
        if saved.get("source").is_some_and(|v| v.is_null()) {
            st["source"] = Value::Null
        } else if let Ok(src) = source(&saved["source"]) {
            st["source"] = src
        }
        st["automatic"] = json!(saved["automatic"] != false);
        if let Some((v, s, _)) = receipt(ctx) {
            st["lastInstall"] = historical(&v, &s)
        }
        let mut a = std::env::args_os().skip(1);
        if a.next().as_deref() == Some(std::ffi::OsStr::new("--online-update-reopen")) {
            if let Some(t) = a
                .next()
                .and_then(|x| x.into_string().ok())
                .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            {
                ctx.set("reopen", json!([t, chrono::Utc::now().timestamp() + 60]));
            }
        }
    }
    ctx.set("update", st);
    if ctx.production && ctx.installed {
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let mut delay = 8;
            loop {
                for _ in 0..delay {
                    if ctx.stopped() {
                        return;
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
                if ctx.get("update")["automatic"] == true && ctx.get("update")["source"].is_object()
                {
                    let _ = handle(&ctx, "windows-update:check", &[]);
                }
                delay = 21600;
            }
        });
    }
}
pub fn status(ctx: &Context, visible: bool) -> Answer {
    let mut st = ctx.get("update");
    if visible && ctx.installed && ctx.production {
        let token = ctx.get("reopen");
        if token[1]
            .as_i64()
            .is_some_and(|n| n > chrono::Utc::now().timestamp())
        {
            if let Some((v, stage, t)) = receipt(ctx) {
                if v == ctx.version && stage == "installed" && token[0] == t && t.len() == 32 {
                    let temp =
                        tempfile::NamedTempFile::new_in(root(ctx)).map_err(|e| e.to_string())?;
                    write!(&temp, "{v}|reopened|{t}").map_err(|e| e.to_string())?;
                    temp.persist(root(ctx).join("install-receipt.txt"))
                        .map_err(|e| e.to_string())?;
                    ctx.take("reopen");
                    st["lastInstall"] = historical(&v, "reopened");
                    ctx.set("update", st.clone());
                }
            }
        }
    }
    if st["source"]["url"] == OFFICIAL {
        st["releasePage"] = json!(PAGE)
    }
    Ok(st)
}
fn stage(ctx: &Context, s: &Value, r: &Value) -> Result<PathBuf, String> {
    let key = sha256(
        json!([s["url"], r["file"], r["bytes"], r["sha256"]])
            .to_string()
            .as_bytes(),
    );
    let dir = safe_join(&root(ctx), &format!("download-{key}"))?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn download(ctx: &Context, st: &mut Value, r: &Value) -> Result<PathBuf, String> {
    retry(ctx, st["source"]["url"].is_string(), |attempt| {
        download_once(ctx, st, r, attempt)
    })
}
fn download_once(
    ctx: &Context,
    st: &mut Value,
    r: &Value,
    attempt: usize,
) -> Result<PathBuf, String> {
    let dir = stage(ctx, &st["source"], r)?;
    let name = string(&r["file"]);
    let dst = safe_join(&dir, name)?;
    let part = safe_join(&dir, &format!("{name}.part"))?;
    let size = r["bytes"].as_u64().ok_or("文件大小有误")?;
    // A failed installer launch can leave a complete download. Recheck the
    // entire file against the authenticated manifest before every retry.
    st["bytes"] = json!(0);
    st["bytesPerSecond"] = json!(0);
    if let Ok(mut cached) = fs::File::open(&dst) {
        if cached
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() == size)
        {
            let mut digest = Sha256::new();
            let mut buf = [0; 131072];
            let mut remaining = size;
            while remaining > 0 {
                if ctx.stopped() || ctx.get("cancel-update") == true {
                    return Err("下载已取消。".into());
                }
                let Ok(count) = cached.read(&mut buf) else {
                    break;
                };
                if count == 0 || count as u64 > remaining {
                    break;
                }
                digest.update(&buf[..count]);
                remaining -= count as u64;
            }
            if remaining == 0
                && cached.read(&mut buf[..1]).ok() == Some(0)
                && format!("{:x}", digest.finalize()) == r["sha256"]
            {
                st["bytes"] = json!(size);
                let _ = fs::remove_file(&part);
                return Ok(dst);
            }
        }
    }
    let mut h = Sha256::new();
    let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
    let mut n = 0;
    if let Ok(mut old) = fs::File::open(&part) {
        if old.metadata().is_ok_and(|m| m.len() <= size) {
            let mut buf = [0; 65536];
            loop {
                if ctx.stopped() || ctx.get("cancel-update") == true {
                    return Err("下载已取消。".into());
                }
                let count = old.read(&mut buf).map_err(|e| e.to_string())?;
                if count == 0 {
                    break;
                }
                h.update(&buf[..count]);
                tmp.write_all(&buf[..count]).map_err(|e| e.to_string())?;
                n += count as u64;
                if n > size {
                    return Err("更新文件大小已变化".into());
                }
            }
        }
    }
    st["bytes"] = json!(n);
    ctx.set("update", st.clone());
    let copy = (|| -> Result<(), String> {
        if n == size {
            return Ok(());
        }
        let (mut input, start) = match request(&st["source"], name, n, attempt) {
            Err(e)
                if n > 0
                    && e.starts_with("更新通道返回 HTTP ")
                    && !ctx.stopped()
                    && ctx.get("cancel-update") != true =>
            {
                // Some channels reject range requests. Keep the partial file
                // intact until a complete replacement has passed verification.
                request(&st["source"], name, 0, attempt)?
            }
            result => result?,
        };
        if start == 0 {
            tmp.as_file().set_len(0).map_err(|e| e.to_string())?;
            tmp.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
            n = 0;
            st["bytes"] = json!(0);
            ctx.set("update", st.clone());
            h = Sha256::new()
        }
        let mut buf = [0; 131072];
        let mut last = Instant::now();
        let mut prev = n;
        loop {
            if ctx.stopped() || ctx.get("cancel-update") == true {
                return Err("下载已取消。".into());
            }
            let count = input.read(&mut buf).map_err(|_| INTERRUPTED)?;
            if count == 0 {
                break;
            }
            if n + count as u64 > size {
                return Err("安装包文件过大。".into());
            }
            tmp.write_all(&buf[..count]).map_err(|e| e.to_string())?;
            h.update(&buf[..count]);
            n += count as u64;
            if last.elapsed().as_millis() >= 300 || n == size {
                st["bytes"] = json!(n);
                st["bytesPerSecond"] =
                    json!(((n - prev) as f64 / last.elapsed().as_secs_f64()) as u64);
                prev = n;
                last = Instant::now();
                ctx.set("update", st.clone())
            }
        }
        if n != size {
            return Err(SHORT_READ.into());
        }
        Ok(())
    })();
    if let Err(e) = copy {
        if n > 0 && n < size && n > fs::metadata(&part).map_or(0, |m| m.len()) {
            let _ = tmp.persist(&part);
        }
        st["bytes"] = json!(fs::metadata(&part).map_or(0, |m| m.len().min(size)));
        return Err(e);
    }
    if n != size || format!("{:x}", h.finalize()) != r["sha256"] {
        let _ = fs::remove_file(&part);
        st["bytes"] = json!(0);
        return Err("安装包校验失败，请重新下载。".into());
    }
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(&dst).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(part);
    st["bytes"] = json!(size);
    Ok(dst)
}
fn should_install(st: &Value) -> bool {
    st["installed"] == true
        && st["automatic"] == true
        && st["source"]["url"] == OFFICIAL
        && st["phase"] == "available"
        && st["updateVersion"].is_string()
}

fn operation(ctx: &Context, name: &str, a: &[Value], st: &mut Value) -> Result<(), String> {
    match name {
        "windows-update:check" => {
            if !st["source"].is_object() {
                return Err("请先设置更新通道。".into());
            }
            for k in ["updateVersion", "updateNotes", "totalBytes"] {
                st[k] = Value::Null
            }
            st["phase"] = json!("checking");
            st["bytes"] = json!(0);
            ctx.set("update", st.clone());
            ctx.take("release");
            let b = retry(ctx, st["source"]["url"].is_string(), |attempt| {
                let (input, _) = request(&st["source"], MANIFEST, 0, attempt)?;
                let mut b = vec![];
                input
                    .take(32769)
                    .read_to_end(&mut b)
                    .map_err(|_| INTERRUPTED)?;
                if b.is_empty() {
                    return Err(SHORT_READ.into());
                }
                Ok(b)
            })?;
            if b.len() > 32768 {
                return Err("更新清单过大".into());
            }
            let r = manifest(serde_json::from_slice(&b).map_err(|_| "更新清单格式有误")?)?;

            if version(string(&r["version"])) > version(&ctx.version) {
                st["updateNotes"] = r["notes"].clone();
                st["updateVersion"] = r["version"].clone();
                st["totalBytes"] = r["bytes"].clone();
                st["phase"] = json!("available");
                ctx.set("release", r);
            } else {
                st["phase"] = json!("current")
            }
        }
        "windows-update:install" => {
            let r = manifest(ctx.get("release"))?;
            if version(string(&r["version"])) <= version(&ctx.version) {
                return Err("当前已是最新版本".into());
            }
            st["phase"] = json!("downloading");
            ctx.set("update", st.clone());
            let path = download(ctx, st, &r)?;
            if ctx.stopped() || ctx.get("cancel-update") == true {
                return Err("下载已取消。".into());
            }
            if !cfg!(windows) {
                return Err("仅 Windows 可启动安装包".into());
            }
            let ticket = id();
            let mut cmd = std::process::Command::new(&path);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x00000008 | 0x00000200);
            }
            let mut child = cmd
                .current_dir(path.parent().unwrap())
                .arg("/S")
                .arg(format!("/ONLINEUPDATE={ticket}"))
                .spawn()
                .map_err(|_| "无法启动更新程序")?;
            st["phase"] = json!("launching");
            let c = ctx.clone();
            std::thread::spawn(move || {
                let result = child.wait();
                if !c.stopped() {
                    let _guard = c.update_lock.lock();
                    let mut v = c.get("update");
                    if v["phase"] == "launching" {
                        v["phase"] = json!("error");
                        v["message"] = json!(format!(
                            "安装未完成，请重试。返回码 {:?}",
                            result.ok().and_then(|v| v.code())
                        ));
                        c.set("update", v)
                    }
                }
            });
        }
        "windows-update:set-channel"
        | "windows-update:choose-folder"
        | "windows-update:restore-channel"
        | "windows-update:set-automatic" => {
            let src = match name {
                "windows-update:choose-folder" => source(&json!({"folder":arg(a,0)}))?,
                "windows-update:set-channel" if !string(arg(a, 0)).trim().is_empty() => {
                    source(&json!({"url":arg(a,0)}))?
                }
                "windows-update:set-channel" => Value::Null,
                "windows-update:set-automatic" => st["source"].clone(),
                _ => json!({"url":OFFICIAL}),
            };
            let automatic = arg(
                a,
                usize::from(matches!(
                    name,
                    "windows-update:choose-folder" | "windows-update:set-channel"
                )),
            )
            .as_bool()
            .unwrap_or(st["automatic"] == true);
            write_json(
                &root(ctx).join("channel.json"),
                &json!({"source":src,"automatic":automatic}),
            )?;
            st["source"] = src;
            st["automatic"] = json!(automatic);
            st["phase"] = json!("idle");
            ctx.take("release");
            for k in ["updateVersion", "updateNotes", "totalBytes"] {
                st[k] = Value::Null
            }
        }
        _ => return Err("无法识别的更新操作。".into()),
    }
    Ok(())
}
pub fn handle(ctx: &Context, name: &str, a: &[Value]) -> Answer {
    if matches!(
        name,
        "windows-update:status" | "windows-update:open-release"
    ) {
        return status(ctx, false);
    }
    if !ctx.production || !ctx.installed {
        return Ok(json!({"ok":false,"message":"便携版请从发布页下载安装包。"}));
    }
    if name == "windows-update:cancel" {
        ctx.set("cancel-update", json!(true));
        return status(ctx, false);
    }
    let _guard = ctx
        .update_lock
        .try_lock()
        .map_err(|_| "已有更新操作正在进行")?;
    let mut st = ctx.get("update");
    if st["phase"] == "launching" {
        return status(ctx, false);
    }
    ctx.take("cancel-update");
    st["message"] = json!("");
    let result = operation(ctx, name, a, &mut st).and_then(|()| {
        if name == "windows-update:check" && should_install(&st) && !ctx.stopped() {
            operation(ctx, "windows-update:install", &[], &mut st)
        } else {
            Ok(())
        }
    });
    if let Err(e) = result {
        st["phase"] = json!(if ctx.get("cancel-update") == true {
            "available"
        } else {
            "error"
        });
        st["message"] = json!(e)
    }
    st["bytesPerSecond"] = json!(0);
    ctx.set("update", st);
    status(ctx, false)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retry_recovers_and_respects_cancellation_and_integrity_errors() {
        let d = tempfile::tempdir().unwrap();
        let ctx = Context::open(d.path(), d.path(), false, None).unwrap();
        let mut calls = vec![];
        assert_eq!(
            retry(&ctx, true, |i| {
                calls.push(i);
                match i {
                    0 => Err(TIMEOUT.into()),
                    1 => Err(INTERRUPTED.into()),
                    _ => Ok(42),
                }
            }),
            Ok(42)
        );
        assert_eq!(calls, [0, 1, 2]);
        for (remote, reason) in [
            (true, "无法验证更新签名。"),
            (true, "安装包校验失败，请重新下载。"),
            (false, OFFLINE),
        ] {
            assert!(retry::<()>(&ctx, remote, |i| {
                assert_eq!(i, 0);
                Err(reason.into())
            })
            .is_err());
        }
        assert_eq!(
            retry::<()>(&ctx, true, |i| {
                assert_eq!(i, 0);
                ctx.set("cancel-update", json!(true));
                Err(SHORT_READ.into())
            }),
            Err("下载已取消。".into())
        );
    }

    #[test]
    fn automatic_requires_installed_official_enabled_and_available() {
        let s = json!({"installed":true,"automatic":true,"phase":"available","source":{"url":OFFICIAL},"updateVersion":"1.0.0"});
        assert!(should_install(&s));
        for (k, v) in [
            ("installed", json!(false)),
            ("automatic", json!(false)),
            ("source", json!({"folder":"local"})),
            ("phase", json!("current")),
            ("updateVersion", Value::Null),
        ] {
            let mut other = s.clone();
            other[k] = v;
            assert!(!should_install(&other));
        }
    }

    #[test]
    fn live_official_manifest() {
        if std::env::var_os("JC_CHECK_LIVE_CHANNEL").is_none() {
            return;
        }
        for attempt in [0, 1] {
            let (mut reader, _) = request(&json!({"url":OFFICIAL}), MANIFEST, 0, attempt).unwrap();
            let mut bytes = vec![];
            reader.read_to_end(&mut bytes).unwrap();
            let r = manifest(serde_json::from_slice(&bytes).unwrap()).unwrap();
            assert!(r["notes"].is_object());
            println!("verified route {attempt}: {}", r["version"]);
        }
    }

    #[test]
    fn bad_source() {
        for v in [
            "http://test.net",
            "https://test@abc.com",
            "file:///usr",
            "https://test.net/file#x",
        ] {
            assert!(source(&json!({"url":v})).is_err())
        }
    }
    #[test]
    fn installer_retry_verifies_cache_and_replaces_corrupt_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("channel");
        fs::create_dir(&source).unwrap();
        let ctx = Context::open(dir.path(), dir.path(), false, None).unwrap();
        let mut st = json!({"source":{"folder":source}});
        let r = json!({"file":"setup.exe","bytes":4,"sha256":sha256(b"good")});
        let path = source.join("setup.exe");
        fs::write(&path, b"good").unwrap();
        let dst = download(&ctx, &mut st, &r).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(download(&ctx, &mut st, &r).unwrap(), dst);
        assert_eq!(st["bytes"], 4);
        ctx.set("cancel-update", json!(true));
        assert!(download(&ctx, &mut st, &r).is_err());
        ctx.take("cancel-update");
        fs::write(&dst, b"fake").unwrap();
        assert!(download(&ctx, &mut st, &r).is_err());
        assert_eq!(st["bytes"], 0);
        fs::write(&path, b"good").unwrap();
        fs::write(dst.with_extension("exe.part"), b"good").unwrap();
        assert_eq!(download(&ctx, &mut st, &r).unwrap(), dst);
        assert_eq!(fs::read(dst).unwrap(), b"good");
        assert_eq!(st["bytes"], 4);
    }

    #[test]
    fn signed_previous() {
        if let Some(p) = std::env::var_os("JC_SIGNED_UPDATE_DIR") {
            let d = PathBuf::from(p);
            let mut r = read_json(&d.join(MANIFEST)).unwrap();
            assert!(manifest(r.clone()).unwrap()["notes"].is_object());
            let tmp = tempfile::tempdir().unwrap();
            let ctx = Context::open(tmp.path(), tmp.path(), false, None).unwrap();
            let mut st = json!({"source":{"folder":d}});
            let stage = stage(&ctx, &st["source"], &r).unwrap();
            let mut bytes = vec![0; 65536];
            fs::File::open(d.join(string(&r["file"])))
                .unwrap()
                .read_exact(&mut bytes)
                .unwrap();
            fs::write(stage.join(format!("{}.part", string(&r["file"]))), &bytes).unwrap();
            let path = download(&ctx, &mut st, &r).unwrap();
            assert_eq!(
                fs::metadata(path).unwrap().len(),
                r["bytes"].as_u64().unwrap()
            );
            r["notes"]["title"] = json!("未签名");
            assert!(manifest(r.clone()).unwrap()["notes"].is_null());
            r["bytes"] = json!(1);
            assert!(manifest(r).is_err());
        }
    }
}

#[test]
fn reopen_requires_matching_version_ticket_and_visible_window() {
    let d = tempfile::tempdir().unwrap();
    let mut ctx = Context::open(d.path(), &d.path().join("profile"), false, None).unwrap();
    ctx.production = true;
    ctx.installed = true;
    ctx.set("update", json!({"phase":"idle"}));
    fs::create_dir_all(root(&ctx)).unwrap();
    let receipt = root(&ctx).join("install-receipt.txt");
    let ticket = id();
    let time = chrono::Utc::now().timestamp() + 60;
    let value = format!("{}|installed|{ticket}", ctx.version);
    fs::write(&receipt, &value).unwrap();
    ctx.set("reopen", json!([id(), time]));
    status(&ctx, true).unwrap();
    assert_eq!(fs::read_to_string(&receipt).unwrap(), value);
    ctx.set("reopen", json!([ticket, time]));
    status(&ctx, false).unwrap();
    assert_eq!(fs::read_to_string(&receipt).unwrap(), value);
    assert_eq!(
        status(&ctx, true).unwrap()["lastInstall"]["stage"],
        "reopened"
    );
    assert_eq!(
        fs::read_to_string(&receipt).unwrap(),
        format!("{}|reopened|{ticket}", ctx.version)
    );
}
