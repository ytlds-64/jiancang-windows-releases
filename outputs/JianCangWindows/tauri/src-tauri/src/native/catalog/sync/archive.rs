//! A separate, append-only sync writer. Never use the current library's write
//! journal here: it may belong to the source or have pending user edits.
use super::*;
#[path = "archive/layout.rs"]
mod layout;
use crate::native::Context;
use serde::{Deserialize, Serialize};
use std::{sync::atomic::Ordering, thread, time::Duration};

#[cfg(windows)]
#[path = "archive/cloud_files.rs"]
mod cloud_files;
#[path = "archive/metadata.rs"]
mod metadata;
#[path = "archive/session.rs"]
mod session;
pub(crate) use session::Session;
#[cfg(test)]
#[path = "archive/tests.rs"]
mod tests;

const PROFILE: &str = "nas-archive-v1.json";
const STATUS: &str = "nas-archive-progress";
const LOCK: &str = ".materialshelf-publish-284929ab-f748-4852-b720-5a7449145aec";
const FORMAT: &str = "com.materialshelf.directory-sync";
const DIFFERENT: &str =
    "源库和 NAS 必须是两个独立的见藏同步库，不能选同一库、它的副本或嵌套文件夹。";
const ACCESS: &str = "文件夹访问被拒绝，请恢复权限后手动重试。";
fn access_error(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        ACCESS.into()
    } else {
        err(e)
    }
}
const WRONG: &str = "同步库标识已改变，已停止归档。请重新选择原来的文件夹。";
const BUSY: &str = "正在归档，请等待完成或先停止本次归档。";
const CANCELLED: &str = "已停止本次归档，已写入的素材会保留。";
const INTERVAL: i64 = 300_000;

#[derive(Serialize, Deserialize, Default, Clone)]
struct Plan {
    source: String,
    source_id: String,
    target: String,
    target_id: String,
    device: String,
    enabled: bool,
    release: bool,
    #[serde(default)]
    sync_metadata: bool,
    // Re-enabling after time spent in read-only mode must not send changes
    // made before the user granted the new permission.
    #[serde(default)]
    metadata_epoch: String,
}

impl Plan {
    fn load(ctx: &Context) -> R<Self> {
        let path = ctx.profile.join(PROFILE);
        if !path.try_exists().map_err(err)? {
            return Ok(Self {
                device: id(),
                ..Self::default()
            });
        }
        let p: Self =
            serde_json::from_value(load_json(&ctx.profile, &path, 65536)?).map_err(|_| INVALID)?;
        if !uuid(&p.device)
            || (p.sync_metadata && !uuid(&p.metadata_epoch))
            || (!p.source.is_empty() && !uuid(&p.source_id))
            || (!p.target.is_empty() && !uuid(&p.target_id))
        {
            return Err(INVALID.into());
        }
        Ok(p)
    }
    fn save(&self, ctx: &Context) -> R<()> {
        write_json(&ctx.profile.join(PROFILE), &json!(self))
    }
    fn ready(&self, ctx: &Context) -> R<()> {
        if self.source.is_empty() || self.target.is_empty() {
            return Err("请先选择 iCloud 源库和 NAS 目标库。".into());
        }
        if self.source_id.eq_ignore_ascii_case(&self.target_id) {
            return Err(DIFFERENT.into());
        }
        if ctx.library()?.entries().iter().any(|e| {
            e["syncWritable"] == true && s(&e["libraryId"]).eq_ignore_ascii_case(&self.source_id)
        }) {
            return Err("源库已开启双向同步，请先关闭源库的双向写入。".into());
        }
        Ok(())
    }
    fn status(&self, ctx: &Context) -> Value {
        let mut state = ctx.get(STATUS);
        if !state.is_object() {
            state = json!(Progress::default());
        }
        state["source"] = json!(self.source);
        state["sourceId"] = json!(self.source_id);
        state["targetId"] = json!(self.target_id);
        state["target"] = json!(self.target);
        state["enabled"] = json!(self.enabled);
        if self.enabled && state["running"] != true && state["needsAttention"] != true {
            if let Some(last) = state["lastRun"].as_i64().filter(|v| *v > 0) {
                state["nextCheck"] = json!(last + INTERVAL);
            }
        }
        state["release"] = json!(self.release);
        state["syncMetadata"] = json!(self.sync_metadata);
        state
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    #[serde(skip)]
    repair: bool,
    running: bool,
    phase: &'static str,
    done: usize,
    existing: usize,
    generation: String,
    reused: usize,
    needs_attention: bool,
    stage_done: usize,
    stage_total: usize,
    previous_done: usize,
    previous_total: usize,
    total: usize,
    added: usize,
    skipped: usize,
    metadata_to_source: usize,
    metadata_to_target: usize,
    conflicts: usize,
    comparisons: Vec<Value>,
    pending: usize,
    released: usize,
    retained: usize,
    message: String,
    error: String,
    last_run: i64,
}
impl Progress {
    fn report(&mut self, ctx: &Context, phase: &'static str) {
        self.phase = phase;
        ctx.set(STATUS, json!(self));
    }
}
fn checkpoint(ctx: &Context) -> R<()> {
    if ctx.stopped() || ctx.archive_cancel.load(Ordering::Acquire) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}

pub(crate) fn check_write(ctx: &Context, entry: &Value) -> R<()> {
    let plan = Plan::load(ctx)?;
    if (plan.enabled || ctx.get(STATUS)["running"] == true)
        && s(&entry["libraryId"]).eq_ignore_ascii_case(&plan.source_id)
    {
        return Err("此库是只读归档源。请先停用自动归档并结束本次归档。".into());
    }
    Ok(())
}

fn launch(ctx: &Context, plan: &Plan) -> R<()> {
    launch_mode(ctx, plan, false)
}
fn launch_mode(ctx: &Context, plan: &Plan, repair: bool) -> R<()> {
    plan.ready(ctx)?;
    let previous = ctx.get(STATUS);
    let mut p = Progress {
        repair,
        previous_done: previous["done"]
            .as_u64()
            .filter(|_| previous["total"] != 0)
            .or(previous["previousDone"].as_u64())
            .unwrap_or_default() as usize,
        previous_total: previous["total"]
            .as_u64()
            .filter(|v| *v > 0)
            .or(previous["previousTotal"].as_u64())
            .unwrap_or_default() as usize,
        running: true,
        ..Progress::default()
    };
    ctx.archive_cancel.store(false, Ordering::Release);
    p.report(ctx, "准备中");
    let c = ctx.clone();
    let plan = plan.clone();
    if let Err(e) = thread::Builder::new()
        .name("nas-archive".into())
        .spawn(move || {
            let outcome =
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&c, &plan, &mut p)))
                    .unwrap_or_else(|_| Err("归档未完成，请重新检查两个库。".into()));
            p.running = false;
            p.last_run = millis();
            match outcome {
                Err(e) if e == CANCELLED => {
                    p.message = e;
                    p.report(&c, "已取消");
                }
                Err(e) => {
                    p.needs_attention |= matches!(e.as_str(), WRONG | ACCESS | DIFFERENT | UNSAFE);
                    p.error = e;
                    p.report(
                        &c,
                        if p.needs_attention {
                            "需要检查"
                        } else {
                            "等待重试"
                        },
                    );
                }
                Ok(()) if p.done < p.total => {
                    p.message =
                        "尚有原件未确认，已保留源文件。请检查源库和 NAS 原件后重试。".into();
                    p.report(
                        &c,
                        if p.needs_attention {
                            "需要检查"
                        } else {
                            "等待重试"
                        },
                    );
                }
                Ok(()) => {
                    if p.retained > 0 {
                        p.message = "部分本地下载未满足安全释放条件，已保留。".into();
                    }
                    if p.conflicts > 0 {
                        p.message
                            .push_str("存在冲突的字段已保留双方内容，双方改为相同值后恢复同步。");
                    }
                    p.report(&c, "归档完成");
                }
            }
        })
    {
        ctx.take(STATUS);
        return Err(err(e));
    }
    Ok(())
}

pub(crate) fn start(ctx: &Context) {
    let c = ctx.clone();
    thread::spawn(move || {
        while !c.stopped() {
            thread::sleep(Duration::from_secs(5));
            let Ok(_lock) = c.archive_lock.try_lock() else {
                continue;
            };
            let state = c.get(STATUS);
            if c.stopped()
                || state["needsAttention"] == true
                || state["running"] == true
                || millis() - state["lastRun"].as_i64().unwrap_or(0) < INTERVAL
            {
                continue;
            }
            if let Ok(plan) = Plan::load(&c) {
                if plan.enabled {
                    if let Err(error) = launch(&c, &plan) {
                        let mut p = Progress {
                            error,
                            needs_attention: true,
                            last_run: millis(),
                            ..Progress::default()
                        };
                        p.report(&c, "需要检查");
                    }
                }
            }
        }
    });
}

pub(crate) fn handle(ctx: &Context, name: &str, a: &[Value]) -> R<Value> {
    if name == "nas-archive:status" {
        return Ok(Plan::load(ctx)?.status(ctx));
    }
    if name == "nas-archive:issues" {
        return Ok(session::page(ctx, arg(a, 0)));
    }
    if name == "nas-archive:location" {
        return session::location(ctx, &Plan::load(ctx)?, arg(a, 0));
    }
    let _lock = ctx.archive_lock.lock().map_err(|_| BUSY)?;
    let mut plan = Plan::load(ctx)?;
    if name == "nas-archive:cancel" {
        ctx.archive_cancel.store(true, Ordering::Release);
        return Ok(plan.status(ctx));
    }
    if ctx.get(STATUS)["running"] == true {
        return Err(BUSY.into());
    }
    let input = arg(a, 0);
    match name {
        "nas-archive:source" | "nas-archive:target" => {
            if plan.enabled {
                return Err("请先停用自动归档再更换文件夹。".into());
            }
            let path = Path::new(s(input));
            let root = canonical(path)?;
            separate(&root, &canonical(&ctx.profile)?)?;
            if name == "nas-archive:source" {
                let source = inspect(&root, None)?;
                if !plan.target.is_empty() {
                    separate(&root, &canonical(Path::new(&plan.target))?)?;
                    if s(&source["libraryID"]).eq_ignore_ascii_case(&plan.target_id) {
                        return Err(DIFFERENT.into());
                    }
                }
                plan.source = s(input).into();
                plan.source_id = s(&source["libraryID"]).into();
            } else {
                if plan.source.is_empty() {
                    return Err("请先选择 iCloud 中的见藏同步库。".into());
                }
                let src = canonical(Path::new(&plan.source))?;
                separate(&src, &root)?;
                inspect(&src, Some(&plan.source_id))?;
                let target = open_target(&root, &plan.device)?;
                if s(&target["libraryID"]).eq_ignore_ascii_case(&plan.source_id) {
                    return Err(DIFFERENT.into());
                }
                plan.target = s(input).into();
                plan.target_id = s(&target["libraryID"]).into();
            }
            plan.release = false;
            plan.sync_metadata = false;
            plan.metadata_epoch.clear();
            plan.save(ctx)?;
            session::clear(ctx);
            ctx.take(STATUS);
        }
        "nas-archive:configure" => {
            if !input.is_object() {
                return Err(INVALID.into());
            }
            let was_enabled = plan.enabled;
            let previous_metadata = plan.sync_metadata;
            if let Some(value) = input.get("syncMetadata") {
                plan.sync_metadata = value.as_bool().ok_or(INVALID)?;
                if plan.sync_metadata && !previous_metadata {
                    plan.metadata_epoch = id();
                }
            }
            if let Some(value) = input.get("release") {
                plan.release = value.as_bool().ok_or(INVALID)?
            }
            if let Some(value) = input.get("enabled") {
                plan.enabled = value.as_bool().ok_or(INVALID)?
            }
            let start_metadata = plan.sync_metadata && !previous_metadata;
            if plan.enabled || start_metadata {
                plan.ready(ctx)?;
            }
            plan.save(ctx)?;
            if previous_metadata != plan.sync_metadata {
                ctx.take(STATUS);
            }
            if (!was_enabled || start_metadata) && plan.enabled {
                launch(ctx, &plan)?
            }
        }
        "nas-archive:repair" => launch_mode(ctx, &plan, true)?,
        "nas-archive:run" => launch(ctx, &plan)?,
        _ => return Err(INVALID.into()),
    }
    Ok(plan.status(ctx))
}

fn canonical(path: &Path) -> R<PathBuf> {
    fs::symlink_metadata(path).map_err(access_error)?;
    checked_dir(path)?.canonicalize().map_err(access_error)
}
fn separate(left: &Path, right: &Path) -> R<()> {
    let a = PathBuf::from(left.to_string_lossy().to_lowercase());
    let b = PathBuf::from(right.to_string_lossy().to_lowercase());
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err(DIFFERENT.into());
    }
    Ok(())
}
fn inspect(root: &Path, expected: Option<&str>) -> R<Value> {
    if expected.is_some() {
        inside(root, &root.join("library.json"), false)?;
        fs::File::open(root.join("library.json")).map_err(access_error)?;
    }
    let header = load_json(root, &root.join("library.json"), 65536)?;
    let lib = s(&header["libraryID"]);
    if header["format"] != FORMAT
        || !uuid(lib)
        || !header["createdAt"].is_number()
        || !(1..=6).contains(&integer(&header["version"])?)
        || header["version"] == 6 && !uuid(s(&header["namingDeviceID"]))
    {
        return Err("请选择含 library.json、changes 和 blobs 的见藏同步库。".into());
    }
    if expected.is_some_and(|v| v != lib) {
        return Err(WRONG.into());
    }
    for name in ["changes", "blobs"] {
        inside(root, &root.join(name), true)?
    }
    Ok(header)
}
fn open_target(root: &Path, device: &str) -> R<Value> {
    if root.join("library.json").try_exists().map_err(err)? {
        return inspect(root, None);
    }
    if root.parent().is_none()
        || root
            .ancestors()
            .skip(1)
            .any(|p| p.join("library.json").exists() || p.join(MANIFEST).exists())
    {
        return Err(DIFFERENT.into());
    }
    for entry in fs::read_dir(root).map_err(err)? {
        if entry.map_err(err)?.file_name() != ".DS_Store" {
            return Err("请选择 NAS 上的空文件夹或已有的见藏同步库。".into());
        }
    }
    let header = json!({"format":FORMAT,"version":6,"createdAt":millis() as f64 / 1000.0 - EPOCH,
        "libraryID":id(),"namingDeviceID":device});
    save(root, "library.json", &header, false)?;
    for d in ["changes", "blobs"] {
        folder(root, d)?;
    }
    inspect(root, Some(s(&header["libraryID"])))
}

// Apple and Windows claim this same reserved staging name exclusively. Only
// the owner removes it. No fallback acquisition or stale-lock overwrite.
struct Lease {
    _file: fs::File,
    #[cfg(not(windows))]
    path: PathBuf,
}
impl Lease {
    fn acquire(root: &Path) -> R<Self> {
        let path = root.join(LOCK);
        let mut opts = fs::OpenOptions::new();
        opts.create_new(true).write(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_DELETE_ON_CLOSE;
            opts.share_mode(0).custom_flags(FILE_FLAG_DELETE_ON_CLOSE);
        }
        let file = opts.open(&path).map_err(|e| {
            if e.kind() == std::io::ErrorKind::PermissionDenied {
                access_error(e)
            } else {
                format!("NAS 归档锁不可用，其他设备可能正在归档，稍后重试。（{e}）")
            }
        })?;
        Ok(Self {
            _file: file,
            #[cfg(not(windows))]
            path,
        })
    }
}
#[cfg(not(windows))]
impl Drop for Lease {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn read_store(path: &Path, expected: &str) -> R<Store> {
    let header = inspect(path, Some(expected))?;
    // A freshly copied SMB change log can acquire its final timestamp on
    // first open. Discard that snapshot completely and require a stable read.
    let store = match Store::read(path) {
        Err(message) if message == STALE => Store::read(path)?,
        other => other?,
    };
    if store.header != header {
        return Err(WRONG.into());
    }
    if store.waiting > 0 {
        return Err(WAIT.into());
    }
    Ok(store)
}

fn locate(root: &Path, store: &Store, keys: &[String]) -> R<Snapshot> {
    let mut snap = Snapshot::default();
    let mut rows: Vec<_> = keys
        .iter()
        .filter_map(|k| store.data["assets"].get(k).cloned())
        .collect();
    if !rows.is_empty() {
        files::locate(root, store, &mut rows, &mut snap)?;
    }
    Ok(snap)
}

fn predicting() -> bool {
    crate::native::smart::LOCAL_PHOTOS.load(Ordering::Relaxed) != 0
}

fn memory_load() -> u32 {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        // The OS fills this fixed-size output structure on success.
        let mut info: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        info.dwLength = std::mem::size_of_val(&info) as u32;
        if unsafe { GlobalMemoryStatusEx(&mut info) } != 0 {
            return info.dwMemoryLoad;
        }
    }
    0
}

fn transfer_policy(active: bool, load: u32) -> (usize, u64) {
    match (active, load) {
        (true, _) => (128 << 10, 100),
        (_, 95..) => (128 << 10, 40),
        (_, 85..) => (256 << 10, 10),
        _ => (1 << 20, 0),
    }
}

#[test]
fn archive_throttling() {
    assert_eq!(transfer_policy(false, 50), (1 << 20, 0));
    assert_eq!(transfer_policy(false, 85), (256 << 10, 10));
    assert_eq!(transfer_policy(false, 95), (128 << 10, 40));
    assert_eq!(transfer_policy(true, 50), (128 << 10, 100));
}

fn check_bytes(
    ctx: &Context,
    file: &mut fs::File,
    key: &str,
    size: u64,
    mut out: impl FnMut(&[u8]) -> R<()>,
) -> R<()> {
    let before = file.metadata().map_err(err)?;
    if !before.is_file() || before.len() != size || size > (16 << 30) {
        return Err(STALE.into());
    }
    let mut buf = vec![0u8; 1 << 20];
    let mut hasher = Sha256::new();
    let mut total = 0;
    loop {
        checkpoint(ctx)?;
        let (limit, delay) = transfer_policy(predicting(), memory_load());
        if delay > 0 {
            thread::sleep(Duration::from_millis(delay));
            checkpoint(ctx)?;
        }
        let n = file.read(&mut buf[..limit]).map_err(err)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > size {
            return Err(STALE.into());
        }
        hasher.update(&buf[..n]);
        out(&buf[..n])?;
    }
    if total != size
        || format!("{:x}", hasher.finalize()) != key
        || before.modified().ok() != file.metadata().map_err(err)?.modified().ok()
    {
        return Err("原件 SHA-256 或文件长度不符。".into());
    }
    Ok(())
}

fn readback(ctx: &Context, root: &Path, path: &Path, key: &str, size: u64) -> R<fs::File> {
    let mut file = open_copy(root, path)?;
    check_bytes(ctx, &mut file, key, size, |_| Ok(()))?;
    Ok(file)
}
fn open_copy(root: &Path, path: &Path) -> R<fs::File> {
    inside(root, path, false)?;
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.share_mode(windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ);
    }
    opts.open(path).map_err(access_error)
}

// No persistent release queue. Even if the next pass sees the same hash
// downloaded again, it may be a download the user deliberately requested.
enum Transfer {
    Pending(&'static str),
    Archived(Option<SourceCopy>),
}

#[cfg(not(windows))]
struct SourceCopy;
#[cfg(not(windows))]
impl SourceCopy {
    fn capture(_: &Path, _: &fs::File) -> Option<Self> {
        None
    }
    fn release(&self, _: &Context, _: &Path, _: &str, _: u64) -> R<bool> {
        Ok(false)
    }
}
#[cfg(windows)]
use cloud_files::SourceCopy;

struct Writer<'a> {
    root: &'a Path,
    device: &'a str,
    target: &'a Store,
    known_collections: HashSet<String>,
    clock: Clock,
    count: usize,
    bytes: u64,
}
impl<'a> Writer<'a> {
    fn new(root: &'a Path, device: &'a str, target: &'a Store) -> Self {
        Self {
            root,
            device,
            target,
            known_collections: target.collections.keys().cloned().collect(),
            clock: target.clock.clone(),
            count: target.ops.len(),
            bytes: target.bytes,
        }
    }
    fn ensure_id(&self) -> R<()> {
        let header = load_json(self.root, &self.root.join("library.json"), 65536)?;
        if header != self.target.header {
            return Err(WRONG.into());
        }
        Ok(())
    }

    // Each committed record is a complete causal prefix. A retry takes its
    // counter from the target log. Never copy source clocks or tombstones.
    fn append(&mut self, mut raw: Value) -> R<()> {
        self.ensure_id()?;
        let n = self.clock.entry(self.device.to_owned()).or_default();
        *n += 1;
        let counter = *n;
        raw["version"] = json!(1);
        raw["libraryID"] = self.target.header["libraryID"].clone();
        raw["deviceID"] = json!(self.device);
        raw["counter"] = json!(counter);
        raw["clock"] = json!(self.clock);
        raw["device"] = json!({"platform":"windows","name":"Windows","model":"PC"});
        let len = raw.to_string().len() as u64;
        if len > (2 << 20) || self.bytes + len > MAX || self.count >= 100000 {
            return Err(LIMIT.into());
        }
        let filename = format!("{counter}-{}.json", s(&raw["id"]));
        Op::read(raw.clone(), &self.target.header, self.device, &filename)?;
        let changes = self.root.join("changes");
        inside(self.root, &changes, true)?;
        let folder = folder(&changes, self.device)?;
        inside(self.root, &folder, true)?;
        save(&folder, &filename, &raw, false)?;
        self.bytes += len;
        self.count += 1;
        Ok(())
    }
    fn collections(&mut self, ctx: &Context, source: &Store, row: &Value) -> R<Value> {
        let mut included = vec![];
        for membership in ids(&row["collectionIds"]) {
            let key = s(membership);
            let mut next = key;
            let mut path = vec![];
            while !next.is_empty() && !self.known_collections.contains(next) {
                if path.len() >= source.collections.len() {
                    return Err(BAD.into());
                }
                path.push(next);
                next = s(&source.data["collections"][next]["parentId"]);
            }
            let deleted = !next.is_empty()
                && self.target.collections.contains_key(next)
                && self.target.data["collections"][next].is_null();
            if deleted && path.is_empty() {
                continue;
            }
            for c in path.into_iter().rev() {
                checkpoint(ctx)?;
                let fields = &source.collections[c];
                let mut data = source.data["collections"][c].clone();
                if deleted && data["parentId"] == next {
                    data["parentId"] = Value::Null
                }
                let mut values = write::delta("collection", &Value::Null, &data);
                for field in ["symbol", "createdAt", "colorHex"] {
                    let val = fields.get(&source.ops, field);
                    if !val.is_null() {
                        values[field] = write::wrap(field, val)
                    }
                }
                self.append(write::record("collection", c, values, &Value::Null))?;
                self.known_collections.insert(c.to_owned());
            }
            included.push(membership.clone());
        }
        Ok(Value::Array(included))
    }
    fn import(
        &mut self,
        ctx: &Context,
        src: &Path,
        source: &Store,
        key: &str,
        candidates: &[PathBuf],
        release: bool,
    ) -> R<Transfer> {
        let state = &source.assets[key];
        let desc = &source.ops[state.descriptor.ok_or(BAD)?].descriptor;
        let size = integer(&desc["blob"]["byteCount"])?;
        let version = integer(&self.target.header["version"])?;
        let ext = s(&desc["fileExtension"]);
        // A crash between publishing bytes and appending their birth must
        // reuse the exact same immutable slot, including on non-NTFS shares.
        let seed = format!(
            "nas:{}:{}:{key}",
            self.target.header["libraryID"], self.device
        );
        let digest = Sha256::digest(seed.as_bytes());
        let slot = Uuid::from_slice(&digest[..16])
            .map_err(|_| BAD)?
            .to_string();
        let mut filename = if version == 1 {
            key.to_owned()
        } else {
            format!("{key}.{slot}")
        };
        if version >= 4 && !ext.is_empty() {
            filename.push('.');
            filename.push_str(ext)
        }
        self.ensure_id()?;
        let base = self.root.join("blobs");
        inside(self.root, &base, true)?;
        let dir = if version >= 6 {
            folder(&base, ".incoming")?
        } else {
            base.clone()
        };
        inside(self.root, &dir, true)?;
        let mut dest = dir.join(filename);
        // If the immutable operation disappeared after a successful rename,
        // reuse the journalled file after readback. Never stage a second copy.
        if version == 6 {
            let map = base.join(".locations").join(format!("{key}.{slot}.json"));
            if map.try_exists().map_err(err)? {
                let record = load_json(self.root, &map, 65536)?;
                if record["version"] != 1 || ids(&record["paths"]).len() > 8 {
                    return Err(UNSAFE.into());
                }
                for parts in ids(&record["paths"]) {
                    let parts = ids(parts);
                    if !(2..=41).contains(&parts.len())
                        || !matches!(s(&parts[0]), "集合" | "回收站" | "历史原件" | "未分类")
                        || !parts.iter().all(|v| childname(s(v)))
                    {
                        return Err(UNSAFE.into());
                    }
                    let path = parts.iter().fold(base.clone(), |p, x| p.join(s(x)));
                    if path.try_exists().map_err(err)? {
                        inside(self.root, &path, false)?;
                        readback(ctx, self.root, &path, key, size)?;
                        dest = path;
                        break;
                    }
                }
            }
        }
        let mut copied_from = None;
        if !dest.try_exists().map_err(err)? {
            let mut staged = None;
            let mut issue = if candidates.is_empty() {
                "sourceMissing"
            } else {
                "sourceRead"
            };
            for path in candidates {
                checkpoint(ctx)?;
                if inside(src, path, false).is_err() {
                    continue;
                }
                let mut input = match fs::File::open(path) {
                    Ok(file) => file,
                    Err(e) => {
                        if e.kind() == std::io::ErrorKind::PermissionDenied {
                            issue = "sourceAccess";
                        }
                        continue;
                    }
                };
                let mut source_error = false;
                match stage(&dir, |output| {
                    let mut write_failed = false;
                    let result = check_bytes(ctx, &mut input, key, size, |chunk| {
                        output.write_all(chunk).map_err(|error| {
                            write_failed = true;
                            format!("NAS 原件写入失败（{error}）")
                        })
                    });
                    source_error = result.is_err() && !write_failed;
                    result
                }) {
                    Ok(temp) => {
                        if release {
                            copied_from = SourceCopy::capture(path, &input);
                        }
                        staged = Some(temp);
                        break;
                    }
                    Err(_) if source_error => {
                        checkpoint(ctx)?;
                        issue = "sourceCheck";
                    }
                    Err(e) => return Err(e),
                }
            }
            let Some(temp) = staged else {
                return Ok(Transfer::Pending(issue));
            };
            if let Err(e) = checkpoint(ctx)
                .and_then(|_| self.ensure_id())
                .and_then(|_| inside(self.root, &dir, true))
            {
                let _ = fs::remove_file(temp);
                return Err(e);
            }
            publish(&temp, &dest)?;
        }
        // Verify the published NAS file itself, independently of the write
        // stream, before making a new asset visible to other library readers.
        let _held = readback(ctx, self.root, &dest, key, size)?;
        let mut data = source.data["assets"][key].clone();
        data["collectionIds"] = self.collections(ctx, source, &data)?;
        let mut changes = write::delta("asset", &Value::Null, &data);
        for field in ["createdAt", "eagleID", "name"] {
            let value = state.get(&source.ops, field);
            if !value.is_null() {
                changes[field] = write::wrap(field, value)
            }
        }
        let mut op = write::record("asset", key, changes, desc);
        op["id"] = json!(slot);
        if data["postPosition"].is_object() {
            op["postPosition"] = data["postPosition"].clone()
        }
        checkpoint(ctx)?;
        self.append(op)?;
        Ok(Transfer::Archived(copied_from))
    }
}

fn run(ctx: &Context, plan: &Plan, p: &mut Progress) -> R<()> {
    checkpoint(ctx)?;
    if predicting() {
        p.report(ctx, "等待本机识图完成");
        while predicting() {
            checkpoint(ctx)?;
            thread::sleep(Duration::from_millis(100));
        }
    }
    p.report(ctx, "正在检查同步库");
    let src = canonical(Path::new(&plan.source))?;
    let dst = canonical(Path::new(&plan.target))?;
    let profile = canonical(&ctx.profile)?;
    separate(&src, &dst)?;
    separate(&src, &profile)?;
    separate(&dst, &profile)?;
    if plan.source_id.eq_ignore_ascii_case(&plan.target_id) {
        return Err(DIFFERENT.into());
    }
    // Fail before reading (and potentially hydrating) cloud originals when
    // the NAS is disconnected, replaced, read-only or busy on another host.
    inspect(&dst, Some(&plan.target_id))?;
    let _lease = Lease::acquire(&dst)?;
    let target = read_store(&dst, &plan.target_id)?;
    checkpoint(ctx)?;
    let source = read_store(&src, &plan.source_id)?;
    if p.repair {
        return layout::organize(ctx, plan, p, &dst, &source, &target);
    }
    let metadata = if plan.sync_metadata {
        Some(metadata::Bridge::load(ctx, plan, &source, &target)?)
    } else {
        None
    };
    // Source IDs are full content digests. A target tombstone is an explicit
    // exclusion, never a verified copy or a request to restore a deletion.
    let mut keys = Vec::new();
    let mut existing = Vec::new();
    for (key, row) in source.data["assets"].as_object().ok_or(BAD)? {
        if row["trashed"] == true {
            continue;
        }
        if target.assets.contains_key(key) {
            let copy = &target.data["assets"][key];
            if !copy.is_object() || copy["trashed"] == true {
                p.skipped += 1;
                continue;
            }
            existing.push(key.clone());
        } else {
            keys.push(key.clone());
        }
    }
    session::begin(ctx, plan, p, &source);
    p.total = keys.len() + existing.len();
    p.stage_total = existing.len();
    p.report(ctx, "正在核对已有原件");
    let existing_files = locate(&dst, &target, &existing)?;
    for key in &existing {
        checkpoint(ctx)?;
        let size = integer(&source.data["assets"][key]["byteCount"])?;
        let paths = existing_files
            .candidates
            .get(key)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut verified = None;
        if target.data["assets"][key]["byteCount"] == size {
            for path in paths {
                checkpoint(ctx)?;
                match session::verify(ctx, &dst, path, key, size, true) {
                    Ok((_, reuse)) => {
                        verified = Some(reuse);
                        break;
                    }
                    Err(e) if e == ACCESS => p.needs_attention = true,
                    Err(_) => {}
                }
            }
        }
        checkpoint(ctx)?;
        if let Some(reuse) = verified {
            p.reused += usize::from(reuse);
            p.existing += 1;
            p.done += 1;
        } else {
            session::issue(
                ctx,
                p,
                &source,
                key,
                if paths.is_empty() {
                    "targetMissing"
                } else {
                    "targetCheck"
                },
                paths.first(),
            );
        }
        p.stage_done += 1;
        p.report(ctx, "正在核对已有原件");
    }
    p.stage_done = 0;
    p.stage_total = keys.len();
    p.report(ctx, "正在归档");
    let originals = locate(&src, &source, &keys)?;
    let mut writer = Writer::new(&dst, &plan.device, &target);
    let mut verify = vec![];
    let mut copied = HashMap::new();
    for key in &keys {
        checkpoint(ctx)?;
        let paths = originals
            .candidates
            .get(key)
            .map(Vec::as_slice)
            .unwrap_or_default();
        match writer.import(ctx, &src, &source, key, paths, plan.release)? {
            Transfer::Archived(original) => {
                if let Some(original) = original {
                    copied.insert(key.clone(), original);
                }
                verify.push(key.clone());
            }
            Transfer::Pending(reason) => {
                if reason == "sourceAccess" {
                    p.needs_attention = true;
                }
                session::issue(ctx, p, &source, key, reason, paths.first());
            }
        }
        p.stage_done += 1;
        p.report(ctx, "正在归档");
    }
    checkpoint(ctx)?;
    if verify.is_empty() {
        if let Some(bridge) = metadata {
            bridge.merge(ctx, p, (&src, &source), (&dst, &target))?;
        }
        return Ok(());
    }
    p.report(ctx, "正在核验");
    let confirmed = read_store(&dst, &plan.target_id)?;
    let copies = locate(&dst, &confirmed, &verify)?;
    if plan.release {
        inspect(&src, Some(&plan.source_id))?;
    }
    p.stage_done = 0;
    p.stage_total = verify.len();
    for key in &verify {
        checkpoint(ctx)?;
        p.report(ctx, "正在核验");
        let row = &confirmed.data["assets"][key];
        let size = integer(&source.data["assets"][key]["byteCount"])?;
        if !row.is_object() || row["trashed"] == true || row["byteCount"] != size {
            session::issue(ctx, p, &source, key, "targetRecord", None);
            return Err("NAS 目录未确认归档记录，原件仍保留。".into());
        }
        // NAS candidates are hints (old plain-name aliases may be stale).
        // Hold the exact validated NAS file through any local dehydrate.
        let copy = copies
            .candidates
            .get(key)
            .into_iter()
            .flatten()
            .find_map(|file| session::verify(ctx, &dst, file, key, size, false).ok());
        checkpoint(ctx)?;
        let Some(_held) = copy else {
            session::issue(
                ctx,
                p,
                &source,
                key,
                "targetCheck",
                copies.candidates.get(key).and_then(|paths| paths.first()),
            );
            return Err("NAS 回读校验失败，已保留 iCloud 本地下载。".into());
        };
        p.added += 1;
        p.done += 1;
        p.stage_done += 1;
        if plan.release {
            p.report(ctx, "正在释放本地下载");
            writer.ensure_id()?;
            let released = match copied.remove(key) {
                Some(original) => original.release(ctx, &src, key, size)?,
                None => false,
            };
            if released {
                p.released += 1
            } else {
                p.retained += 1
            }
        }
        p.report(ctx, "正在核验");
    }
    if let Some(bridge) = metadata {
        // Transfers may take minutes. Start from fresh complete prefixes on
        // both ends, including verified additions in the first baseline.
        let latest = read_store(&src, &plan.source_id)?;
        let archived = read_store(&dst, &plan.target_id)?;
        bridge.merge(ctx, p, (&src, &latest), (&dst, &archived))?;
    }
    if p.done == p.total {
        let fresh = read_store(&dst, &plan.target_id)?;
        layout::organize(ctx, plan, p, &dst, &source, &fresh)?;
    }
    Ok(())
}

#[cfg(windows)]
fn local_copy(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    path.symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.file_attributes() & 0x441000 == 0)
}
