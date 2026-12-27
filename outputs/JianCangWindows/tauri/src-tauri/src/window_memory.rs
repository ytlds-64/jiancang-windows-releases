// Save normal client size in logical units and the desktop origin in physical
// pixels. Old main-window.json files contain only the size and maximized flag.
#[cfg_attr(windows, derive(serde::Deserialize, serde::Serialize))]
#[derive(Debug, Clone, Copy, PartialEq)]
struct Layout {
    width: f64,
    height: f64,
    maximized: bool,
    position: Option<(i32, i32)>,
}

#[derive(Clone, Copy)]
struct WorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

#[derive(Debug, PartialEq)]
struct Placement {
    origin: (i32, i32),
    size: (u32, u32),
}

impl Layout {
    fn valid(&self) -> bool {
        (1.0..=65_535.0).contains(&self.width) && (1.0..=65_535.0).contains(&self.height)
    }

    fn moved(&mut self, position: (i32, i32), normal_or_max: Option<bool>) {
        if normal_or_max == Some(false) && position != (-32000, -32000) {
            self.position = Some(position);
        }
    }

    // First display is the fallback (normally primary). Pick the work area
    // containing the largest part of the saved window, including negative origins.
    fn placement(&self, displays: &[WorkArea]) -> Option<Placement> {
        let (x, y) = self.position?;
        let mut best = None;
        let mut score = -1_i64;
        for screen in displays {
            if screen.width == 0 || screen.height == 0 || !(0.1..=16.).contains(&screen.scale) {
                continue;
            }
            let w = ((self.width * screen.scale).round() as u32).clamp(1, screen.width);
            let h = ((self.height * screen.scale).round() as u32).clamp(1, screen.height);
            let axis = |pos: i32, start: i32, span: u32, len: u32| {
                let start = i64::from(start);
                let end = start + i64::from(span);
                let pos = i64::from(pos);
                let len = i64::from(len);
                let overlap = ((pos + len).min(end) - pos.max(start)).max(0);
                let fit = pos.clamp(start, end - len);
                let center = start + (end - start - len) / 2;
                (overlap, fit as i32, center as i32)
            };
            let (wide, left, cx) = axis(x, screen.x, screen.width, w);
            let (high, top, cy) = axis(y, screen.y, screen.height, h);
            let overlap = wide * high;
            if overlap > score {
                score = overlap;
                best = Some(Placement {
                    origin: if overlap == 0 { (cx, cy) } else { (left, top) },
                    size: (w, h),
                });
            }
        }
        best
    }

    fn resized(&mut self, size: (u32, u32), scale: f64, normal_or_max: Option<bool>) {
        // Ignore transient fullscreen, minimized and unqueryable windows.
        let Some(maximized) = normal_or_max else {
            return;
        };
        if size.0 == 0 || size.1 == 0 {
            return;
        }
        if maximized {
            self.maximized = true;
            return;
        }
        let next = Self {
            width: f64::from(size.0) / scale,
            height: f64::from(size.1) / scale,
            maximized: false,
            position: self.position,
        };
        if next.valid() {
            *self = next;
        }
    }
}

#[cfg(windows)]
mod native {
    use super::{Layout, WorkArea};
    use std::{fs, io::Read, path::PathBuf, sync::Mutex};
    use tauri::{App, AppHandle, Manager, Window, WindowEvent};
    use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

    use std::sync::atomic::{AtomicBool, Ordering};

    struct Memory {
        main: Slot,
        preview: Slot,
        preview_ready: AtomicBool,
    }

    struct Slot {
        path: PathBuf,
        original: Option<Layout>,
        placement: Option<Layout>,
        current: Mutex<Layout>,
    }

    fn read(path: &PathBuf) -> Option<Layout> {
        let mut bytes = Vec::new();
        fs::File::open(path)
            .ok()?
            .take(513)
            .read_to_end(&mut bytes)
            .ok()?;
        if bytes.len() > 512 {
            return None;
        }
        serde_json::from_slice::<Layout>(&bytes)
            .ok()
            .filter(Layout::valid)
    }

    pub fn restore(app: &App, config: &mut tauri::utils::config::WindowConfig) {
        let Ok(directory) = app.path().app_local_data_dir() else {
            return;
        };
        let path = directory.join("main-window.json");
        let original = read(&path);
        let mut placement = None;
        if let Some(saved) = original {
            config.width = saved.width.max(config.min_width.unwrap_or(1.0));
            config.height = saved.height.max(config.min_height.unwrap_or(1.0));
            // Place the hidden normal window before maximizing it so Windows
            // also remembers the correct monitor and restore-down bounds.
            if saved.position.is_some() && config.visible {
                placement = Some(Layout {
                    width: config.width,
                    height: config.height,
                    ..saved
                });
                config.visible = false;
            }
            config.maximized = saved.maximized && placement.is_none();
        }
        let preview_path = directory.join("preview-window.json");
        let saved_preview = read(&preview_path);
        app.manage(Memory {
            preview_ready: AtomicBool::new(false),
            preview: Slot {
                path: preview_path,
                original: saved_preview,
                placement: None,
                current: Mutex::new(saved_preview.unwrap_or(Layout {
                    width: 860.0,
                    height: 640.0,
                    maximized: false,
                    position: None,
                })),
            },
            main: Slot {
                path,
                original,
                placement,
                current: Mutex::new(Layout {
                    width: config.width,
                    height: config.height,
                    maximized: original.map_or(config.maximized, |saved| saved.maximized),
                    position: original.and_then(|saved| saved.position),
                }),
            },
        });
    }

    pub fn place(window: &WebviewWindow) -> tauri::Result<()> {
        let Some(saved) = window
            .try_state::<Memory>()
            .and_then(|state| state.main.placement)
        else {
            return Ok(());
        };
        position(window, saved)
    }

    pub fn place_preview(window: &WebviewWindow) -> tauri::Result<()> {
        let Some(state) = window.try_state::<Memory>() else {
            return window.show();
        };
        // A new native handle emits resize events while still centered. Do
        // not let these replace the previous monitor or normal bounds.
        let saved = state.preview.current.lock().ok().map(|layout| *layout);
        if let Some(layout) = saved {
            position(window, layout)?;
        } else {
            window.show()?;
        }
        state.preview_ready.store(true, Ordering::Release);
        Ok(())
    }

    fn position(window: &WebviewWindow, saved: Layout) -> tauri::Result<()> {
        let primary = window.primary_monitor().ok().flatten();
        let mut screens = window.available_monitors().unwrap_or_default();
        screens.sort_by_key(|screen| {
            !primary
                .as_ref()
                .is_some_and(|p| p.position() == screen.position())
        });
        let areas: Vec<_> = screens
            .iter()
            .map(|screen| {
                let area = screen.work_area();
                WorkArea {
                    x: area.position.x,
                    y: area.position.y,
                    width: area.size.width,
                    height: area.size.height,
                    scale: screen.scale_factor(),
                }
            })
            .collect();
        if let Some(placement) = saved.placement(&areas) {
            let (x, y) = placement.origin;
            let (w, h) = placement.size;
            let _ = window.set_position(PhysicalPosition::new(x, y));
            let _ = window.set_size(PhysicalSize::new(w, h));
        } else if saved.position.is_none() {
            let _ = window.set_size(tauri::LogicalSize::new(saved.width, saved.height));
        }
        if saved.maximized {
            let _ = window.maximize();
        }
        window.show()
    }

    // Keep resizing free of disk I/O. Tauri supplies physical client bounds.
    pub fn observe(window: &Window, event: &WindowEvent) {
        let Some(state) = window.try_state::<Memory>() else {
            return;
        };
        let memory = match window.label() {
            "main" => &state.main,
            crate::desktop_preview::LABEL => {
                if matches!(event, WindowEvent::Destroyed) {
                    state.preview_ready.store(false, Ordering::Release);
                    return;
                }
                if !state.preview_ready.load(Ordering::Acquire) {
                    return;
                }
                &state.preview
            }
            _ => return,
        };
        if let WindowEvent::Moved(position) = event {
            let state = match (window.is_minimized(), window.is_fullscreen()) {
                (Ok(false), Ok(false)) => window.is_maximized().ok(),
                _ => None,
            };
            if let Ok(mut current) = memory.current.lock() {
                current.moved((position.x, position.y), state);
            }
            return;
        }
        let (size, scale) = match event {
            WindowEvent::Resized(size) => (size, window.scale_factor().ok()),
            WindowEvent::ScaleFactorChanged {
                new_inner_size,
                scale_factor,
                ..
            } => (new_inner_size, Some(*scale_factor)),
            _ => return,
        };
        let Some(scale) = scale else {
            return;
        };
        let maximized = match (window.is_minimized(), window.is_fullscreen()) {
            (Ok(false), Ok(false)) => window.is_maximized().ok(),
            _ => None,
        };
        if let Ok(mut current) = memory.current.lock() {
            current.resized((size.width, size.height), scale, maximized);
        };
    }

    // The main window may already be gone at this point (exit via tray,
    // update or system close). Never query a destroyed HWND here.
    pub fn save(app: &AppHandle) {
        let Some(memory) = app.try_state::<Memory>() else {
            return;
        };
        save_one(&memory.main);
        if memory.preview.original.is_some()
            || memory.preview.current.lock().is_ok_and(|l| {
                l.position.is_some() || l.maximized || l.width != 860.0 || l.height != 640.0
            })
        {
            save_one(&memory.preview);
        }
    }
    fn save_one(memory: &Slot) {
        let Ok(current) = memory.current.lock() else {
            return;
        };
        if Some(*current) == memory.original {
            return;
        }
        let Some(parent) = memory.path.parent() else {
            return;
        };
        let Ok(bytes) = serde_json::to_vec(&*current) else {
            return;
        };
        let temporary = memory.path.with_extension("json.tmp");
        if fs::create_dir_all(parent).is_ok() && fs::write(&temporary, bytes).is_ok() {
            let _ = fs::rename(temporary, &memory.path);
        }
    }
}

#[cfg(windows)]
pub use native::{observe, place, place_preview, restore, save};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_does_not_move_main_on_mixed_scale_displays() {
        let screens = [
            WorkArea {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
                scale: 1.0,
            },
            WorkArea {
                x: 1920,
                y: 0,
                width: 2560,
                height: 1400,
                scale: 1.5,
            },
        ];
        let main = Layout {
            width: 1200.0,
            height: 800.0,
            position: Some((4, 9)),
            maximized: false,
        };
        let mut preview = main;
        preview.moved((2000, 100), Some(false));
        preview.resized((1290, 960), 1.5, Some(false));
        preview.resized((2560, 1400), 1.5, Some(true));
        assert_eq!(main.placement(&screens).unwrap().origin, (4, 9));
        assert_eq!(preview.placement(&screens).unwrap().size, (1290, 960));
        assert_eq!(preview.placement(&screens).unwrap().origin, (2000, 100));
        assert!(preview.maximized && !main.maximized);
    }

    #[test]
    fn restore_work_area_and_dpi_after_undocking() {
        let primary = WorkArea {
            x: 0,
            y: 40,
            width: 1920,
            height: 1040,
            scale: 1.0,
        };
        let left = WorkArea {
            x: -2560,
            y: -200,
            width: 2560,
            height: 1400,
            scale: 1.5,
        };
        let mut layout = Layout {
            width: 1000.,
            height: 660.,
            maximized: false,
            position: None,
        };
        assert_eq!(layout.placement(&[primary]), None);
        layout.moved((-2100, -100), Some(false));
        assert_eq!(
            layout.placement(&[primary, left]),
            Some(Placement {
                origin: (-2100, -100),
                size: (1500, 990)
            })
        );
        assert_eq!(
            layout.placement(&[primary]),
            Some(Placement {
                origin: (460, 230),
                size: (1000, 660)
            })
        );
        layout.moved((1880, 1040), Some(false));
        assert_eq!(layout.placement(&[primary]).unwrap().origin, (920, 420));
        layout.moved((i32::MAX, i32::MIN), Some(false));
        assert_eq!(layout.placement(&[primary]).unwrap().origin, (460, 230));
        assert_eq!(layout.placement(&[]), None);
    }

    #[test]
    fn moved_ignores_transient_bounds_and_maximize_keeps_normal_origin() {
        let mut layout = Layout {
            width: 1100.,
            height: 720.,
            maximized: false,
            position: None,
        };
        layout.moved((82, 113), Some(false));
        layout.moved((-32000, -32000), Some(false));
        layout.moved((0, 0), None);
        layout.moved((-8, -8), Some(true));
        layout.resized((3840, 2180), 2.0, Some(true));
        assert!(layout.maximized);
        assert_eq!(layout.position, Some((82, 113)));
        layout.resized((2200, 1440), 2., Some(false));
        assert_eq!(layout.position, Some((82, 113)));
        let small = WorkArea {
            x: 10,
            y: 30,
            width: 900,
            height: 600,
            scale: 1.25,
        };
        assert_eq!(
            layout.placement(&[small]),
            Some(Placement {
                origin: (10, 30),
                size: (900, 600)
            })
        );
    }

    #[test]
    fn cross_display_sizes_round_trip_in_logical_points() {
        let mut layout = Layout {
            position: None,
            width: 1360.0,
            height: 870.0,
            maximized: false,
        };
        layout.resized((1536, 960), 1.5, Some(false));
        assert_eq!((layout.width, layout.height), (1024.0, 640.0));
        layout.resized((1280, 800), 1.25, Some(false));
        assert_eq!((layout.width, layout.height), (1024.0, 640.0));
        layout.resized((1133, 733), 1.25, Some(false));
        assert_eq!((layout.width * 1.25, layout.height * 1.25), (1133.0, 733.0));
    }

    #[test]
    fn maximize_minimize_and_fullscreen_preserve_restore_bounds() {
        let normal = Layout {
            position: None,
            width: 989.0,
            height: 622.0,
            maximized: false,
        };
        let mut layout = normal;
        layout.resized((3840, 2160), 2.0, None);
        assert_eq!(layout, normal);
        layout.resized((3840, 2070), 2.0, Some(true));
        layout.resized((0, 0), 2.0, Some(false));
        layout.resized((3840, 2160), 2.0, None);
        assert_eq!(
            layout,
            Layout {
                maximized: true,
                ..normal
            }
        );
        layout.resized((989, 622), 1.0, Some(false));
        assert_eq!(layout, normal);
    }

    #[test]
    fn invalid_geometry_does_not_clobber_a_good_size() {
        let original = Layout {
            position: None,
            width: 989.0,
            height: 622.0,
            maximized: true,
        };
        let mut layout = original;
        for scale in [0.0, -1.0, f64::INFINITY, f64::NAN] {
            layout.resized((1024, 640), scale, Some(false));
        }
        layout.resized((0, 512), 1.0, Some(false));
        layout.resized((u32::MAX, 720), 1.0, Some(false));
        assert_eq!(layout, original);
    }
}
