// The renderer owns NFKC, locale, field boundaries and aliases. Never normalize
// or tokenize a second time. Each UTF-8 text has the same ordinal as its asset.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::{
    fs::File,
    io::{BufWriter, Read, Seek, SeekFrom, Write},
    path::PathBuf,
};

const MAX_DOCS: usize = 500_000;
const MAX_TOTAL: usize = 96 * 1024 * 1024;
const MAX_DOC: usize = 512 * 1024;
const MAX_PATCH: usize = 1024 * 1024;
const MAX_ENTRIES: usize = 500;
const MAX_TERMS: usize = 256;
const MAX_QUERY: usize = 64 * 1024;
const INVALID: &str = "搜索请求超出限制或无效";
const STALE: &str = "搜索索引版本不匹配";

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Operation {
    Reset,
    Patch,
    Query,
    Clear,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    op: Operation,
    generation: String,
    size: Option<usize>,
    revision: Option<u32>,
    #[serde(default)]
    entries: Vec<(usize, String)>,
    #[serde(default)]
    terms: Vec<(String, bool)>,
}

// Each block covers 64 consecutive ordinals. Folding trigrams into 512
// posting masks bounds memory even on OCR, random file names or long URLs.
// Collisions can only add candidates; exact matching always decides the result.
const SLOTS: usize = 512;
type Block = [u64; SLOTS];
const MAX_PROBES: usize = 16;

fn slots(text: &str) -> impl Iterator<Item = usize> + '_ {
    text.as_bytes().windows(3).map(|g| {
        let gram = u32::from_le_bytes([g[0], g[1], g[2], 0]);
        (gram.wrapping_mul(0x9e37_79b1) >> (32 - SLOTS.ilog2())) as usize
    })
}

#[derive(Default)]
pub(crate) struct Session {
    generation: String,
    revision: u32,
    loaded: usize,
    bytes: usize,
    docs: Vec<Option<Box<str>>>,
    postings: Vec<Block>,
    pub(crate) cache_path: Option<PathBuf>,
    cache: Option<File>,
    restored: usize,
    ready: Vec<bool>,
}

impl Session {
    pub(crate) fn apply(&mut self, req: Request) -> Result<Vec<u8>, &'static str> {
        if req.generation.is_empty() || req.generation.len() > 128 {
            return Err(INVALID);
        }
        if !matches!(req.op, Operation::Reset) && req.generation != self.generation {
            return Err(STALE);
        }
        if !matches!(req.op, Operation::Patch) && !req.entries.is_empty()
            || !matches!(req.op, Operation::Query) && !req.terms.is_empty()
        {
            return Err(INVALID);
        }
        match req.op {
            Operation::Reset => {
                let size = req.size.filter(|&size| size <= MAX_DOCS).ok_or(INVALID)?;
                if req.revision != Some(0) || self.generation == req.generation {
                    return Err(STALE);
                }
                // Drop the old catalog before allocating another one.
                let path = self.cache_path.take();
                *self = Self::default();
                self.cache_path = path;
                self.cache = self.cache_path.as_ref().and_then(|p| File::open(p).ok());
                self.ready.resize(size.div_ceil(64), false);
                self.docs.resize_with(size, || None);
                self.postings.resize_with(size.div_ceil(64), || [0; SLOTS]);
                self.generation = req.generation;
            }
            Operation::Clear => *self = Self::default(),
            Operation::Patch => {
                let next = self.revision.checked_add(1).ok_or(STALE)?;
                if req.size != Some(self.docs.len()) || req.revision != Some(next) {
                    return Err(STALE);
                }
                self.patch(req.entries)?;
                self.revision = next;
            }
            Operation::Query => {
                if req.size != Some(self.docs.len())
                    || req.revision != Some(self.revision)
                    || self.loaded != self.docs.len()
                {
                    return Err(STALE);
                }
                if req.terms.len() > MAX_TERMS
                    || req.terms.iter().any(|(term, _)| term.is_empty())
                    || req.terms.iter().map(|(term, _)| term.len()).sum::<usize>() > MAX_QUERY
                {
                    return Err(INVALID);
                }
                return Ok(self.query(&req.terms));
            }
        }
        Ok(Vec::new())
    }

    fn patch(&mut self, entries: Vec<(usize, String)>) -> Result<(), &'static str> {
        if entries.is_empty() || entries.len() > MAX_ENTRIES {
            return Err(INVALID);
        }
        // Validate the entire patch first. Rejected batches must never leave
        // half-updated documents attached to a previously acknowledged revision.
        // Initial WebView batches are ordered; only arbitrary edits need a set.
        let ordered = entries.windows(2).all(|pair| pair[0].0 < pair[1].0);
        let mut seen = HashSet::new();
        let mut incoming = 0;
        let mut replaced = 0;
        for (id, text) in &entries {
            if *id >= self.docs.len() || text.len() > MAX_DOC || (!ordered && !seen.insert(*id)) {
                return Err(INVALID);
            }
            incoming += text.len();
            replaced += self.docs[*id].as_deref().map_or(0, str::len);
        }
        let bytes = self.bytes - replaced + incoming;
        if incoming > MAX_PATCH || bytes > MAX_TOTAL {
            return Err(INVALID);
        }
        let was_incomplete = self.loaded < self.docs.len();
        let mut touched = Vec::with_capacity(entries.len().div_ceil(64) + 1);
        for (id, text) in entries {
            if !self.ready[id / 64] {
                if self.docs[id].is_none() {
                    self.loaded += 1;
                }
                self.docs[id] = Some(text.into_boxed_str());
                if touched.last() != Some(&(id / 64)) {
                    touched.push(id / 64);
                }
                continue;
            }
            let block = &mut self.postings[id / 64];
            let bit = 1u64 << (id % 64);
            if let Some(old) = &self.docs[id] {
                if old.as_ref() == text {
                    continue;
                }
                if old.len() > SLOTS {
                    for mask in block.iter_mut() {
                        *mask &= !bit;
                    }
                } else {
                    for slot in slots(old) {
                        block[slot] &= !bit;
                    }
                }
            } else {
                self.loaded += 1;
            }
            for slot in slots(&text) {
                block[slot] |= bit;
            }
            self.docs[id] = Some(text.into_boxed_str());
        }
        if !ordered {
            touched.sort_unstable();
            touched.dedup();
        }
        for n in touched {
            let docs = &self.docs[n * 64..self.docs.len().min((n + 1) * 64)];
            if docs.iter().any(Option::is_none) {
                continue;
            }
            let block = &mut self.postings[n];
            if self
                .cache
                .as_mut()
                .is_some_and(|f| Self::restore_block(f, n, docs, block))
            {
                self.restored += 1;
            } else {
                for (i, text) in docs.iter().enumerate() {
                    for slot in slots(text.as_deref().unwrap_or_default()) {
                        block[slot] |= 1 << i;
                    }
                }
            }
            self.ready[n] = true;
        }
        if was_incomplete && self.loaded == self.docs.len() {
            self.cache = None;
            if self.restored != self.postings.len() {
                let _ = self.save_cache();
            }
        }
        self.bytes = bytes;
        Ok(())
    }

    // Fixed records contain folded posting masks only. Exact length-prefixed
    // inputs bind each ordinal to its document, including OCR and tag aliases.
    fn digest(docs: &[Option<Box<str>>], bytes: &[u8]) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(b"jiancang-trigrams-v2");
        for d in docs {
            let text = d.as_deref().unwrap_or_default();
            h.update((text.len() as u64).to_le_bytes());
            h.update(text.as_bytes());
        }
        h.update(bytes);
        h.finalize().into()
    }
    fn restore_block(f: &mut File, n: usize, docs: &[Option<Box<str>>], out: &mut Block) -> bool {
        let mut bytes = [0u8; SLOTS * 8];
        let mut digest = [0u8; 32];
        if f.seek(SeekFrom::Start((n * (bytes.len() + 32)) as u64))
            .is_err()
            || f.read_exact(&mut digest).is_err()
            || f.read_exact(&mut bytes).is_err()
            || digest != Self::digest(docs, &bytes)
        {
            return false;
        }
        for (dst, chunk) in out.iter_mut().zip(bytes.chunks_exact(8)) {
            *dst = u64::from_le_bytes(chunk.try_into().unwrap());
        }
        true
    }
    fn save_cache(&self) -> std::io::Result<()> {
        let Some(path) = &self.cache_path else {
            return Ok(());
        };
        let Some(dir) = path.parent() else {
            return Ok(());
        };
        std::fs::create_dir_all(dir)?;
        let mut temp = tempfile::NamedTempFile::new_in(dir)?;
        {
            let mut writer = BufWriter::with_capacity(131072, temp.as_file_mut());
            let mut bytes = [0u8; SLOTS * 8];
            for (docs, block) in self.docs.chunks(64).zip(&self.postings) {
                for (chunk, mask) in bytes.chunks_exact_mut(8).zip(block) {
                    chunk.copy_from_slice(&mask.to_le_bytes());
                }
                writer.write_all(&Self::digest(docs, &bytes))?;
                writer.write_all(&bytes)?;
            }
            writer.flush()?;
        }
        temp.persist(path)?;
        Ok(())
    }

    fn query(&self, terms: &[(String, bool)]) -> Vec<u8> {
        // A negated substring cannot exclude a posting without checking the
        // original text. Short and negative-only queries use the sequential path.
        let mut probes = Vec::with_capacity(MAX_PROBES);
        for slot in terms
            .iter()
            .filter(|(_, neg)| !neg)
            .flat_map(|(text, _)| slots(text))
        {
            if !probes.contains(&slot) {
                probes.push(slot);
                if probes.len() == MAX_PROBES {
                    break;
                }
            }
        }
        let matches = |doc: &Option<Box<str>>| {
            doc.as_deref().is_some_and(|text| {
                terms
                    .iter()
                    .all(|(term, neg)| (text.starts_with(term) || text.contains(term)) != *neg)
            })
        };
        let mut bitmap = Vec::with_capacity(self.postings.len() * 8);
        for (docs, block) in self.docs.chunks(64).zip(&self.postings) {
            let mut mask = u64::MAX;
            for &slot in &probes {
                mask &= block[slot];
                if mask == 0 {
                    break;
                }
            }
            let mut hits = 0u64;
            if mask.count_ones() as usize > docs.len() / 4 {
                for (bit, doc) in docs.iter().enumerate() {
                    if matches(doc) {
                        hits |= 1 << bit;
                    }
                }
            } else {
                while mask != 0 {
                    let bit = mask.trailing_zeros() as usize;
                    if matches(&docs[bit]) {
                        hits |= 1 << bit;
                    }
                    mask &= mask - 1;
                }
            }
            bitmap.extend_from_slice(&hits.to_le_bytes());
        }
        bitmap.truncate(self.docs.len().div_ceil(8));
        bitmap
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn run(session: &mut Session, input: Value) -> Result<Vec<u8>, &'static str> {
        session.apply(serde_json::from_value(input).unwrap())
    }

    fn reset(session: &mut Session, size: usize) {
        assert_eq!(
            run(
                session,
                json!({
                    "op":"reset", "generation":"a", "revision":0, "size":size
                })
            ),
            Ok(vec![])
        );
    }

    fn patch(
        session: &mut Session,
        revision: u32,
        entries: Value,
    ) -> Result<Vec<u8>, &'static str> {
        let size = session.docs.len();
        run(
            session,
            json!({
                "op":"patch", "generation":"a", "revision":revision, "size":size, "entries":entries
            }),
        )
    }

    fn find(session: &mut Session, terms: Value) -> Result<Vec<u8>, &'static str> {
        let size = session.docs.len();
        let revision = session.revision;
        run(
            session,
            json!({
                "op":"query", "generation":"a", "revision":revision, "size":size, "terms":terms
            }),
        )
    }

    #[test]
    fn little_endian_bits_cross_blocks_and_clear_padding() {
        let mut s = Session::default();
        reset(&mut s, 67);
        let rows: Vec<_> = (0..67)
            .rev()
            .map(|i| {
                let text = if matches!(i, 0 | 7 | 8 | 63 | 64 | 66) {
                    "春季🌱\0摄影"
                } else {
                    "无"
                };
                (i, text)
            })
            .collect();
        patch(&mut s, 1, json!(rows)).unwrap();
        assert_eq!(
            find(&mut s, json!([["🌱", false]])).unwrap(),
            [129, 1, 0, 0, 0, 0, 0, 128, 5]
        );
        assert_eq!(
            find(&mut s, json!([["摄影", true]])).unwrap(),
            [126, 254, 255, 255, 255, 255, 255, 127, 2]
        );
        assert_eq!(
            find(&mut s, json!([["春季", false], ["摄影", true]])).unwrap(),
            [0; 9]
        );
        assert_eq!(find(&mut s, json!([["🌱 摄影", false]])).unwrap(), [0; 9]);
        assert_eq!(
            find(&mut s, json!([])).unwrap(),
            [255, 255, 255, 255, 255, 255, 255, 255, 7]
        );
    }

    #[test]
    fn incomplete_obsolete_and_partial_patches_are_not_applied() {
        let mut s = Session::default();
        reset(&mut s, 2);
        patch(&mut s, 1, json!([[0, "old"]])).unwrap();
        assert_eq!(find(&mut s, json!([])), Err(STALE));
        patch(&mut s, 2, json!([[1, ""]])).unwrap();
        for bad in [
            json!([[0, "new"], [2, "x"]]),
            json!([[0, "new"], [0, "y"]]),
            json!([]),
        ] {
            assert_eq!(patch(&mut s, 3, bad), Err(INVALID));
        }
        assert_eq!(patch(&mut s, 2, json!([[1, "new"]])), Err(STALE));
        assert_eq!(patch(&mut s, 4, json!([[1, "new"]])), Err(STALE));
        assert_eq!(find(&mut s, json!([["old", false]])), Ok(vec![1]));
        assert_eq!(
            run(
                &mut s,
                json!({"op":"query","generation":"a","revision":1,"size":2})
            ),
            Err(STALE)
        );
        assert_eq!(
            run(
                &mut s,
                json!({"op":"query","generation":"a","revision":2,"size":1})
            ),
            Err(STALE)
        );
        run(
            &mut s,
            json!({"op":"reset","generation":"b","revision":0,"size":2}),
        )
        .unwrap();
        assert_eq!(patch(&mut s, 1, json!([[0, "old"]])), Err(STALE));
        assert_eq!(
            run(&mut s, json!({"op":"clear","generation":"a"})),
            Err(STALE)
        );
        run(&mut s, json!({"op":"clear","generation":"b"})).unwrap();
        assert!(s.docs.is_empty() && s.postings.is_empty());
    }

    #[test]
    fn caps_and_overwrites_respect_byte_budget() {
        let mut s = Session::default();
        assert_eq!(
            run(
                &mut s,
                json!({"op":"reset","generation":"a","revision":0,"size":MAX_DOCS+1})
            ),
            Err(INVALID)
        );
        reset(&mut s, 3);
        assert_eq!(
            patch(&mut s, 1, json!([[0, "春".repeat(MAX_DOC / 3 + 1)]])),
            Err(INVALID)
        );
        assert_eq!(
            patch(
                &mut s,
                1,
                json!([[0, "x".repeat(MAX_DOC)], [1, "y".repeat(MAX_DOC)], [2, "z"]])
            ),
            Err(INVALID)
        );
        patch(
            &mut s,
            1,
            json!([[0, "cc".repeat(SLOTS)], [1, "ab"], [2, "name"]]),
        )
        .unwrap();
        patch(&mut s, 2, json!([[1, "ab"], [0, "new"]])).unwrap();
        assert_eq!(s.bytes, 9);
        assert_eq!(find(&mut s, json!([["ccc", false]])), Ok(vec![0]));
        assert_eq!(find(&mut s, json!([["new", false]])), Ok(vec![1]));
        assert_eq!(
            find(&mut s, json!([["a", false], ["m", true]])),
            Ok(vec![2])
        );
    }

    #[test]
    fn folded_grams_are_verified_against_the_entire_document() {
        // At least two of SLOTS+1 distinct trigrams collide by construction.
        let mut keys: Vec<Option<String>> = vec![None; SLOTS];
        let (x, y) = (0..=SLOTS)
            .find_map(|n| {
                let text = format!("{n:03x}");
                let slot = slots(&text).next().unwrap();
                keys[slot].replace(text.clone()).map(|old| (old, text))
            })
            .unwrap();
        let mut s = Session::default();
        reset(&mut s, 16);
        let mut docs = vec![""; 16];
        docs[3] = &x;
        docs[9] = &y;
        patch(
            &mut s,
            1,
            json!(docs.into_iter().enumerate().collect::<Vec<_>>()),
        )
        .unwrap();
        assert_eq!(find(&mut s, json!([[x, false]])), Ok(vec![8, 0]));
        assert_eq!(find(&mut s, json!([[y, false]])), Ok(vec![0, 2]));
    }
}

#[cfg(test)]
mod persistence {
    use super::*;
    #[test]
    fn reopen_patch_and_repair() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("search.bin");
        let load = |count: usize| {
            let mut s = Session {
                cache_path: Some(file.clone()),
                ..Default::default()
            };
            s.apply(Request {
                op: Operation::Reset,
                generation: "test".into(),
                size: Some(count),
                revision: Some(0),
                entries: vec![],
                terms: vec![],
            })
            .unwrap();
            for i in (0..count).step_by(500) {
                s.patch(
                    (i..count.min(i + 500))
                        .map(|j| {
                            (
                                j,
                                format!(
                                    "{} 设计 project{}",
                                    if j % 10 == 0 { "海报" } else { "参考" },
                                    j
                                ),
                            )
                        })
                        .collect(),
                )
                .unwrap();
            }
            s
        };
        assert_eq!(load(530).restored, 0);
        let mut cached = load(530);
        assert_eq!(cached.restored, 9);
        cached.patch(vec![(0, "替换".into())]).unwrap();
        assert_eq!(cached.query(&[("海报".into(), false)])[0], 0);
        assert_eq!(cached.query(&[("替换".into(), false)])[0], 1);
        let mut bytes = std::fs::read(&file).unwrap();
        bytes[40] ^= 1;
        std::fs::write(&file, bytes).unwrap();
        assert_eq!(load(530).restored, 8);
        assert_eq!(load(530).restored, 9);
        if std::env::var_os("JC_SEARCH_PERF").is_some() {
            for n in [100_000, 300_000, 500_000] {
                std::fs::remove_file(&file).unwrap();
                for pass in 0..2 {
                    let t = std::time::Instant::now();
                    let index = load(n);
                    let build = t.elapsed();
                    assert_eq!(index.restored, if pass == 0 { 0 } else { n.div_ceil(64) });
                    let q = std::time::Instant::now();
                    let result = index.query(&[("海报".into(), false)]);
                    let elapsed = q.elapsed();
                    for i in 0..n {
                        assert_eq!(result[i / 8] & (1 << (i % 8)) != 0, i % 10 == 0);
                    }
                    println!(
                        "docs={n} pass={pass} restored={} build={build:?} query={elapsed:?}",
                        index.restored
                    );
                }
            }
        }
    }
}
