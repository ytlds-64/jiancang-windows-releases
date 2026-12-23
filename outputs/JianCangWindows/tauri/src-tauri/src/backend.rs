use super::native;
use serde_json::Value;
use std::path::Path;
use tauri::http::{header, Method, Request, Response, StatusCode};

const MEDIA_CHUNK: u64 = 8 * 1024 * 1024;
pub struct Backend(native::Context);

impl Backend {
    pub fn launch(
        root: &Path,
        profile: &Path,
        installed: bool,
        downloads: Option<&Path>,
    ) -> Result<Self, String> {
        let context = native::Context::open(root, profile, installed, downloads)?;
        context.start();
        Ok(Self(context))
    }
    pub async fn call(&self, name: &str, args: Vec<Value>) -> Result<Value, String> {
        let ctx = self.0.clone();
        let name = name.to_owned();
        tauri::async_runtime::spawn_blocking(move || ctx.call(&name, &args))
            .await
            .map_err(|_| "素材操作中断，请重试。".to_owned())?
    }
    pub async fn media(&self, request: &Request<Vec<u8>>) -> Result<Response<Vec<u8>>, StatusCode> {
        let path = request.uri().path().to_owned();
        if !valid_media_path(&path) {
            return Err(StatusCode::NOT_FOUND);
        }
        let range = media_range(request);
        let head = request.method() == Method::HEAD;
        let poster = poster_request(request).map(|(a, b)| (a.to_owned(), b.to_owned()));
        let seek = request.uri().query().and_then(|q| {
            q.split('&').find_map(|v| {
                v.strip_prefix("seekAt=")
                    .filter(|s| s.len() <= 9)?
                    .parse::<u32>()
                    .ok()
            })
        });
        let ctx = self.0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            native::media::serve_poster(
                &ctx,
                &path,
                range.as_ref().and_then(|h| h.to_str().ok()),
                head,
                seek,
                poster.as_ref().map(|(a, b)| (a.as_str(), b.as_str())),
            )
        })
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    }
}
impl Drop for Backend {
    fn drop(&mut self) {
        self.0.close();
    }
}

fn poster_request(request: &Request<Vec<u8>>) -> Option<(&str, &str)> {
    let uri = request.uri();
    if request.method() != Method::GET
        || !(uri.path().starts_with("/thumbnail/") || uri.path().starts_with("/import-thumbnail/"))
    {
        return None;
    }
    let mut token = None;
    let mut priority = None;
    for (name, value) in uri
        .query()?
        .split('&')
        .filter_map(|part| part.split_once('='))
    {
        match name {
            "posterRequest"
                if value.len() == 32
                    && value
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)) =>
            {
                token = Some(value);
            }
            "posterPriority" if matches!(value, "viewport" | "prefetch") => priority = Some(value),
            _ => {}
        }
    }
    Some((token?, priority?))
}

fn media_range(request: &Request<Vec<u8>>) -> Option<header::HeaderValue> {
    let supplied = request.headers().get(header::RANGE);
    if request.method() != Method::GET {
        return supplied.cloned();
    }
    let stream = request.uri().path().starts_with("/video/")
        || request.uri().path().starts_with("/trim-preview/")
        || request.uri().path().starts_with("/live-motion/")
        || request
            .uri()
            .query()
            .is_some_and(|query| query.split('&').any(|part| part.starts_with("media=")));
    if let Some(value) = supplied {
        // Keep exact small PDF ranges and suffix ranges. Open-ended video
        // ranges continue as the browser asks for subsequent byte offsets.
        let parsed = value
            .to_str()
            .ok()
            .and_then(|value| value.strip_prefix("bytes="))
            .and_then(|value| value.split_once('-'));
        if stream {
            if let Some((start, end)) = parsed {
                if let Ok(start) = start.parse::<u64>() {
                    let limit = start.saturating_add(MEDIA_CHUNK - 1);
                    if end.is_empty() || end.parse::<u64>().is_ok_and(|last| last > limit) {
                        return format!("bytes={start}-{limit}").parse().ok();
                    }
                }
            }
        }
        Some(value.clone())
    } else if stream {
        format!("bytes=0-{}", MEDIA_CHUNK - 1).parse().ok()
    } else {
        None
    }
}

fn valid_media_path(path: &str) -> bool {
    let Some(path) = path.strip_prefix('/') else {
        return false;
    };
    let mut fields = path.split('/');
    let (Some(role), Some(library), Some(asset), None) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return false;
    };
    let asset_length = match role {
        "import-thumbnail" => 32,
        "thumbnail" | "original" | "video" | "live-motion" | "board-image" | "palette-image"
        | "edit-image" | "pdf-original" | "text-preview" | "trim-preview" => 64,
        _ => return false,
    };
    !library.is_empty()
        && library.len() <= 64
        && library
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        && asset.len() == asset_length
        && asset.bytes().all(|byte| byte.is_ascii_hexdigit())
}
