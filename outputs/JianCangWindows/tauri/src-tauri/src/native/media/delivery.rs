//! Durable list of unfinished exports. Never persist a destination capability.
//! Recovery always goes through the normal plan, folder picker and source checks.
use super::*;
use crate::native::{read_json, write_json};
use std::collections::HashSet;

const INVALID_JOB: &str = "队列已变化，请重新打开后台任务。";
fn folder(ctx: &Context) -> Res<PathBuf> {
    work_dir(ctx, "delivery-v1")
}
fn task_path(ctx: &Context, id: &str) -> Res<PathBuf> {
    let key = Uuid::parse_str(id).map_err(|_| INVALID_JOB)?;
    Ok(folder(ctx)?.join(format!("{key}.json")))
}
fn key(item: &Value) -> (&str, &str) {
    (s(&item["registrationId"]), s(&item["id"]))
}

pub(super) fn read(ctx: &Context, id: &str) -> Res<Value> {
    let path = task_path(ctx, id)?;
    let mut snapshot = read_json(&path).map_err(|_| INVALID_JOB)?;
    if snapshot["id"] != id {
        return Err(INVALID_JOB.into());
    }
    let log = path.with_extension("done");
    let done = if log.exists() {
        let bytes = bounded(&log, 512 * 1024)?;
        std::str::from_utf8(&bytes)
            .map_err(|_| INVALID_JOB)?
            .lines()
            .map(|line| line.parse::<usize>().map_err(|_| INVALID_JOB))
            .collect::<Result<HashSet<_>, _>>()?
    } else {
        HashSet::new()
    };
    let list = snapshot["refs"].as_array_mut().ok_or(INVALID_JOB)?;
    let mut i = 0;
    list.retain(|_| {
        let keep = !done.contains(&i);
        i += 1;
        keep
    });
    Ok(snapshot)
}
pub(super) fn pending(ctx: &Context) -> Res<Value> {
    let mut rows = Vec::new();
    for file in folder(ctx)?.read_dir().map_err(|_| WRITE_ERROR)?.flatten() {
        let path = file.path();
        if path.extension().and_then(|v| v.to_str()) != Some("json") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|v| v.to_str()) else {
            continue;
        };
        if let Ok(job) = read(ctx, id) {
            if let Some(items) = job["refs"].as_array() {
                if !items.is_empty() {
                    rows.push(json!({"id":id,"count":items.len(),"created":job["created"],"name":job["name"]}))
                }
            }
        }
    }
    rows.sort_by_key(|item| u(&item["created"]));
    let mut result = json!({"jobs":rows});
    let receipts = recent(ctx)?;
    if !receipts.is_empty() {
        result["recent"] = json!(receipts);
    }
    Ok(result)
}
pub(super) fn remove(ctx: &Context, id: &str) -> Res<Value> {
    let path = task_path(ctx, id)?;
    fs::remove_file(&path).map_err(|_| INVALID_JOB)?;
    let _ = fs::remove_file(path.with_extension("done"));
    let _ = fs::remove_file(path.with_extension("proof"));
    Ok(json!({"ok":true}))
}
pub(super) struct Checkpoint {
    pub(super) id: String,
    log: File,
    receipts: Option<File>,
    proofs: HashMap<usize, Value>,
    versions: Vec<Value>,
    damaged: bool,
}
impl Checkpoint {
    pub(super) fn begin(ctx: &Context, refs: &[Value], options: &Value) -> Res<Self> {
        let mut unique = HashSet::new();
        if refs.is_empty()
            || refs.len() > 20000
            || refs.iter().any(|v| {
                let k = key(v);
                k.0.is_empty() || k.1.is_empty() || !unique.insert(k)
            })
        {
            return Err(INVALID_JOB.into());
        }
        let previous = s(&options["resume"]);
        let mut versions = vec![];
        if !previous.is_empty() {
            let old = read(ctx, previous)?;
            if let Some(prior) = old["versions"]
                .as_array()
                .filter(|rows| rows.len() == refs.len())
            {
                versions = prior.clone();
            }
            if old["target"].is_object() {
                if old["refs"].as_array().map(Vec::as_slice) != Some(refs)
                    || old["layout"] != options["layout"]
                    || old["includeMetadata"] != options["includeMetadata"]
                {
                    return Err("请保持本次交付的素材、文件布局和清单设置不变。".into());
                }
                let log = fs::OpenOptions::new()
                    .append(true)
                    .open(task_path(ctx, previous)?.with_extension("done"))
                    .map_err(|_| WRITE_ERROR)?;
                return Ok(Self {
                    id: previous.to_owned(),
                    log,
                    receipts: None,
                    proofs: HashMap::new(),
                    versions,
                    damaged: false,
                });
            }
            let old = old["refs"].as_array().ok_or(INVALID_JOB)?;
            if !old.iter().map(key).eq(refs.iter().map(key)) {
                return Err(INVALID_JOB.into());
            }
        }
        if versions.is_empty() {
            let lib = ctx.library()?;
            for item in refs {
                let (r, id) = key(item);
                let version = lib
                    .asset(r, id)
                    .ok()
                    .filter(|a| a["available"] == true)
                    .map(|a| revision(&a))
                    .unwrap_or_default();
                versions.push(version);
            }
        }
        let first = key(&refs[0]);
        let name = ctx
            .library()?
            .asset(first.0, first.1)
            .ok()
            .map(|v| v["name"].clone());
        let id = Uuid::new_v4().to_string();
        let path = task_path(ctx, &id)?;
        let log = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(path.with_extension("done"))
            .map_err(|_| WRITE_ERROR)?;
        let snapshot = json!({"id":id,"created":time_ms(),"name":name,"refs":refs,"versions":versions,"layout":options["layout"],"includeMetadata":options["includeMetadata"]});
        write_json(&path, &snapshot)?;
        if !previous.is_empty() {
            if let Err(e) = remove(ctx, previous) {
                drop(log);
                let _ = remove(ctx, &id);
                return Err(e);
            }
        }
        Ok(Self {
            id,
            log,
            receipts: None,
            proofs: HashMap::new(),
            versions,
            damaged: false,
        })
    }
    #[cfg(test)]
    pub(super) fn recorded(&mut self, position: usize) -> Res<()> {
        writeln!(&mut self.log, "{position}")
            .and_then(|_| self.log.flush())
            .map_err(|_| "无法记录进度，请核对已导出的文件。".into())
    }
    pub(super) fn end(self, ctx: &Context, finished: bool) -> Res<()> {
        drop(self.receipts);
        drop(self.log);
        if finished {
            remove(ctx, &self.id)?;
        }
        Ok(())
    }
}
// The destination is never a persisted capability. The picker must provide
// the same parent (or the export folder itself) before any I/O on recovery.
fn fingerprint(path: &Path) -> String {
    sha256(path.as_os_str().as_encoded_bytes())
}
pub(super) fn destination(ctx: &Context, parent: &Path, options: &Value) -> Res<Option<PathBuf>> {
    let id = s(&options["resume"]);
    if id.is_empty() {
        return Ok(None);
    }
    let job = read(ctx, id)?;
    let Some(child) = job["target"]["leaf"].as_str() else {
        return Ok(None);
    };
    if !child.starts_with("见藏导出") || child.contains(['/', '\\']) {
        return Err(INVALID_JOB.into());
    }
    let target = if job["target"]["digest"] == fingerprint(parent) {
        parent.to_path_buf()
    } else {
        super::super::safe_join(parent, child)?
    };
    if job["target"]["digest"] != fingerprint(&target) {
        return Err("请重新选择原保存位置。不会在其他目录重复写入。".into());
    }
    let checked = super::export::outside(ctx, &target)?;
    if checked != target {
        return Err(INVALID_JOB.into());
    }
    Ok(Some(checked))
}

#[cfg(windows)]
pub(super) fn space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            dir: *const u16,
            available: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut available = 0;
    // SAFETY: wide is NUL terminated and the only requested out pointer is live.
    let result = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (result != 0).then_some(available)
}
#[cfg(not(windows))]
pub(super) fn space(_: &Path) -> Option<u64> {
    None
}

fn file_hash(file: &mut File, mut copy: Option<&mut NamedTempFile>) -> Res<String> {
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    loop {
        let n = file.read(&mut buffer).map_err(|_| UNAVAILABLE)?;
        if n == 0 {
            break;
        }
        digest.update(&buffer[..n]);
        if let Some(out) = copy.as_mut() {
            out.write_all(&buffer[..n]).map_err(|_| WRITE_ERROR)?
        }
    }
    Ok(format!("{:x}", digest.finalize()))
}
fn load_proofs(path: &Path) -> Res<HashMap<usize, Value>> {
    let mut proofs = HashMap::new();
    let log = path.with_extension("proof");
    if log.try_exists().map_err(|_| WRITE_ERROR)? {
        let bytes = bounded(&log, 64 * MIB)?;
        for line in bytes.split_inclusive(|b| *b == b'\n') {
            if !line.ends_with(b"\n") {
                // An interrupted append precedes publication. Stop here;
                // the suffix is discarded only on writable recovery.
                break;
            }
            let item: Value = serde_json::from_slice(line).map_err(|_| INVALID_JOB)?;
            let index = item["index"].as_u64().ok_or(INVALID_JOB)? as usize;
            if proofs.insert(index, item).is_some() {
                return Err(INVALID_JOB.into());
            }
        }
    }
    Ok(proofs)
}
fn recent_path(ctx: &Context, id: &str) -> Res<PathBuf> {
    Ok(task_path(ctx, id)?.with_extension("receipt"))
}
fn recent(ctx: &Context) -> Res<Vec<Value>> {
    let path = folder(ctx)?.join("recent.list");
    if !path.try_exists().map_err(|_| WRITE_ERROR)? {
        return Ok(vec![]);
    }
    Ok(read_json(&path)?.as_array().ok_or(INVALID_JOB)?.clone())
}
pub(super) fn recover(ctx: &Context, id: &str) -> Res<Value> {
    let path = recent_path(ctx, id)?;
    if path.try_exists().map_err(|_| WRITE_ERROR)? && !task_path(ctx, id)?.exists() {
        return read_json(&path);
    }
    read(ctx, id)
}
fn revision(asset: &Value) -> Value {
    if asset["mediaRevision"].is_string() {
        asset["mediaRevision"].clone()
    } else {
        json!([asset["byteCount"], asset["fileVersion"], asset["extension"]])
    }
}
impl Checkpoint {
    pub(super) fn bind(&mut self, ctx: &Context, dir: &Path) -> Res<()> {
        let path = task_path(ctx, &self.id)?;
        let mut snapshot = read_json(&path)?;
        if snapshot["target"].is_null() {
            snapshot["target"] =
                json!({"digest":fingerprint(dir),"leaf":dir.file_name().and_then(|n|n.to_str())});
            write_json(&path, &snapshot)?;
        }
        if snapshot["target"]["digest"] != fingerprint(dir) {
            return Err(INVALID_JOB.into());
        }
        self.proofs = load_proofs(&path)?;
        let log = path.with_extension("proof");
        let mut file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .read(true)
            .open(log)
            .map_err(|_| WRITE_ERROR)?;
        let len = file.metadata().map_err(|_| WRITE_ERROR)?.len();
        if len > 0 {
            file.seek(SeekFrom::End(-1)).map_err(|_| WRITE_ERROR)?;
            let mut last = [0u8];
            file.read_exact(&mut last).map_err(|_| WRITE_ERROR)?;
            if last[0] != b'\n' {
                file.rewind().map_err(|_| WRITE_ERROR)?;
                let mut bytes = vec![];
                file.read_to_end(&mut bytes).map_err(|_| WRITE_ERROR)?;
                let end = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
                file.set_len(end as u64).map_err(|_| WRITE_ERROR)?;
                file.sync_all().map_err(|_| WRITE_ERROR)?;
            }
        }
        self.receipts = Some(file);
        Ok(())
    }
    pub(super) fn prior(&self, i: usize) -> Option<&str> {
        self.proofs.get(&i)?.get("file")?.as_str()
    }
    pub(super) fn digest(&self, i: usize) -> &str {
        self.proofs.get(&i).map_or("", |v| s(&v["sha256"]))
    }
    fn expect(&mut self, i: usize, row: Value) -> Res<()> {
        if self.damaged {
            return Err(WRITE_ERROR.into());
        }
        let log = self.receipts.as_mut().ok_or(INVALID_JOB)?;
        // Flush the intent before the atomic no-clobber rename. A crash
        // between publish and UI acknowledgement can now be reconciled.
        if writeln!(log, "{row}")
            .and_then(|_| log.sync_data())
            .is_err()
        {
            self.damaged = true;
            return Err("进度未能写入，请检查本机空间并重新打开队列。".into());
        }
        self.proofs.insert(i, row);
        Ok(())
    }
    pub(super) fn transfer(
        &mut self,
        i: usize,
        asset: &Value,
        relative: &str,
        source: &Path,
        target: &Path,
    ) -> Res<bool> {
        const CHANGED: &str = "已交付文件或原件版本发生变化，未覆盖。请核对后重试。";
        if self
            .versions
            .get(i)
            .is_some_and(|v| !v.is_null() && *v != revision(asset))
        {
            return Err(CHANGED.into());
        }
        let previous = self.proofs.get(&i);
        if let Some(item) = previous {
            if item["file"] != relative || item["version"] != revision(asset) {
                return Err(CHANGED.into());
            }
            if target.try_exists().map_err(|_| WRITE_ERROR)? {
                let mut file = unique_file(target)?;
                if item["sha256"] != file_hash(&mut file, None)? {
                    return Err(CHANGED.into());
                }
                return Ok(true);
            }
        }
        let mut original = unique_file(source)?;
        let meta = original.metadata().map_err(|_| UNAVAILABLE)?;
        if space(target.parent().ok_or(INVALID_JOB)?).is_some_and(|n| n < meta.len()) {
            return Err("目标空间不足，已保留进度。".into());
        }
        let mut tmp = super::export::create(target)?;
        let digest = file_hash(&mut original, Some(&mut tmp))?;
        let after = original.metadata().map_err(|_| UNAVAILABLE)?;
        if meta.len() != tmp.as_file().metadata().map_err(|_| WRITE_ERROR)?.len()
            || after.len() != meta.len()
            || meta.modified().ok() != after.modified().ok()
        {
            return Err(CHANGED.into());
        }
        if let Some(item) = previous {
            if item["sha256"] != digest {
                return Err(CHANGED.into());
            }
        } else {
            self.expect(i,json!({"index":i,"version":revision(asset),"file":relative,"bytes":meta.len(),"sha256":digest}))?;
        }
        super::export::publish(tmp, target)?;
        if file_hash(&mut unique_file(target)?, None)? != digest {
            return Err(CHANGED.into());
        }
        Ok(false)
    }
    pub(super) fn receipt(&self, ctx: &Context, count: usize) -> Res<()> {
        let items = (0..count)
            .map(|i| self.proofs.get(&i).cloned().ok_or(INVALID_JOB))
            .collect::<Result<Vec<_>, _>>()?;
        let time = time_ms();
        write_json(
            &recent_path(ctx, &self.id)?,
            &json!({"id":self.id,"finished":time,"items":items}),
        )?;
        let mut history = recent(ctx)?;
        history.retain(|row| row["id"] != self.id);
        history.insert(0, json!({"id":self.id,"finished":time,"count":count}));
        let expired = history.split_off(history.len().min(10));
        write_json(&folder(ctx)?.join("recent.list"), &json!(history))?;
        for row in expired {
            if let Ok(file) = recent_path(ctx, s(&row["id"])) {
                let _ = fs::remove_file(file);
            }
        }
        Ok(())
    }
}
