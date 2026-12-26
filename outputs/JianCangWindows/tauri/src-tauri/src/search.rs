mod index;

use index::{Request, Session};
use std::sync::{Arc, Mutex};
use tauri::{ipc::Response, Manager, State, WebviewWindow};

#[derive(Default)]
pub(crate) struct SearchState(Arc<Mutex<Session>>);

#[tauri::command]
pub(crate) async fn search_index(
    window: WebviewWindow,
    state: State<'_, SearchState>,
    request: Request,
) -> Result<Response, String> {
    if window.label() != "main"
        || !window
            .url()
            .ok()
            .is_some_and(|url| super::trusted_origin(&url))
    {
        return Err("请从见藏窗口内操作。".into());
    }

    // The renderer serializes changes. A competing request can use the existing
    // JS matcher instead of queueing work for an obsolete generation.
    let path = window
        .path()
        .app_cache_dir()
        .ok()
        .map(|d| d.join("search-postings-v1.bin"));
    let shared = Arc::clone(&state.inner().0);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut session = shared.try_lock().map_err(|_| "搜索索引忙")?;
        session.cache_path = path;
        session.apply(request)
    })
    .await
    .map_err(|_| "搜索计算中断")??;
    Ok(Response::new(result))
}
