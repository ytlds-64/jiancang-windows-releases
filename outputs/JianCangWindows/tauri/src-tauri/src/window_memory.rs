// Store only the main window's normal client size, in logical units. Monitor
// coordinates can become invalid when a laptop is undocked between launches.
#[cfg_attr(windows, derive(serde::Deserialize, serde::Serialize))]
#[derive(Debug, Clone, Copy, PartialEq)]
struct Layout {
    width: f64,
    height: f64,
    maximized: bool,
}

impl Layout {
    fn valid(&self) -> bool {
        (1.0..=65_535.0).contains(&self.width) && (1.0..=65_535.0).contains(&self.height)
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
        };
        if next.valid() {
            *self = next;
        }
    }
}

#[cfg(windows)]
mod native {
    use super::Layout;
    use std::{fs, io::Read, path::PathBuf, sync::Mutex};
    use tauri::{App, AppHandle, Manager, Window, WindowEvent};

    struct Memory {
        path: PathBuf,
        original: Option<Layout>,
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
        if let Some(saved) = original {
            config.width = saved.width.max(config.min_width.unwrap_or(1.0));
            config.height = saved.height.max(config.min_height.unwrap_or(1.0));
            config.maximized = saved.maximized;
        }
        app.manage(Memory {
            path,
            original,
            current: Mutex::new(Layout {
                width: config.width,
                height: config.height,
                maximized: config.maximized,
            }),
        });
    }

    // Keep resizing free of disk I/O. Tauri supplies physical client bounds.
    pub fn observe(window: &Window, event: &WindowEvent) {
        let (size, scale) = match event {
            WindowEvent::Resized(size) => (size, window.scale_factor().ok()),
            WindowEvent::ScaleFactorChanged {
                new_inner_size,
                scale_factor,
                ..
            } => (new_inner_size, Some(*scale_factor)),
            _ => return,
        };
        let (Some(memory), Some(scale)) = (window.try_state::<Memory>(), scale) else {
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
pub use native::{observe, restore, save};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cross_display_sizes_round_trip_in_logical_points() {
        let mut layout = Layout {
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
