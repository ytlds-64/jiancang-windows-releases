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
    Ok(json!({"jobs":rows}))
}
pub(super) fn remove(ctx: &Context, id: &str) -> Res<Value> {
    let path = task_path(ctx, id)?;
    fs::remove_file(&path).map_err(|_| INVALID_JOB)?;
    let _ = fs::remove_file(path.with_extension("done"));
    Ok(json!({"ok":true}))
}
pub(super) struct Checkpoint {
    pub(super) id: String,
    log: File,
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
        if !previous.is_empty() {
            let old = read(ctx, previous)?;
            let old = old["refs"].as_array().ok_or(INVALID_JOB)?;
            if !old.iter().map(key).eq(refs.iter().map(key)) {
                return Err(INVALID_JOB.into());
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
        let snapshot = json!({"id":id,"created":time_ms(),"name":name,"refs":refs,"layout":options["layout"],"includeMetadata":options["includeMetadata"]});
        write_json(&path, &snapshot)?;
        if !previous.is_empty() {
            if let Err(e) = remove(ctx, previous) {
                drop(log);
                let _ = remove(ctx, &id);
                return Err(e);
            }
        }
        Ok(Self { id, log })
    }
    pub(super) fn recorded(&mut self, position: usize) -> Res<()> {
        writeln!(&mut self.log, "{position}")
            .and_then(|_| self.log.flush())
            .map_err(|_| "无法记录进度，请核对已导出的文件。".into())
    }
    pub(super) fn end(self, ctx: &Context, finished: bool) -> Res<()> {
        drop(self.log);
        if finished {
            remove(ctx, &self.id)?;
        }
        Ok(())
    }
}
