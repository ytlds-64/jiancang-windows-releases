use super::*;
mod extension;
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use std::{io::Read, thread, time::Duration};
use tiny_http::{Header, Method, Request, Response, Server};
const ORIGIN: &str = "chrome-extension://ffjckdkohemfaljccoclgbonjhcpiodm";
const ADDR: &str = "127.0.0.1:47181";
const ERR: &str = "请先连接浏览器并确认采集位置。";
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn store(c: &Context, key: &str, v: Value) -> Result<(), String> {
    let path = c.profile.join(format!("{key}.json"));
    write_json(&path, &v)?;
    c.set(key, v);
    Ok(())
}
const CFG: &str = "browser-capture";
const HIST: &str = "browser-capture-history";
const RULES: &str = "browser-capture-rules";
fn target(c: &Context, selection: &Value) -> Answer {
    let l = c.library()?;
    let t = selection["targetId"].as_str().ok_or(ERR)?;
    let e = l.entry(t)?;
    if e["kind"] != "local" && !(e["kind"] == "jiancang" && e["syncWritable"] == true)
        || selection["libraryId"].is_string() && selection["libraryId"] != e["libraryId"]
    {
        return Err(ERR.into());
    }
    let mut dest = string(&e["name"]).to_owned();
    if let Some(k) = selection["collectionId"].as_str() {
        let v = l
            .collections(t)
            .iter()
            .find(|row| row["id"] == k)
            .ok_or(ERR)?;
        dest.push_str(" / ");
        dest.push_str(string(&v["name"]));
    }
    Ok(
        json!({"ok":true,"target":{"targetId":t,"libraryId":e["libraryId"],"collectionId":selection["collectionId"]},"destination":dest}),
    )
}
fn available(c: &Context) -> Answer {
    let l = c.library()?;
    let mut libs = vec![];
    for e in l
        .entries()
        .iter()
        .filter(|v| v["kind"] == "local" || v["kind"] == "jiancang" && v["syncWritable"] == true)
    {
        let t = string(&e["id"]);
        if l.snapshot_revision(t).is_none() {
            continue;
        }
        let cols: Vec<_> = l
            .collections(t)
            .iter()
            .map(|v| json!({"id":v["id"],"name":v["name"],"parentId":v["parentId"]}))
            .collect();
        libs.push(
            json!({"targetId":t,"libraryId":e["libraryId"],"name":e["name"],"collections":cols}),
        )
    }
    Ok(
        json!({"ok":true,"target":c.get(CFG)["target"],"confirmedCapture":true,"canRouteCapture":true,"canCreate":true,"libraries":libs}),
    )
}
fn status(c: &Context) -> Answer {
    let cfg = c.get(CFG);
    Ok(
        json!({"ok":true,"enabled":cfg["target"].is_object()&&c.get("listening")==true,"target":cfg["target"],"naming":cfg["naming"].as_str().unwrap_or("platformID"),"awaitingDefault":cfg.is_null(),"extension":extension::report(c),"paired":rows(&cfg["tokens"]).len(),"message":string(&c.get("listen-error")),"rules":c.get(RULES),"rulesMessage":"","maximumRules":48}),
    )
}
fn default_target(c: &Context) -> Result<(), String> {
    if c.get(CFG).is_null() {
        let list = available(c)?;
        if let Some(first) = list["libraries"].get(0) {
            store(
                c,
                CFG,
                json!({"target":target(c,first)?["target"],"tokens":[],"naming":"title"}),
            )?
        }
    }
    Ok(())
}
pub fn start(c: &Context) {
    for key in [CFG, HIST, RULES] {
        let path = c.profile.join(format!("{key}.json"));
        if path.exists() {
            match read_json(&path) {
                Ok(v) => c.set(key, v),
                Err(_) => {
                    c.set("listen-error", json!("无法读取采集设置"));
                    return;
                }
            }
        } else if key != CFG {
            c.set(key, json!([]))
        }
    }
    if !c.installed {
        return;
    }
    let _ = extension::refresh(c, false);
    let _ = default_target(c);
    let Ok(server) = Server::http(ADDR) else {
        c.set(
            "listen-error",
            json!("采集端口正在使用，请退出其他版本再打开。"),
        );
        return;
    };
    let server = Arc::new(server);
    c.set("listening", json!(true));
    for _ in 0..4 {
        let srv = server.clone();
        let c = c.clone();
        thread::spawn(move || {
            while !c.stopped() {
                match srv.recv_timeout(Duration::from_millis(500)) {
                    Ok(Some(r)) => serve(&c, r),
                    Ok(None) => (),
                    Err(_) => break,
                }
            }
        });
    }
}
fn authorized(c: &Context, auth: &str) -> bool {
    let Some(token) = auth.strip_prefix("Bearer ").filter(|v| v.len() == 43) else {
        return false;
    };
    let digest = sha256(token.as_bytes());
    let cfg = c.get(CFG);
    cfg["target"].is_object()
        && rows(&cfg["tokens"]).iter().any(|v| {
            let a = string(v).as_bytes();
            a.len() == digest.len()
                && a.iter()
                    .zip(digest.bytes())
                    .fold(0, |x, (u, w)| x | (*u ^ w))
                    == 0
        })
}
fn serve(c: &Context, mut req: Request) {
    let header = |key: &'static str| {
        req.headers()
            .iter()
            .find(|h| h.field.equiv(key))
            .map(|h| h.value.as_str())
            .unwrap_or("")
            .to_owned()
    };
    let reply = |r: Request, code: u16, v: Value| {
        let mut res = Response::from_string(if code == 204 {
            String::new()
        } else {
            v.to_string()
        })
        .with_status_code(code);
        for (k, v) in [
            ("Content-Type", "application/json; charset=utf-8"),
            ("Access-Control-Allow-Origin", ORIGIN),
            ("Access-Control-Allow-Methods", "POST"),
            (
                "Access-Control-Allow-Headers",
                "Authorization, Content-Type",
            ),
            ("Access-Control-Allow-Private-Network", "true"),
            ("Cache-Control", "no-store"),
        ] {
            res.add_header(Header::from_bytes(k, v).unwrap())
        }
        let _ = r.respond(res);
    };
    if header("Host") != ADDR || header("Origin") != ORIGIN {
        return reply(req, 403, json!({"ok":false}));
    }
    if req.method() == &Method::Options {
        return reply(req, 204, Value::Null);
    }
    if req.method() != &Method::Post
        || !header("Content-Type")
            .to_ascii_lowercase()
            .starts_with("application/json")
    {
        return reply(req, 415, json!({"ok":false}));
    }
    let auth = header("Authorization");
    let route = req.url().to_owned();
    if c.get(CFG)["target"].is_null() || route != "/v1/connect" && !authorized(c, &auth) {
        return reply(req, 401, json!({"ok":false,"message":ERR}));
    }
    let limit = if route == "/v1/capture" {
        45 * 1024 * 1024
    } else {
        65536
    };
    let mut bytes = vec![];
    if req
        .as_reader()
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .is_err()
        || bytes.len() as u64 > limit
    {
        return reply(req, 413, json!({"ok":false}));
    }
    let Ok(body) = serde_json::from_slice::<Value>(&bytes) else {
        return reply(req, 400, json!({"ok":false}));
    };
    let result = if route == "/v1/connect" {
        pair(c)
    } else {
        request(c, &route, &body, &auth)
    };
    if result.is_ok() {
        extension::client(c, &body);
    }
    match result {
        Ok(v) => reply(req, 200, v),
        Err(_) => reply(
            req,
            if route == "/v1/capture-status" || route == "/v1/locate" {
                404
            } else {
                409
            },
            json!({"ok":false,"message":"采集未完成，请在见藏中检查。"}),
        ),
    }
}
fn pair(c: &Context) -> Answer {
    let token_id = uuid();
    let key = format!("approved:{token_id}");
    {
        let _g = c.capture_lock.lock().map_err(|_| ERR)?;
        if !c.get("pairing").is_null() || rows(&c.get(CFG)["tokens"]).len() >= 8 {
            return Err(ERR.into());
        }
        c.set("pairing", json!({"id":token_id}))
    }
    for _ in 0..450 {
        if c.stopped() || c.get(&key).is_boolean() {
            break;
        }
        thread::sleep(Duration::from_millis(200))
    }
    let _g = c.capture_lock.lock().map_err(|_| ERR)?;
    if c.take("pairing")["id"] != token_id || c.take(&key) != true || c.stopped() {
        return Err(ERR.into());
    }
    let mut cfg = c.get(CFG);
    if cfg["target"].is_null() {
        return Err(ERR.into());
    }
    let token = URL_SAFE_NO_PAD.encode(
        [
            uuid::Uuid::new_v4().into_bytes(),
            uuid::Uuid::new_v4().into_bytes(),
        ]
        .concat(),
    );
    cfg["tokens"]
        .as_array_mut()
        .ok_or(ERR)?
        .push(json!(sha256(token.as_bytes())));
    store(c, CFG, cfg)?;
    Ok(json!({"ok":true,"token":token}))
}
fn addresses(body: &Value) -> Vec<reqwest::Url> {
    ["sourceLink", "pageURL", "url"]
        .iter()
        .filter_map(|k| intake::web_url(string(&body[*k])).ok())
        .collect()
}
fn route(c: &Context, b: &Value) -> Answer {
    if b["target"].is_object() {
        return target(c, &b["target"]);
    }
    let urls = addresses(b);
    for rule in rows(&c.get(RULES)) {
        let domain = string(&rule["domain"]).to_lowercase();
        let word = string(&rule["keyword"]).to_lowercase();
        let kind = string(&rule["kind"]);
        if rule["enabled"] != true
            || !(kind == "any"
                || b["kind"] == kind
                || b["kind"] == "image"
                    && urls.last().is_some_and(|u| {
                        u.path()
                            .to_lowercase()
                            .replace(".jpeg", ".jpg")
                            .ends_with(&format!(".{kind}"))
                    }))
        {
            continue;
        }
        if !domain.is_empty()
            && !urls.iter().any(|v| {
                v.host_str()
                    .is_some_and(|s| s == domain || s.ends_with(&format!(".{domain}")))
            })
        {
            continue;
        }
        if !word.is_empty()
            && !urls
                .iter()
                .any(|v| v.as_str().to_lowercase().contains(&word))
        {
            continue;
        }
        let mut r = target(c, &rule["target"])?;
        r["tags"] = rule["tags"].clone();
        r["ruleName"] = rule["name"].clone();
        return Ok(r);
    }
    target(c, &c.get(CFG)["target"])
}
fn readable_title(raw: &str) -> Option<String> {
    let line = raw.lines().map(str::trim).find(|s| !s.is_empty())?;
    let text = line
        .split("http")
        .next()?
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let text = text
        .trim()
        .trim_end_matches(" - 小红书")
        .trim_end_matches(" - 抖音")
        .trim_matches([' ', '.']);
    if matches!(
        text.to_ascii_lowercase().as_str(),
        "" | "图片"
            | "图像"
            | "浏览器采集"
            | "小红书"
            | "抖音"
            | "image"
            | "photo"
            | "img"
            | "untitled"
    ) || text.contains("base64,")
    {
        return None;
    }
    let clean: String = text
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(*c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
        })
        .take(96)
        .collect();
    let name = clean.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    // Captions can be a single emoji or a ZWJ sequence. Test for a visible
    // base character and keep the original sequence, including selectors.
    static PICTOGRAPH: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    (name.chars().any(char::is_alphanumeric)
        || PICTOGRAPH
            .get_or_init(|| regex::Regex::new(r"[\p{Extended_Pictographic}\p{Regional_Indicator}]").unwrap())
            .is_match(&name))
    .then_some(name)
}

fn image_title(b: &Value) -> String {
    let url = intake::web_url(string(&b["url"])).ok();
    let title = ["title", "postNote", "pageTitle"]
        .iter()
        .find_map(|k| readable_title(string(&b[*k])))
        .or_else(|| {
            let file = url.as_ref()?.path_segments()?.next_back()?;
            let (stem, ext) = file.rsplit_once('.')?;
            if !matches!(
                ext.to_ascii_lowercase().as_str(),
                "jpg" | "jpeg" | "webp" | "png" | "gif" | "avif" | "bmp" | "heic"
            ) || stem.len() > 160
            {
                return None;
            }
            let decoded =
                url::form_urlencoded::parse(format!("f={}", stem.replace('+', "%2B")).as_bytes())
                    .next()?
                    .1
                    .into_owned();
            if decoded.len() >= 16 && decoded.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
                return None;
            }
            readable_title(&decoded)
        });
    let mut name = title.unwrap_or_else(|| {
        let site = intake::web_url(string(&b["pageURL"])).ok().or(url);
        let host = site
            .as_ref()
            .and_then(|u| u.host_str())
            .unwrap_or("网页图片");
        let media = b["imageData"].as_str().unwrap_or(string(&b["url"]));
        format!(
            "{}-{}",
            host.trim_start_matches("www.")
                .chars()
                .take(70)
                .collect::<String>(),
            &sha256(media.as_bytes())[..8]
        )
    });
    if let Some(n) = b["postIndex"]
        .as_u64()
        .or_else(|| b["batchIndex"].as_u64())
        .filter(|n| (1..=10000).contains(n))
    {
        name.push_str(&format!("-{n:02}"));
    }
    name
}

fn metadata(c: &Context, b: &Value, route: &Value) -> Value {
    let title = string(&b["title"]).chars().take(150).collect::<String>();
    let mut meta = json!({"name":title,"tags":route["tags"],"note":string(&b["postNote"]).chars().take(1800).collect::<String>()});
    if b["kind"] != "image" {
        return meta;
    }
    meta["name"] = json!(image_title(b));
    let urls = addresses(b);
    for url in &urls {
        let host = url.host_str().unwrap_or("");
        let (site, label) = if host == "xiaohongshu.com" || host.ends_with(".xiaohongshu.com") {
            ("xhs", "小红书")
        } else if host == "douyin.com" || host.ends_with(".douyin.com") {
            ("dy", "抖音")
        } else {
            continue;
        };
        let Some(k) =
            url.path().split('/').next_back().filter(|v| {
                (8..=32).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_hexdigit())
            })
        else {
            continue;
        };
        meta["sourceURL"] = json!(url.as_str());
        if let Some(n) = b["postIndex"].as_u64().filter(|n| (1..=200).contains(n)) {
            if n <= 36 {
                meta["postPosition"] = json!({"key":format!("{site}/{k}"),"index":n})
            }
            // The Douyin collector separates the concise caption from the
            // original note with its trailing hashtags. Keep the latter intact.
            let fields = if site == "dy" {
                ["title", "postNote", "pageTitle"]
            } else {
                ["postNote", "title", "pageTitle"]
            };
            let base = fields
                .iter()
                .find_map(|k| readable_title(string(&b[*k])))
                .unwrap_or_default();
            let cfg = c.get(CFG);
            let naming = string(&cfg["naming"]);
            meta["name"] = json!(if !base.is_empty() {
                match naming {
                    "platformTitle" => format!("{label}-{base}-{n:02}"),
                    "title" => format!("{base}-{n:02}"),
                    "titleID" => format!("{base}-{k}-{n:02}"),
                    _ => format!("{label}-{k}-{n}"),
                }
            } else {
                format!("{label}-{k}-{n}")
            });
        }
        return meta;
    }
    if let Some(url) = urls.first() {
        meta["sourceURL"] = json!(url.as_str())
    }
    meta
}
fn request(c: &Context, endpoint: &str, b: &Value, auth: &str) -> Answer {
    if !authorized(c, auth) {
        return Err(ERR.into());
    }
    if endpoint == "/v1/targets" {
        return available(c);
    }
    if endpoint == "/v1/route" {
        return route(c, b);
    }
    if endpoint == "/v1/collection" {
        let r = target(c, &b["target"])?;
        let t = &r["target"];
        let name = string(&b["name"]).trim();
        if name.is_empty() || name.chars().count() > 180 {
            return Err(ERR.into());
        }
        let v = c.library()?.mutate(
            string(&t["targetId"]),
            &json!({"action":"createCollection","name":name,"parentId":t["collectionId"]}),
        )?;
        return Ok(
            json!({"ok":true,"collection":{"id":v["id"],"name":name,"parentId":t["collectionId"]}}),
        );
    }
    let request = b["requestId"].as_str().unwrap_or("");
    if !request.is_empty() && uuid::Uuid::parse_str(request).is_err() {
        return Err(ERR.into());
    }
    let key = if request.is_empty() {
        sha256(uuid().as_bytes())
    } else {
        sha256(format!("{auth}:{}", request.to_lowercase()).as_bytes())
    };
    let _g = c.capture_lock.lock().map_err(|_| ERR)?;
    if !authorized(c, auth) {
        return Err(ERR.into());
    }
    let mut history = c.get(HIST);
    let list = history.as_array_mut().ok_or(ERR)?;
    if let Some(row) = list.iter().find(|v| v["receiptKey"] == key) {
        if endpoint == "/v1/locate" {
            c.set("locateRequest",json!({"id":uuid(),"libraryId":row["target"]["targetId"],"collectionId":row["target"]["collectionId"],"assetId":row["assetId"],"editTitle":b["editTitle"] == true}));
            return Ok(json!({"ok":true}));
        }
        if b["target"].is_object() && b["target"] != row["target"] {
            return Err(ERR.into());
        }
        return Ok(
            json!({"ok":true,"assetId":row["assetId"],"title":row["title"],"target":row["target"],"destination":row["destination"],"existing":true,"message":"已保存到见藏。"}),
        );
    }
    let mut result = route(c, b)?;
    let t = &result["target"];
    let r = string(&t["targetId"]);
    let mut meta = metadata(c, b, &result);
    let asset = if endpoint == "/v1/capture-status" && b["probePost"] == true {
        let state = c.library()?.state();
        let Some(asset) = rows(&state["catalogs"])
            .iter()
            .find(|v| v["libraryId"] == r)
            .and_then(|v| {
                rows(&v["library"]["assets"]).iter().find(|a| {
                    a["trashed"] != true
                        && !meta["postPosition"].is_null()
                        && a["postPosition"] == meta["postPosition"]
                })
            })
        else {
            return Ok(json!({"ok":true,"existing":false}));
        };
        asset.clone()
    } else if endpoint == "/v1/capture" {
        let mut task = || -> Answer {
            let mut source = match string(&b["kind"]) {
                "image" => {
                    let img = b["imageData"].as_str().unwrap_or(string(&b["url"]));
                    if let Some((_, encoded)) = img
                        .split_once(";base64,")
                        .filter(|_| img.starts_with("data:image/"))
                    {
                        intake::buffered(
                            c,
                            &STANDARD.decode(encoded).map_err(|_| ERR)?,
                            "浏览器采集",
                        )?
                    } else {
                        json!({"url":intake::web_url(img)?.as_str(),"kind":"image-url"})
                    }
                }
                "link" | "page" => {
                    json!({"kind":"url","url":intake::web_url(string(&b["url"]))?.as_str()})
                }
                _ => return Err(ERR.into()),
            };
            if meta["name"] == "" {
                meta["name"] = Value::Null
            }
            source["meta"] = meta.clone();
            source["targetLibraryId"] = t["libraryId"].clone();
            let out = intake::do_import(
                c,
                &json!({"targetId":r,"collectionId":t["collectionId"],"id":&key[..32],"batchId":&key[..32],"name":source["name"],"source":source}),
            );
            if let Some(path) = source["path"].as_str() {
                let _ = fs::remove_file(path);
            }
            out
        };
        c.set("captureTasks", json!({"running":1,"failed":0}));
        let out = task();
        c.set(
            "captureTasks",
            json!({"running":0,"failed":if out.is_err(){1}else{0}}),
        );
        out?
    } else {
        return Err(ERR.into());
    };
    let address = intake::web_url(string(&b["url"])).ok().map(String::from);
    list.push(json!({"id":uuid(),"title":asset["name"],"assetId":asset["id"],"receiptKey":key,"kind":b["kind"],"target":t,"destination":result["destination"],"originalURL":asset["sourceURL"],"imageURL":address,"ruleName":result["ruleName"],"tags":result["tags"],"capturedAt":chrono::Utc::now().timestamp_millis(),"width":asset["width"],"height":asset["height"]}));
    if list.len() > 200 {
        list.drain(..list.len() - 200);
    }
    store(c, HIST, history)?;
    c.set("historyRevision", json!(id()));
    result["title"] = asset["name"].clone();
    result["assetId"] = asset["id"].clone();
    result["existing"] = json!(endpoint == "/v1/capture-status");
    result["message"] = json!("已保存到见藏。");
    Ok(result)
}
pub fn handle(c: &Context, name: &str, a: &[Value]) -> Answer {
    let x = arg(a, 0);
    let y = arg(a, 1);
    if name == "browser-capture:worker-state" {
        return Ok(
            json!({"pairing":c.get("pairing"),"locateRequest":c.get("locateRequest"),"historyRevision":c.get("historyRevision"),"captureTasks":c.get("captureTasks")}),
        );
    }
    if name == "browser-capture:worker-resolve" {
        if c.get("pairing")["id"] == *x && x.is_string() {
            c.set(&format!("approved:{}", string(x)), json!(y == true))
        }
        return Ok(json!({"ok":true}));
    }
    let _g = c.capture_lock.lock().map_err(|_| ERR)?;
    match name {
        "browser-capture:history" => {
            let mut records = c.get(HIST);
            if let Some(list) = records.as_array_mut() {
                list.reverse();
                for v in list {
                    if let Some(o) = v.as_object_mut() {
                        o.remove("receiptKey");
                    }
                }
            }
            return Ok(json!({"ok":true,"records":records,"limit":200,"message":""}));
        }
        "browser-capture:extension" => {
            let dir = extension::refresh(c, true)?;
            return Ok(json!({"ok":true,"directory":dir}));
        }
        "browser-capture:copy-history-address" => {
            let key = match string(y) {
                "imageURL" => "imageURL",
                "originalURL" => "originalURL",
                _ => return Err(ERR.into()),
            };
            let history = c.get(HIST);
            let row = rows(&history)
                .iter()
                .find(|row| row["id"] == *x)
                .ok_or(ERR)?;
            return Ok(json!({"ok":true,"url":intake::web_url(string(&row[key]))?.as_str()}));
        }
        "browser-capture:configure" => {
            let t = target(c, x)?;
            let mut cfg = c.get(CFG);
            if !cfg.is_object() {
                cfg = json!({"tokens":[]})
            }
            cfg["target"] = t["target"].clone();
            if x["naming"].is_string() {
                cfg["naming"] = x["naming"].clone()
            }
            store(c, CFG, cfg)?
        }
        "browser-capture:disconnect" => {
            let mut cfg = c.get(CFG);
            cfg["tokens"] = json!([]);
            if x == true {
                cfg["target"] = Value::Null
            }
            c.take("pairing");
            c.take("extension-client");
            store(c, CFG, cfg)?
        }
        "browser-capture:rule-save" | "browser-capture:rule-change" => {
            let mut rules = c.get(RULES);
            let list = rules.as_array_mut().ok_or(ERR)?;
            if name.ends_with("-save") {
                let mut v = x.clone();
                v["target"] = target(c, &x["target"])?["target"].clone();
                if x["id"].is_null() {
                    if list.len() >= 48 {
                        return Err(ERR.into());
                    }
                    v["id"] = json!(uuid());
                    list.push(v)
                } else {
                    *list
                        .iter_mut()
                        .find(|item| item["id"] == x["id"])
                        .ok_or(ERR)? = v
                }
            } else {
                let i = list.iter().position(|v| v["id"] == *x).ok_or(ERR)?;
                match string(y) {
                    "remove" => {
                        list.remove(i);
                    }
                    "toggle" => list[i]["enabled"] = json!(list[i]["enabled"] != true),
                    "up" if i > 0 => list.swap(i, i - 1),
                    "down" if i + 1 < list.len() => list.swap(i, i + 1),
                    _ => return Err(ERR.into()),
                }
            }
            store(c, RULES, rules)?
        }
        "browser-capture:status" => {
            if c.installed {
                default_target(c)?
            }
        }
        _ => return Err(ERR.into()),
    }
    status(c)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn emoji_captions_survive_on_douyin_feed_and_note() {
        let mut feed = json!({
            "kind":"image", "pageURL":"https://www.douyin.com/?recommend=1",
            "title":"🍃☀️🐈", "pageTitle":"抖音图文", "postIndex":7
        });
        assert_eq!(image_title(&feed), "🍃☀️🐈-07");
        feed["postNote"] = feed["title"].take();
        assert_eq!(image_title(&feed), "🍃☀️🐈-07");
        assert_eq!(readable_title("👩‍🎨").as_deref(), Some("👩‍🎨"));
        assert_eq!(readable_title("🇨🇳").as_deref(), Some("🇨🇳"));
        assert_eq!(readable_title("☀").as_deref(), Some("☀"));
        for invalid in ["...", "／", " - ", "␣", "️", "‍", "???", "|||"] {
            assert_eq!(readable_title(invalid), None);
        }
    }
    #[test]
    fn capture_names_are_readable_without_exposing_url_parameters() {
        let mut b = json!({"kind":"image","title":"雪景 / 蓝围巾","pageTitle":"冬日写真 - 小红书","batchIndex":2,"url":"https://img.example.com/%E9%9B%AA.jpg?token=private"});
        assert_eq!(image_title(&b), "雪景 _ 蓝围巾-02");
        b["title"] = json!("图片");
        assert_eq!(image_title(&b), "冬日写真-02");
        b["pageTitle"] = Value::Null;
        assert_eq!(image_title(&b), "雪-02");
        b["url"] = json!("https://img.example.com/abcdef1234567890.jpg?token=private");
        assert!(image_title(&b).starts_with("img.example.com-"));
        assert!(!image_title(&b).contains("private"));
        b["postIndex"] = json!(4);
        assert!(image_title(&b).ends_with("-04"));
    }
    #[test]
    fn capture_approval_rule_route_idempotent_locate() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let ctx = Context::open(&root, &root.join("profile"), false, None).unwrap();
        let state = ctx
            .call("local:create", &[json!("图集"), json!(root)])
            .unwrap();
        let reg = &state["activeLibraryId"];
        start(&ctx);
        ctx.call(
            "browser-capture:configure",
            &[json!({"targetId":reg,"naming":"title"})],
        )
        .unwrap();
        assert!(request(&ctx, "/v1/targets", &Value::Null, "Bearer wrong").is_err());
        let t = ctx.clone();
        let join = thread::spawn(move || pair(&t));
        for _ in 0..50 {
            if ctx.get("pairing")["id"].is_string() {
                break;
            }
            thread::sleep(Duration::from_millis(10))
        }
        let pairing =
            ctx.call("browser-capture:worker-state", &[]).unwrap()["pairing"]["id"].clone();
        ctx.call("browser-capture:worker-resolve", &[pairing, json!(true)])
            .unwrap();
        let auth = format!("Bearer {}", string(&join.join().unwrap().unwrap()["token"]));
        let selection = request(&ctx, "/v1/targets", &json!({}), &auth).unwrap()["target"].clone();
        let collection = request(
            &ctx,
            "/v1/collection",
            &json!({"target":selection,"name":"图文"}),
            &auth,
        )
        .unwrap()["collection"]["id"]
            .clone();
        let mut dest = selection.clone();
        dest["collectionId"] = collection.clone();
        ctx.call("browser-capture:rule-save",&[json!({"target":dest,"domain":"xiaohongshu.com","kind":"image","enabled":true,"name":"图文","tags":["人像"]})]).unwrap();
        let img="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        let b = json!({"kind":"image","imageData":img,"url":"https://cdn.example.com/test.png","pageURL":"https://www.xiaohongshu.com/explore/6a000000005b000020001111","postIndex":1,"postNote":"暮色","requestId":uuid()});
        let saved = request(&ctx, "/v1/capture", &b, &auth).unwrap();
        let result = request(&ctx, "/v1/capture", &b, &auth).unwrap();
        assert_eq!(saved["assetId"], result["assetId"]);
        assert_eq!(saved["target"]["collectionId"], collection);
        let l = ctx.library().unwrap();
        assert_eq!(l.assets("").len(), 1);
        let asset = l.asset("", string(&saved["assetId"])).unwrap();
        assert_eq!(asset["tags"], json!(["人像"]));
        assert_eq!(asset["name"], "暮色-01");
        drop(l);
        let ordinary = json!({"kind":"image","imageData":img,"url":"https://cdn.example.com/image.png","pageURL":"https://example.org/gallery","pageTitle":"冬日写真","batchIndex":2,"requestId":uuid()});
        assert_eq!(
            metadata(&ctx, &ordinary, &Value::Null)["name"],
            "冬日写真-02"
        );
        let mut single = ordinary.clone();
        single["batchIndex"] = Value::Null;
        single["title"] = json!("蓝围巾");
        assert_eq!(metadata(&ctx, &single, &Value::Null)["name"], "蓝围巾");
        let mut feed = json!({
            "kind":"image", "url":"https://cdn.example.com/opaque~tplv-dy-aweme-images-v2_1920_1440_q75.webp",
            "pageURL":"https://www.douyin.com/follow", "pageTitle":"抖音图文",
            "title":"雨后的海岸。", "postNote":"雨后的海岸。#海边", "postIndex":2
        });
        assert_eq!(
            metadata(&ctx, &feed, &Value::Null)["name"],
            "雨后的海岸。-02"
        );
        feed["sourceLink"] = json!("https://www.douyin.com/note/7123456789012345678");
        let named = metadata(&ctx, &feed, &Value::Null);
        assert_eq!(named["name"], "雨后的海岸。-02");
        assert_eq!(named["note"], "雨后的海岸。#海边");
        assert_eq!(named["sourceURL"], feed["sourceLink"]);
        assert_eq!(named["postPosition"]["index"], 2);
        feed["title"] = json!("🍃☀️🐈");
        feed["postIndex"] = json!(7);
        let emoji = metadata(&ctx, &feed, &Value::Null);
        assert_eq!(emoji["name"], "🍃☀️🐈-07");
        assert_eq!(emoji["postPosition"]["index"], 7);
        // Recommendation URLs have no note ID. Exercise actual persisted names,
        // including the return value used by the extension's receipt.
        feed["sourceLink"] = Value::Null;
        feed["pageURL"] = json!("https://www.douyin.com/?recommend=1");
        feed["requestId"] = json!(uuid());
        feed["postNote"] = feed["title"].clone();
        feed["imageData"] = json!("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNwmNEwsTUAAAmMAr9Ogl/NAAAAAElFTkSuQmCC");
        let receipt = request(&ctx, "/v1/capture", &feed, &auth).unwrap();
        assert_eq!(receipt["title"], "🍃☀️🐈-07");
        let library = ctx.library().unwrap();
        let stored = library.asset("", string(&receipt["assetId"])).unwrap();
        assert_eq!(stored["name"], "🍃☀️🐈-07");
        drop(library);
        request(&ctx, "/v1/locate", &b, &auth).unwrap();
        assert_eq!(ctx.get("locateRequest")["assetId"], saved["assetId"]);
        assert_eq!(ctx.get("locateRequest")["editTitle"], false);
        let intent = json!({"requestId":feed["requestId"],"editTitle":true});
        request(&ctx, "/v1/locate", &intent, &auth).unwrap();
        assert_eq!(ctx.get("locateRequest")["assetId"], receipt["assetId"]);
        assert_eq!(ctx.get("locateRequest")["editTitle"], true);
        ctx.call("browser-capture:disconnect", &[json!(true)])
            .unwrap();
        assert!(!authorized(&ctx, &auth));
    }
}
