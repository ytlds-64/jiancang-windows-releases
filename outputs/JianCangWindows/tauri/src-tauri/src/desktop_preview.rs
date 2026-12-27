// A resizable, reusable preview is independent of the pinned reference images.
// Only the current item is readable from this webview. All library navigation
// remains in the main renderer, in its current sort/filter order.
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

pub(crate) const LABEL: &str = "desktop-preview";

#[derive(Default)]
pub struct Preview {
    item: Mutex<Option<Item>>,
    creating: AtomicBool,
}

#[derive(Clone)]
struct Item {
    path: String,
    bytes: u64,
    position: u64,
    total: u64,
    present: bool,
    name: String,
    kind: &'static str,
    role: &'static str,
}

impl Item {
    fn read(args: &[Value]) -> Result<Self, String> {
        let data = args.first().ok_or("请选择素材。")?;
        let path = crate::reference::reference_path(
            data["library"].as_str().unwrap_or_default(),
            data["asset"].as_str().unwrap_or_default(),
        )?;
        let (kind, role) = match data["kind"].as_str() {
            Some("video") => ("video", "video"),
            Some("image") => ("image", "original"),
            Some("audio") => ("audio", "original"),
            Some("document") => ("document", "text-preview"),
            Some("pdf") => ("pdf", "pdf-original"),
            Some("thumbnail") => ("image", "thumbnail"),
            _ => return Err("暂不支持独立预览此格式。".into()),
        };
        let name = data["name"]
            .as_str()
            .unwrap_or("见藏预览")
            .chars()
            .filter(|ch| !ch.is_control())
            .take(200)
            .collect();
        Ok(Self {
            path,
            bytes: data["bytes"].as_u64().unwrap_or_default(),
            position: data["position"].as_u64().unwrap_or_default(),
            total: data["total"].as_u64().unwrap_or_default(),
            present: data["present"] == true,
            name,
            kind,
            role,
        })
    }

    fn allows(&self, path: &str) -> bool {
        path.strip_prefix("/thumbnail") == Some(self.path.as_str())
            || path
                .strip_prefix('/')
                .and_then(|p| p.strip_prefix(self.role))
                == Some(self.path.as_str())
    }
}

pub fn allows_media(app: &AppHandle, label: &str, path: &str) -> bool {
    label == LABEL
        && app
            .state::<Preview>()
            .item
            .lock()
            .ok()
            .is_some_and(|item| item.as_ref().is_some_and(|i| i.allows(path)))
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

fn document(url: &tauri::Url) -> bool {
    crate::trusted_origin(url)
        && url.path() == "/desktop-preview.html"
        && url.query().is_none()
        && url.fragment().is_none()
}

pub fn open(app: &AppHandle, args: &[Value], explicit: bool) -> Result<Value, String> {
    let state = app.state::<Preview>();
    let window = app.get_webview_window(LABEL);
    if !explicit && window.is_none() && !state.creating.load(Ordering::Acquire) {
        return Ok(json!({"open": false}));
    }
    let item = Item::read(args)?;
    *state.item.lock().map_err(|_| "独立预览不可用。")? = Some(item);
    if let Some(window) = window {
        let _ = window.eval("window.dispatchEvent(new Event('preview-change'))");
        if explicit {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    } else if !state.creating.swap(true, Ordering::AcqRel) {
        let result =
            WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("desktop-preview.html".into()))
                .title("见藏 · 独立预览")
                .inner_size(860.0, 640.0)
                .visible(!cfg!(windows))
                .min_inner_size(320.0, 240.0)
                .prevent_overflow()
                .center()
                .use_https_scheme(true)
                .disable_drag_drop_handler()
                .on_navigation(document)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build();
        state.creating.store(false, Ordering::Release);
        let preview = result.map_err(|_| "无法打开独立预览。")?;
        #[cfg(windows)]
        if crate::window_memory::place_preview(&preview).is_err() {
            let _ = preview.destroy();
            return Err("无法显示独立预览。".into());
        }
        let handle = app.clone();
        preview.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                if let Some(main) = handle.get_webview_window("main") {
                    let _ = main.eval("window.dispatchEvent(new Event('preview-closed'))");
                }
            }
        });
        if app.get_webview_window("main").is_none() {
            let _ = preview.destroy();
        }
    }
    Ok(json!({"ok":true,"open":true}))
}

fn move_display(window: &WebviewWindow) -> Result<(), String> {
    let displays = window
        .available_monitors()
        .map_err(|_| "无法读取显示器。")?;
    if displays.len() < 2 {
        return Err("当前仅连接了一台显示器。".into());
    }
    let here = window.current_monitor().ok().flatten();
    let index = displays
        .iter()
        .position(|d| here.as_ref().is_some_and(|h| d.position() == h.position()))
        .map_or(0, |i| (i + 1) % displays.len());
    let target = &displays[index];
    let area = target.work_area();
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        window.unmaximize().map_err(|_| "还原窗口失败。")?;
    }
    let prior = window.outer_size().map_err(|_| "无法读取窗口尺寸。")?;
    let scale = target.scale_factor() / window.scale_factor().unwrap_or(1.);
    let width = ((prior.width as f64 * scale) as u32).min(area.size.width);
    let height = ((prior.height as f64 * scale) as u32).min(area.size.height);
    let position = PhysicalPosition::new(
        area.position.x + ((area.size.width - width) / 2) as i32,
        area.position.y + ((area.size.height - height) / 2) as i32,
    );
    window
        .set_position(position)
        .map_err(|_| "无法移动预览窗口。")?;
    let frame = window
        .outer_size()
        .ok()
        .zip(window.inner_size().ok())
        .map(|(a, b)| {
            (
                a.width.saturating_sub(b.width),
                a.height.saturating_sub(b.height),
            )
        })
        .unwrap_or_default();
    let _ = window.set_size(PhysicalSize::new(
        width.saturating_sub(frame.0),
        height.saturating_sub(frame.1),
    ));
    if maximized {
        let _ = window.maximize();
    }
    Ok(())
}

#[tauri::command]
pub async fn preview_command(window: WebviewWindow, action: String) -> Result<Value, String> {
    if window.label() != LABEL || !window.url().is_ok_and(|url| document(&url)) {
        return Err("仅独立预览窗口可用。".into());
    }
    match action.as_str() {
        "current" => {
            let item = window
                .state::<Preview>()
                .item
                .lock()
                .map_err(|_| "素材不可用。")?
                .clone()
                .ok_or("素材不可用。")?;
            let _ = window.set_title(&format!("{} · 见藏", item.name));
            return Ok(
                json!({"path":item.path,"kind":item.kind,"role":item.role,"name":item.name,"bytes":item.bytes,
                    "position":item.position,"total":item.total,"present":item.present}),
            );
        }
        "present" => {
            let main = window.get_webview_window("main").ok_or("主窗口已关闭。")?;
            let main_display = main.current_monitor().ok().flatten();
            let here = window.current_monitor().ok().flatten();
            let same = main_display.as_ref().zip(here.as_ref())
                .is_some_and(|(a, b)| a.position() == b.position());
            let multiple = window.available_monitors().is_ok_and(|list| list.len() > 1);
            if same && multiple {
                move_display(&window)?;
            }
            window.set_fullscreen(true).map_err(|_| "无法全屏审片。")?;
            if multiple && main_display.is_some() && here.is_some() {
                let _ = main.set_focus();
            }
        }
        "restore" => window.set_fullscreen(false).map_err(|_| "无法退出全屏。")?,
        "screen" => {
            let full = window.is_fullscreen().unwrap_or(false);
            if full {
                window.set_fullscreen(false).map_err(|_| "无法退出全屏。")?;
            }
            let moved = move_display(&window);
            if full {
                window.set_fullscreen(true).map_err(|_| "无法恢复全屏。")?;
            }
            moved?;
        }
        "close" => window.destroy().map_err(|_| "无法关闭窗口。")?,
        "prev" | "next" => {
            let main = window.get_webview_window("main").ok_or("主窗口已关闭。")?;
            main.eval(if action == "next" {
                "window.dispatchEvent(new CustomEvent('preview-step',{detail:1}))"
            } else {
                "window.dispatchEvent(new CustomEvent('preview-step',{detail:-1}))"
            })
            .map_err(|_| "切换素材失败。")?;
        }
        _ => return Err("未知操作。".into()),
    }
    Ok(json!({"ok":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_only_serves_current_item_and_expected_media_type() {
        let id = "a".repeat(64);
        let item = Item::read(&[json!({"library":"abc-def","asset":id,"kind":"video"})]).unwrap();
        assert!(item.allows(&format!("/video/abc-def/{id}")));
        assert!(item.allows(&format!("/thumbnail/abc-def/{id}")));
        assert!(!item.allows(&format!("/original/abc-def/{id}")));
        assert!(!item.allows(&format!("/video/abc/{id}")));
        assert!(!item.allows(&format!("/video/abc-def/{id}0")));
        assert!(Item::read(&[json!({"library":"../ab","asset":id,"kind":"video"})]).is_err());
    }
}
