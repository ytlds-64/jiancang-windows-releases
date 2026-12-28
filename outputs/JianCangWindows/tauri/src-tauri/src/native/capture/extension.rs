// Only the two directories managed by JianCang are eligible. Never touch a browser profile.
use super::*;
const DIR: &str = "browser-extension";
const MANIFEST: &str = "manifest.json";
const FILES: &[&str] = &[
    "background.js",
    "collector.js",
    "capture-audio.html",
    "capture-audio.js",
    "capture-success.wav",
    "icon.png",
    "options.css",
    "options.html",
    "options.js",
    MANIFEST,
];

fn version(s: &str) -> Option<[u16; 4]> {
    let mut v = [0; 4];
    for (i, part) in s.split('.').enumerate() {
        if !part.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        *v.get_mut(i)? = part.parse().ok()?;
    }
    Some(v)
}
fn manifest(dir: &Path) -> Answer {
    let m = read_json(&safe_join(dir, MANIFEST)?)?;
    if m["manifest_version"] != 3
        || !m["key"].is_string()
        || string(&m["key"]).is_empty()
        || version(string(&m["version"])).is_none()
    {
        return Err("扩展清单异常，请检查扩展目录。".into());
    }
    Ok(m)
}
fn replace(path: &Path, data: &[u8]) -> Result<(), String> {
    let mut f =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(ERR)?).map_err(|e| e.to_string())?;
    f.write_all(data)
        .and_then(|_| f.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    f.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}
fn sync(src: &Path, dst: &Path, create: bool) -> Result<(), String> {
    let bundle = manifest(src)?;
    if !dst.exists() && !create {
        return Ok(());
    }
    if dst.exists() && safe_join(dst, MANIFEST)?.exists() {
        let old = manifest(dst)?;
        if old["key"] != bundle["key"] {
            return Err("此文件夹中的扩展标识不匹配，未覆盖。".into());
        }
        if version(string(&old["version"])) > version(string(&bundle["version"])) {
            return Ok(());
        }
    } else if dst.exists()
        && fs::read_dir(dst)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
    {
        return Err("已有文件夹缺少扩展清单，未覆盖。请检查文件夹。".into());
    } else if !create {
        return Ok(());
    }
    // Read all inputs before any visible change. Manifest is the last file committed.
    let mut changes = vec![];
    for file in FILES {
        let target = safe_join(dst, file)?;
        let bytes = fs::read(safe_join(src, file)?)
            .map_err(|_| format!("安装包缺少 {file}，未更新扩展。"))?;
        let before = if target.exists() {
            Some(fs::read(&target).map_err(|e| e.to_string())?)
        } else {
            None
        };
        if before.as_ref() != Some(&bytes) {
            changes.push((target, before, bytes))
        }
    }
    if changes.is_empty() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for (i, (target, _, data)) in changes.iter().enumerate() {
        if let Err(why) = replace(target, data) {
            for (file, old, _) in changes[..i].iter().rev() {
                if let Some(data) = old {
                    let _ = replace(file, data);
                } else {
                    let _ = fs::remove_file(file);
                }
            }
            return Err(format!(
                "扩展更新未完成，关闭正在使用文件的程序后重试。{why}"
            ));
        }
    }
    Ok(())
}
fn legacy(c: &Context) -> Option<PathBuf> {
    if !cfg!(windows) || c.profile.file_name()?.to_str()? != "com.jiancang.desktop.tauri" {
        return None;
    }
    let path = safe_join(c.profile.parent()?, "见藏/browser-extension").ok()?;
    path.is_dir().then_some(path)
}
pub(super) fn refresh(c: &Context, create: bool) -> Result<PathBuf, String> {
    let src = safe_join(&c.root, DIR)?;
    let dst = safe_join(&c.profile, DIR)?;
    c.take("extension-error");
    if let Some(old) = legacy(c) {
        if manifest(&old).is_ok() {
            if let Err(e) = sync(&src, &old, false) {
                c.set("extension-error", json!(e))
            }
        }
    }
    if create || dst.is_dir() {
        if let Err(e) = sync(&src, &dst, create) {
            c.set("extension-error", json!(e));
            return Err(e);
        }
    }
    Ok(dst)
}
pub(super) fn report(c: &Context) -> Value {
    let installed = |dir: &Path| {
        safe_join(dir, DIR)
            .ok()
            .and_then(|p| manifest(&p).ok())
            .map(|m| m["version"].clone())
    };
    json!({"bundled":installed(&c.root),"local":installed(&c.profile),"legacy":legacy(c).and_then(|p|manifest(&p).ok()).map(|m|m["version"].clone()),"client":c.get("extension-client"),"issue":c.get("extension-error")})
}
pub(super) fn client(c: &Context, b: &Value) {
    let v = string(&b["extensionVersion"]);
    c.set(
        "extension-client",
        json!({"version":version(v).map(|_|v),"time":chrono::Utc::now().timestamp_millis()}),
    );
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upgrade_preserves_identity_newer_files_and_unrelated_content() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("src");
        let dst = tmp.path().join("dst");
        fs::create_dir(&src).unwrap();
        for file in FILES {
            fs::write(src.join(file), "payload").unwrap()
        }
        let write = |dir: &Path, v: &str, key: &str| {
            write_json(
                &dir.join(MANIFEST),
                &json!({"version":v,"manifest_version":3,"key":key}),
            )
            .unwrap()
        };
        write(&src, "1.4.11", "a");
        sync(&src, &dst, false).unwrap();
        assert!(!dst.exists());
        sync(&src, &dst, true).unwrap();
        fs::write(dst.join("other"), "keep").unwrap();
        for v in ["1.4.8", "1.4.10"] {
            write(&dst, v, "a");
            fs::write(dst.join("collector.js"), "old").unwrap();
            sync(&src, &dst, false).unwrap();
            assert_eq!(manifest(&dst).unwrap()["version"], "1.4.11");
            assert_eq!(
                fs::read_to_string(dst.join("collector.js")).unwrap(),
                "payload"
            );
        }
        write(&dst, "1.4.12", "a");
        fs::write(dst.join("collector.js"), "new").unwrap();
        sync(&src, &dst, true).unwrap();
        assert_eq!(fs::read_to_string(dst.join("collector.js")).unwrap(), "new");
        write(&dst, "1.4.8", "b");
        assert!(sync(&src, &dst, true).is_err());
        write(&dst, "1.4.8", "a");
        fs::remove_file(src.join("icon.png")).unwrap();
        assert!(sync(&src, &dst, true).is_err());
        assert_eq!(manifest(&dst).unwrap()["version"], "1.4.8");
        assert_eq!(fs::read_to_string(dst.join("collector.js")).unwrap(), "new");
        assert_eq!(fs::read_to_string(dst.join("other")).unwrap(), "keep");
    }
}
