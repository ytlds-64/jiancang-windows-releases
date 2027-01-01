//! Native image analysis, duplicate review and optional, user-confirmed AI requests.
//! No AI service is contacted by local analysis, search indexing, or duplicate review.
use super::{read_json, safe_join, sha256, similarity, write_json, Context};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value as V};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;
pub(crate) static LOCAL_PHOTOS: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
mod ai;
mod duplicate;
mod edits;
mod suggestions;
mod tags;
pub(super) use visual::RankCache;
mod visual;

type Res<T = V> = Result<T, String>;
type Cache = HashMap<String, V>;
fn uuid() -> String {
    Uuid::new_v4().to_string()
}
fn millis() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &V) -> u64 {
    v.as_u64().unwrap_or_default()
}
fn list(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn arg(args: &[V], i: usize) -> &V {
    args.get(i).unwrap_or(&V::Null)
}
fn fold(x: &str) -> String {
    x.trim().nfkc().collect::<String>().to_lowercase()
}
fn lock(ctx: &Context) -> std::sync::MutexGuard<'_, Cache> {
    ctx.cache
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
}
fn get(ctx: &Context, key: &str) -> V {
    lock(ctx).get(key).cloned().unwrap_or(V::Null)
}
fn put(ctx: &Context, key: &str, v: V) {
    lock(ctx).insert(key.into(), v);
}
fn bump(cache: &mut Cache, key: &str) {
    let v = cache.entry(key.into()).or_default();
    *v = json!(n(v) + 1)
}
fn inc(v: &mut V, key: &str) {
    v[key] = json!(n(&v[key]) + 1)
}
fn reg(v: &V) -> &str {
    s(&v["registrationId"])
}
fn id(v: &V) -> &str {
    v["assetId"].as_str().unwrap_or(s(&v["id"]))
}
fn ident(v: &V) -> String {
    format!("{}:{}", reg(v), id(v))
}
fn check_ref(v: &V) -> Res<()> {
    if reg(v).is_empty()
        || reg(v).len() > 64
        || !reg(v).bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
        || id(v).len() != 64
        || !id(v).bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("素材标识无效，请重新选择。".into());
    }
    Ok(())
}
fn revision(a: &V) -> String {
    json!([
        a["mediaRevision"]
            .as_str()
            .filter(|x| !x.is_empty())
            .unwrap_or(s(&a["id"])),
        a["byteCount"],
        a["width"],
        a["height"]
    ])
    .to_string()
}
fn image(a: &V) -> bool {
    a["kind"] == "image" || a["extension"] == "livp"
}
fn current(ctx: &Context, r: &V) -> Res {
    check_ref(r)?;
    let a = ctx.library()?.asset(reg(r), id(r))?;
    if a["trashed"] == true || a["id"] != id(r) || revision(&a) != s(&r["revision"]) {
        return Err("素材已变化，请刷新后重试。".into());
    }
    Ok(a)
}
fn writable(entry: &V) -> &'static str {
    match s(&entry["kind"]) {
        "local" => "",
        "eagle" if entry["eagleWritable"] == true => "",
        "eagle" => "eagle",
        "jiancang" if entry["syncWritable"] == true => "",
        "jiancang" => "sync-disabled",
        _ => "unavailable",
    }
}
fn valid_hex(v: &str) -> bool {
    v.len() == 7 && v.starts_with('#') && v[1..].bytes().all(|b| b.is_ascii_hexdigit())
}
fn cache_path(ctx: &Context, dir: &str, key: &str) -> Res<PathBuf> {
    let base = ctx.profile.join(dir);
    fs::create_dir_all(&base).map_err(|_| "无法创建本机分析目录")?;
    if base
        .symlink_metadata()
        .map_err(|_| "无法读取缓存目录")?
        .is_symlink()
    {
        return Err("本机缓存目录位置已变化。".into());
    }
    Ok(base.join(format!("{}.json", sha256(key.as_bytes()))))
}
fn saved(ctx: &Context, dir: &str, key: &str) -> Option<V> {
    let path = cache_path(ctx, dir, key).ok()?;
    let st = path.symlink_metadata().ok()?;
    if !st.is_file() || st.len() > 1024 * 1024 {
        return None;
    }
    read_json(&path).ok()
}
fn save(ctx: &Context, dir: &str, key: &str, item: &V) -> Res<()> {
    write_json(&cache_path(ctx, dir, key)?, item)
}
fn begin(ctx: &Context, key: &str, job: &V) -> Res<()> {
    let mut m = lock(ctx);
    if m.get(key)
        .is_some_and(|current| current["status"] == "running")
    {
        return Err("当前任务正在运行。".into());
    }
    m.insert(key.into(), job.clone());
    Ok(())
}
fn active(ctx: &Context, key: &str, job: &V) -> bool {
    !ctx.stopped()
        && lock(ctx)
            .get(key)
            .is_some_and(|v| v["jobId"] == job["jobId"] && v["status"] == "running")
}
fn publish(ctx: &Context, key: &str, job: &V) -> bool {
    let mut m = lock(ctx);
    if !m
        .get(key)
        .is_some_and(|v| v["jobId"] == job["jobId"] && v["status"] == "running")
    {
        return false;
    }
    m.insert(key.into(), job.clone());
    true
}
fn cancel(ctx: &Context, key: &str, jobid: &V) -> V {
    let mut m = lock(ctx);
    let job = m.entry(key.into()).or_default();
    if job["status"] == "running" && (jobid.is_null() || job["jobId"] == *jobid) {
        job["status"] = json!("cancelled")
    }
    job.clone()
}
pub fn handle(ctx: &Context, name: &str, args: &[V]) -> Result<V, String> {
    match name.split_once(':').map(|p| p.0) {
        Some("visual") => visual::handle(ctx, name, args),
        Some("duplicates") => duplicate::handle(ctx, name, args),
        Some("edit") => edits::handle(ctx, name, args),
        Some("curation" | "suggestion" | "natural-search") => ai::handle(ctx, name, args),
        _ => Err("无法识别智能整理操作。".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reference_is_bound_to_media() {
        assert_eq!(
            revision(&json!({"id":"z","width":1,"height":2,"byteCount":42})),
            r#"["z",42,1,2]"#
        );
        assert!(check_ref(&json!({"id":"../a","registrationId":"abc"})).is_err());
    }
}

use super::catalog::Catalog;
pub(super) use tags::apply_rules;
