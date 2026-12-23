use super::*;
use sha2::{Digest, Sha256};

const STATUS: &str = "duplicates";
const GROUPS: &str = "duplicateGroups";
const REFS: &str = "duplicateRefs";
const ISSUES: &str = "duplicateIssues";
const STALE: &str = "素材或扫描结果已变化，请重新扫描。";
static REVIEW: Mutex<()> = Mutex::new(());

fn hash(ctx: &Context, r: &V, job: &V) -> Res<String> {
    current(ctx, r)?;
    let path = ctx.library()?.original(reg(r), id(r))?;
    let mut f = fs::File::open(path).map_err(|_| STALE)?;
    let stamp = f
        .metadata()
        .and_then(|st| st.modified())
        .map_err(|_| STALE)?;
    let mut buf = vec![0; 256 * 1024];
    let mut h = Sha256::new();
    let mut size = 0u64;
    loop {
        if !active(ctx, STATUS, job) {
            return Err(STALE.into());
        }
        let count = f.read(&mut buf).map_err(|_| STALE)?;
        if count == 0 {
            break;
        }
        size += count as u64;
        h.update(&buf[..count]);
    }
    if size != n(&r["byteCount"])
        || stamp
            != f.metadata()
                .and_then(|st| st.modified())
                .map_err(|_| STALE)?
    {
        return Err(STALE.into());
    }
    Ok(format!("{:x}", h.finalize()))
}
fn as_row(row: &V) -> Option<similarity::Row> {
    let key = s(&row["visualHash"]);
    if key.len() != 16 || !key.is_ascii() {
        return None;
    }
    let mut signature = [0u16; 4];
    for (i, part) in signature.iter_mut().enumerate() {
        *part = u16::from_str_radix(&key[4 * i..4 * i + 4], 16).ok()?;
    }
    Some(similarity::Row {
        signature,
        aspect: row["aspect"].as_f64()?,
        flat: row["flat"] == true,
        color: visual::rgb(&row["primaryColor"]),
    })
}
fn scan(ctx: Context, mut job: V, refs: Vec<V>) {
    let visual = job["mode"] == "visual";
    let mut sizes = HashMap::new();
    for r in &refs {
        *sizes.entry(n(&r["byteCount"])).or_insert(0) += 1;
    }
    let mut buckets: HashMap<String, Vec<V>> = HashMap::new();
    let mut order = vec![];
    let mut rows = vec![];
    let mut issues = BTreeMap::new();
    let mut last = Instant::now();
    for r in refs {
        if !active(&ctx, STATUS, &job) {
            return;
        }
        inc(&mut job, "processed");
        if !visual && sizes[&n(&r["byteCount"])] < 2 {
            continue;
        }
        inc(&mut job, "candidates");
        let result = if visual {
            visual::index(&ctx, &r, false, true).and_then(|row| {
                let h = s(&row["previewHash"]);
                if h.is_empty() {
                    return Err(STALE.into());
                }
                let signature = as_row(&row).ok_or(STALE)?;
                if !buckets.contains_key(h) {
                    rows.push(signature);
                }
                Ok(h.to_string())
            })
        } else {
            hash(&ctx, &r, &job)
        };
        match result {
            Ok(digest) => {
                inc(&mut job, if visual { "indexed" } else { "hashed" });
                if !buckets.contains_key(&digest) {
                    order.push(digest.clone())
                }
                buckets.entry(digest).or_default().push(r);
            }
            Err(_) => {
                let issue=issues.entry(reg(&r).to_owned()).or_insert_with(||json!({"registrationId":reg(&r),"sourceName":r["sourceName"],"failed":0,"unindexed":0}));
                let reason = if visual { "unindexed" } else { "failed" };
                inc(issue, reason);
                inc(&mut job, reason);
            }
        }
        if last.elapsed() > Duration::from_millis(80) {
            if !publish(&ctx, STATUS, &job) {
                return;
            }
            last = Instant::now();
        }
    }
    let mut groups = vec![];
    for digest in &order {
        let members = &buckets[digest];
        if members.len() > 1 {
            let prefix = if visual { "preview" } else { "original" };
            groups.push(json!({"id":format!("{prefix}-{digest}"),"kind":format!("same-{prefix}"),"members":members}));
        }
    }
    if visual {
        job["stage"] = json!("matching");
        if !publish(&ctx, STATUS, &job) {
            return;
        }
        let Some(clusters) = similarity::clusters(&rows, || !active(&ctx, STATUS, &job)) else {
            return;
        };
        for indices in clusters.into_iter().filter(|c| c.len() > 1) {
            let members: Vec<_> = indices.iter().map(|i| &buckets[&order[*i]][0]).collect();
            groups.push(json!({"id":format!("similar-{}",ident(members[0])),"kind":"similar-image","members":members}));
        }
    }
    let mut m = lock(&ctx);
    if m[STATUS]["jobId"] != job["jobId"] || m[STATUS]["status"] != "running" {
        return;
    }
    job["status"] = json!("completed");
    job["groupCount"] = json!(groups.len());
    m.insert(STATUS.into(), job);
    m.insert(GROUPS.into(), V::Array(groups));
    m.insert(ISSUES.into(), V::Array(issues.into_values().collect()));
}
fn start(ctx: &Context, input: &V, mode: &V, refresh: &str) -> Res {
    if !input.is_array() || list(input).len() > 50000 {
        return Err("请选择不超过 50,000 项的素材范围。".into());
    }
    let visual = mode == "visual";
    let mut seen = HashSet::new();
    let mut refs = vec![];
    let mut library = ctx.library()?;
    if !refresh.is_empty() {
        library.handle("library:refresh", &[json!(refresh)])?;
    }
    for r in list(input) {
        if check_ref(r).is_err() || !seen.insert(ident(r)) {
            continue;
        }
        let Ok(a) = library.asset(reg(r), id(r)) else {
            continue;
        };
        if a["trashed"] == true
            || visual && !image(&a)
            || reg(r) != refresh && revision(&a) != s(&r["revision"])
        {
            continue;
        }
        refs.push(json!({"registrationId":reg(r),"assetId":id(r),"name":a["name"],"byteCount":a["byteCount"],"extension":a["extension"],"kind":a["kind"],"sourceName":library.entry(reg(r))?["name"],"revision":revision(&a)}))
    }
    drop(library);
    if refs.len() < 2 {
        return Err("至少需要选择两份有效素材。".into());
    }
    let job = json!({"jobId":uuid(),"mode":if visual{"visual"}else{"exact"},"status":"running","stage":if visual{"reading-index"}else{"hashing"},"total":refs.len(),"processed":0,"candidates":0,"hashed":0,"indexed":0,"unindexed":0,"failed":0,"groupCount":0,"message":""});
    begin(ctx, STATUS, &job)?;
    put(ctx, GROUPS, json!([]));
    put(ctx, ISSUES, json!([]));
    put(ctx, REFS, V::Array(refs.clone()));
    let runner = ctx.clone();
    let j = job.clone();
    std::thread::spawn(move || scan(runner, j, refs));
    Ok(job)
}
fn selected(group: &V, cmd: &V) -> Res<Vec<V>> {
    let known: HashMap<_, _> = list(&group["members"])
        .iter()
        .map(|r| (ident(r), r))
        .collect();
    let mut seen = HashSet::new();
    let mut selected = vec![];
    for r in list(&cmd["selected"]) {
        let key = ident(r);
        let item = known.get(&key).ok_or(STALE)?;
        if item["revision"] != r["revision"] || !seen.insert(key) {
            return Err(STALE.into());
        }
        selected.push((*item).clone());
    }
    if selected.is_empty() || selected.len() >= known.len() {
        return Err("至少需要保留一份原件。".into());
    }
    Ok(selected)
}
fn merge_preview(library: &V, keeper: &V, assets: &[V]) -> Res {
    let additions = |key: &str| {
        let mut names: HashSet<String> = list(&keeper[key]).iter().map(|x| fold(s(x))).collect();
        assets
            .iter()
            .flat_map(|a| list(&a[key]))
            .filter(|x| names.insert(fold(s(x))))
            .cloned()
            .collect::<Vec<_>>()
    };
    let mut collections = vec![];
    for cid in additions("collectionIds") {
        let mut parts = vec![];
        let mut seen = HashSet::new();
        let mut k = s(&cid);
        while !k.is_empty() && seen.insert(k) {
            let c = list(&library["collections"])
                .iter()
                .find(|c| c["id"] == k)
                .ok_or(STALE)?;
            parts.push(s(&c["name"]));
            k = s(&c["parentId"]);
        }
        parts.reverse();
        collections.push(parts.join(" / "));
    }
    Ok(
        json!({"ok":true,"revision":library["revision"],"keeperName":keeper["name"],"addedTags":additions("tags"),"addedCollections":collections}),
    )
}
fn modify(ctx: &Context, name: &str, cmd: &V) -> Res {
    let job = get(ctx, STATUS);
    let mut groups = get(ctx, GROUPS);
    if job["jobId"] != cmd["jobId"] || job["status"] != "completed" {
        return Err(STALE.into());
    }
    let group = list(&groups)
        .iter()
        .find(|g| g["id"] == cmd["groupId"])
        .ok_or(STALE)?;
    let selected = selected(group, cmd)?;
    let mut library = ctx.library()?;
    let valid = |r: &V| -> Res {
        let a = library.asset(reg(r), id(r))?;
        if a["trashed"] == true || revision(&a) != s(&r["revision"]) {
            return Err(STALE.into());
        }
        fs::File::open(library.original(reg(r), id(r))?).map_err(|_| STALE)?;
        Ok(a)
    };
    let mut failed = vec![];
    let mut moved = vec![];
    if name == "duplicates:trash" {
        let key = |r: &V| {
            if let Ok(e) = library.entry(reg(r)) {
                if e["kind"] == "jiancang" {
                    return format!("sync:{}:{}", s(&e["libraryId"]), id(r));
                }
            }
            ident(r)
        };
        let removing: HashSet<_> = selected.iter().map(key).collect();
        if !list(&group["members"])
            .iter()
            .any(|r| !removing.contains(&key(r)) && valid(r).is_ok())
        {
            return Err("至少需要保留一份当前可以读取的原件。".into());
        }
        let mut targets = BTreeMap::new();
        for r in selected {
            match valid(&r) {
                Ok(_) => targets
                    .entry(reg(&r).to_string())
                    .or_insert_with(Vec::new)
                    .push(r),
                Err(message) => failed.push(json!({"reference":r,"message":message})),
            }
        }
        for (registration, items) in targets {
            match library.mutate(
                &registration,
                &json!({"action":"trash","ids":items.iter().map(id).collect::<Vec<_>>()}),
            ) {
                Ok(_) => moved.extend(items),
                Err(message) => {
                    for r in items {
                        failed.push(json!({"reference":r,"message":message}))
                    }
                }
            }
        }
    } else {
        let keeper = list(&group["members"])
            .iter()
            .find(|r| {
                ident(r) == ident(&cmd["keeper"]) && r["revision"] == cmd["keeper"]["revision"]
            })
            .ok_or(STALE)?;
        let k = reg(keeper);
        if group["kind"] != "same-original"
            || library.entry(k)?["kind"] != "local"
            || selected.iter().any(|r| reg(r) != k || id(r) == id(keeper))
        {
            return Err("合并标签和集合仅适用于同一本地库的相同原件。".into());
        }
        let keep = valid(keeper)?;
        let assets = selected.iter().map(valid).collect::<Res<Vec<_>>>()?;
        let state = library.state();
        let snapshot = &list(&state["catalogs"])
            .iter()
            .find(|c| c["libraryId"] == k)
            .ok_or(STALE)?["library"];
        if name == "duplicates:preview-merge" {
            return merge_preview(snapshot, &keep, &assets);
        }
        if snapshot["revision"] != cmd["revision"] {
            return Err(STALE.into());
        }
        let mut expected = json!({});
        for a in assets.iter().chain([&keep]) {
            expected[s(&a["id"])] = a["mediaRevision"].clone()
        }
        library.mutate(k,&json!({"action":"mergeDuplicates","keeperId":id(keeper),"ids":selected.iter().map(id).collect::<Vec<_>>(),"expectedRevision":cmd["revision"],"expectedMedia":expected}))?;
        moved = selected;
    }
    let state = library.state();
    drop(library);
    let removed: HashSet<_> = moved.iter().map(ident).collect();
    if let Some(rows) = groups.as_array_mut() {
        rows.retain_mut(|g| {
            if let Some(a) = g["members"].as_array_mut() {
                a.retain(|x| !removed.contains(&ident(x)));
                a.len() > 1
            } else {
                false
            }
        });
        let mut m = lock(ctx);
        if let Some(j) = m.get_mut(STATUS) {
            j["groupCount"] = json!(rows.len())
        }
        m.insert(GROUPS.into(), groups);
        if let Some(items) = m.get_mut(REFS).and_then(V::as_array_mut) {
            items.retain(|x| !removed.contains(&ident(x)))
        }
    }
    Ok(
        json!({"ok":true,"moved":moved,"failed":failed,"state":state,"message":format!("已处理 {} 项，{} 项未完成。",moved.len(),failed.len())}),
    )
}
pub(super) fn handle(ctx: &Context, name: &str, args: &[V]) -> Res {
    let _guard = REVIEW.lock().map_err(|_| STALE)?;
    let a = arg(args, 0);
    let b = arg(args, 1);
    match name {
        "duplicates:start" => start(ctx, a, b, ""),
        "duplicates:status" => {
            let mut j = get(ctx, STATUS);
            if j.is_object() {
                j["groups"] = get(ctx, GROUPS);
                j["issues"] = get(ctx, ISSUES)
            }
            Ok(j)
        }
        "duplicates:cancel" => Ok(cancel(ctx, STATUS, a)),
        "duplicates:resume" | "duplicates:retry" => {
            let j = get(ctx, STATUS);
            if j["jobId"] != *a
                || j["status"] == "running"
                || name == "duplicates:resume" && j["status"] != "cancelled"
            {
                return Err(STALE.into());
            }
            start(ctx, &get(ctx, REFS), &j["mode"], s(b))
        }
        "duplicates:trash" | "duplicates:preview-merge" | "duplicates:merge" => {
            modify(ctx, name, a)
        }
        _ => Err("无法识别查重命令。".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn review_is_bound_to_the_scanned_revision() {
        let x = json!({"registrationId":"a","assetId":"x","revision":"1"});
        let y = json!({"registrationId":"a","assetId":"y","revision":"2"});
        let group = json!({"members":[x,y]});
        assert_eq!(
            selected(&group, &json!({"selected":[x]})).unwrap(),
            vec![x.clone()]
        );
        assert!(selected(&group, &json!({"selected":[x,y]})).is_err());
        assert!(selected(
            &group,
            &json!({"selected":[{"registrationId":"a","assetId":"x","revision":"old"}]})
        )
        .is_err());
    }
}
