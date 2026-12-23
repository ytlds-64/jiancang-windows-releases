// The renderer owns NFKC, locale, field boundaries and aliases. Never normalize
// or tokenize a second time. Each UTF-8 text has the same ordinal as its asset.
use serde::Deserialize;
use std::collections::HashSet;

const MAX_DOCS: usize = 150_000;
const MAX_TOTAL: usize = 32 * 1024 * 1024;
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

// Each block covers 64 consecutive ordinals. Folding trigrams into 1024
// posting masks bounds memory even on OCR, random file names or long URLs.
// Collisions can only add candidates; exact matching always decides the result.
const SLOTS: usize = 1024;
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
                *self = Self::default();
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
        let mut seen = HashSet::with_capacity(entries.len());
        let mut incoming = 0;
        let mut replaced = 0;
        for (id, text) in &entries {
            if *id >= self.docs.len() || text.len() > MAX_DOC || !seen.insert(*id) {
                return Err(INVALID);
            }
            incoming += text.len();
            replaced += self.docs[*id].as_deref().map_or(0, str::len);
        }
        let bytes = self.bytes - replaced + incoming;
        if incoming > MAX_PATCH || bytes > MAX_TOTAL {
            return Err(INVALID);
        }
        for (id, text) in entries {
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
        self.bytes = bytes;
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
            doc.as_deref()
                .is_some_and(|text| terms.iter().all(|(term, neg)| text.contains(term) != *neg))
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
