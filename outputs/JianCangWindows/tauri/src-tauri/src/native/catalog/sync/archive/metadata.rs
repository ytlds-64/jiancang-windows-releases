//! A local three-way merge between two independent directory-sync logs.
//! Keep the two old values separately: pre-existing differences are legitimate.
//! No path, content, membership, trash, or generation state crosses this bridge.
use super::*;

type Fields = BTreeMap<String, Value>;
const SCALARS: [&str; 5] = ["name", "note", "rating", "favorite", "sourceURL"];
const PHASE: &str = "正在同步素材信息";
const BASELINE_LIMIT: u64 = MAX * 4;

#[derive(Serialize, Deserialize, PartialEq)]
struct Pair {
    // Birth and trash/restore operation identities, including a delete/restore
    // cycle entirely between two runs with the same content hash.
    generation: [[String; 2]; 2],
    left: Fields,
    right: Fields,
    conflicts: BTreeSet<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct Ledger {
    writer: String,
    source: String,
    target: String,
    epoch: String,
    clocks: [Clock; 2],
    rows: BTreeMap<String, Pair>,
}

pub(super) struct Bridge {
    name: String,
    ledger: Ledger,
}

fn generation(store: &Store, key: &str) -> R<[String; 2]> {
    let op_id = |field| {
        store.assets[key]
            .winner(&store.ops, field)
            .map(|op| op.id.clone())
            .ok_or(BAD)
    };
    Ok([op_id("life")?, op_id("deletedAt")?])
}

fn values(store: &Store, key: &str) -> Fields {
    let state = &store.assets[key];
    let mut fields: Fields = SCALARS
        .into_iter()
        .map(|k| (k.to_owned(), state.get(&store.ops, k).clone()))
        .collect();
    // Use the projected live tags. Raw tag fields can outlive their birth.
    for tag in ids(&store.data["assets"][key]["tags"]) {
        fields.insert(format!("tag:{}", s(tag)), Value::Bool(true));
    }
    fields
}

fn ambiguous(store: &Store, key: &str, field: &str) -> bool {
    let entity = &store.assets[key];
    entity.fields.get(field).is_some_and(|versions| {
        versions.len() > 1
            && versions
                .iter()
                .skip(1)
                .any(|idx| store.ops[*idx].changes[field] != store.ops[versions[0]].changes[field])
    })
}

fn assign(fields: &mut Fields, changes: &mut Value, key: &str, value: Option<&Value>) {
    // An absent tag means false, whereas a cleared URL is an explicit null.
    changes[key] = write::wrap(key, value.unwrap_or(&Value::Bool(false)));
    if let Some(value) = value {
        fields.insert(key.into(), value.clone());
    } else {
        fields.remove(key);
    }
}

impl Pair {
    fn reconcile(
        &mut self,
        previous: &Self,
        source: &Store,
        target: &Store,
        key: &str,
    ) -> [Value; 2] {
        let mut to_left = json!({});
        let mut to_right = json!({});
        let mut fields: BTreeSet<_> = self.left.keys().chain(self.right.keys()).cloned().collect();
        // Even when a concurrent removal won inside one log, the bridge
        // must not use it to resolve that library's outstanding tag conflict.
        for store in [source, target] {
            fields.extend(
                store.assets[key]
                    .fields
                    .iter()
                    .filter(|(f, versions)| f.starts_with("tag:") && versions.len() > 1)
                    .map(|(f, _)| f.clone()),
            );
        }
        for field in fields {
            if ambiguous(source, key, &field) || ambiguous(target, key, &field) {
                self.conflicts.insert(field);
                continue;
            }
            let left = self.left.get(&field);
            let right = self.right.get(&field);
            if left == right {
                continue;
            }
            let a = previous.left.get(&field) != left;
            let b = previous.right.get(&field) != right;
            if previous.conflicts.contains(&field) || (a && b) {
                self.conflicts.insert(field);
            } else if a {
                assign(&mut self.right, &mut to_right, &field, left);
            } else if b {
                assign(&mut self.left, &mut to_left, &field, right);
            }
        }
        [to_left, to_right]
    }
}

impl Bridge {
    pub(super) fn load(ctx: &Context, plan: &Plan, source: &Store, target: &Store) -> R<Self> {
        if !uuid(&plan.metadata_epoch) {
            return Err(INVALID.into());
        }
        // Keep counters separate from NAS imports, even on older libraries
        // where the importer may also own the naming role.
        let seed = format!(
            "metadata-v1:{}:{}:{}",
            plan.source_id, plan.target_id, plan.device
        );
        let bytes = Sha256::digest(seed.as_bytes());
        let writer = Uuid::from_slice(&bytes[..16]).map_err(|_| BAD)?.to_string();
        let name = format!("nas-metadata-v1-{writer}.json");
        let path = ctx.profile.join(&name);
        let mut ledger = if path.try_exists().map_err(err)? {
            let old: Ledger =
                serde_json::from_value(load_json(&ctx.profile, &path, BASELINE_LIMIT)?)
                    .map_err(|_| INVALID)?;
            if old.writer != writer || old.source != plan.source_id || old.target != plan.target_id
            {
                return Err(WRONG.into());
            }
            old
        } else {
            Ledger {
                writer,
                source: plan.source_id.clone(),
                target: plan.target_id.clone(),
                ..Ledger::default()
            }
        };
        if ledger.epoch != plan.metadata_epoch {
            ledger.rows.clear();
            ledger.epoch = plan.metadata_epoch.clone();
        }
        let bridge = Self { name, ledger };
        bridge.check(source, target)?;
        Ok(bridge)
    }

    fn check(&self, source: &Store, target: &Store) -> R<()> {
        // An iCloud client can temporarily lose a *complete suffix*. Store
        // replay cannot distinguish that prefix from a healthy earlier log.
        if !dominates(&source.clock, &self.ledger.clocks[0])
            || !dominates(&target.clock, &self.ledger.clocks[1])
        {
            return Err(WAIT.into());
        }
        Ok(())
    }

    pub(super) fn merge(
        mut self,
        ctx: &Context,
        p: &mut Progress,
        (src, source): (&Path, &Store),
        (dst, target): (&Path, &Store),
    ) -> R<()> {
        self.check(source, target)?;
        let mut left = Writer::new(src, &self.ledger.writer, source);
        let mut right = Writer::new(dst, &self.ledger.writer, target);
        let mut old = std::mem::take(&mut self.ledger.rows);
        let rows = source.data["assets"].as_object().ok_or(BAD)?;
        p.stage_total = rows.len();
        p.stage_done = 0;
        p.report(ctx, PHASE);
        let mut source_lease = None;
        let mut changed = false;
        for (key, a) in rows {
            checkpoint(ctx)?;
            p.stage_done += 1;
            if p.stage_done % 32 == 0 {
                p.report(ctx, PHASE);
            }
            let b = &target.data["assets"][key];
            // Op::read requires the full SHA-256 of each descriptor to match
            // its entity ID. Never hydrate originals for a metadata-only run.
            if !b.is_object()
                || a["trashed"] == true
                || b["trashed"] == true
                || a["byteCount"] != b["byteCount"]
            {
                continue;
            }
            let mut row = Pair {
                generation: [generation(source, key)?, generation(target, key)?],
                left: values(source, key),
                right: values(target, key),
                conflicts: BTreeSet::new(),
            };
            if let Some(prev) = old.remove(key).filter(|p| p.generation == row.generation) {
                let [to_left, to_right] = row.reconcile(&prev, source, target, key);
                p.conflicts += row.conflicts.len();
                for field in row
                    .conflicts
                    .iter()
                    .take(100usize.saturating_sub(p.comparisons.len()))
                {
                    let preview = |v: &Value| match v {
                        Value::String(text) => Value::String(text.chars().take(512).collect()),
                        _ => v.clone(),
                    };
                    p.comparisons.push(json!({"name":preview(&a["name"]),"field":field,
                        "cloud":preview(&values(source,key).get(field).cloned().unwrap_or(Value::Null)),
                        "nas":preview(&values(target,key).get(field).cloned().unwrap_or(Value::Null))}));
                }
                if to_left.as_object().is_some_and(|v| !v.is_empty()) {
                    if source_lease.is_none() {
                        source_lease = Some(Lease::acquire(src)?);
                    }
                    checkpoint(ctx)?;
                    right.ensure_id()?;
                    append(&mut left, key, to_left)?;
                    p.metadata_to_source += 1;
                }
                if to_right.as_object().is_some_and(|v| !v.is_empty()) {
                    checkpoint(ctx)?;
                    left.ensure_id()?;
                    append(&mut right, key, to_right)?;
                    p.metadata_to_target += 1;
                }
                changed |= row != prev;
            } else {
                changed = true;
            }
            self.ledger.rows.insert(key.clone(), row);
        }
        checkpoint(ctx)?;
        left.ensure_id()?;
        right.ensure_id()?;
        // No cursor advances until every intended record is durable. If a
        // connection drops after one append, matching fields on retry emit
        // no duplicate record and the other direction still has its base.
        let clocks = [left.clock, right.clock];
        if !changed && old.is_empty() && self.ledger.clocks == clocks {
            p.report(ctx, PHASE);
            return Ok(());
        }
        self.ledger.clocks = clocks;
        let stage = stage(&ctx.profile, |file| {
            let mut out = std::io::BufWriter::new(&mut *file);
            serde_json::to_writer(&mut out, &self.ledger).map_err(|e| e.to_string())?;
            out.flush().map_err(err)?;
            drop(out);
            if file.metadata().map_err(err)?.len() > BASELINE_LIMIT {
                return Err(LIMIT.into());
            }
            Ok(())
        })?;
        if let Err(e) = fs::rename(&stage, ctx.profile.join(&self.name)) {
            let _ = fs::remove_file(stage);
            return Err(err(e));
        }
        p.report(ctx, PHASE);
        Ok(())
    }
}

fn append(writer: &mut Writer<'_>, key: &str, changes: Value) -> R<()> {
    // The descriptor must be the recipient's, not the peer's. Only the
    // allowed field changes are shared between independently owned logs.
    let store = writer.target;
    let desc = &store.ops[store.assets[key].descriptor.ok_or(BAD)?].descriptor;
    writer.append(write::record("asset", key, changes, desc))
}
