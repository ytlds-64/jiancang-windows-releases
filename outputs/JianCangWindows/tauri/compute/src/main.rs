// Candidate-only CPU worker. Data on stdin never supplies a path to the scanner.
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{self, BufRead, Read, Write};
use std::path::Path;

#[derive(Clone, Deserialize)]
struct Row {
    signature: [u16; 4],
    aspect: f64,
    flat: bool,
    color: Option<[u8; 3]>,
}

fn close(a: &Row, b: &Row) -> bool {
    if a.flat != b.flat || (a.aspect / b.aspect).ln().abs() > 0.36 {
        return false;
    }
    if let (Some(x), Some(y)) = (a.color, b.color) {
        let dist: u32 = (0..3)
            .map(|n| (i32::from(x[n]) - i32::from(y[n])).pow(2) as u32)
            .sum();
        if dist > if a.flat { 1024 } else { 9025 } {
            return false;
        }
    }
    (0..4)
        .map(|i| (a.signature[i] ^ b.signature[i]).count_ones())
        .sum::<u32>()
        <= 10
}

// Preserve renderer order including ties. Each member must qualify, not just the representative.
fn clusters(rows: &[Row]) -> Vec<Vec<usize>> {
    let mut masks = vec![0u16];
    for bit in 0..16 {
        masks.push(1 << bit);
        for other in 0..bit {
            masks.push((1 << bit) | (1 << other));
        }
    }
    let mut buckets: [HashMap<u16, Vec<usize>>; 4] = Default::default();
    let mut seen = vec![usize::MAX; rows.len()];
    let mut groups: Vec<Vec<usize>> = vec![];
    'asset: for (i, row) in rows.iter().enumerate() {
        for (part, bucket) in buckets.iter().enumerate() {
            for mask in &masks {
                if let Some(candidates) = bucket.get(&(row.signature[part] ^ mask)) {
                    for &c in candidates {
                        if seen[c] == i {
                            continue;
                        }
                        seen[c] = i;
                        if groups[c].iter().all(|&j| close(&rows[j], row)) {
                            groups[c].push(i);
                            continue 'asset;
                        }
                    }
                }
            }
        }
        for (n, bucket) in buckets.iter_mut().enumerate() {
            bucket
                .entry(row.signature[n])
                .or_default()
                .push(groups.len());
        }
        groups.push(vec![i]);
    }
    groups
}

// Explicit offline scan of one directory. Skip links, folders and unstable files.
fn scan(root: &Path) -> io::Result<()> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let item = entry?;
        if !item.file_type()?.is_file() {
            continue;
        }
        let before = item.metadata()?;
        let mut file = std::fs::File::open(item.path())?;
        let mut hash = Sha256::new();
        let bytes = io::copy(&mut file, &mut hash)?;
        let after = file.metadata()?;
        if before.len() != bytes
            || after.len() != bytes
            || before.modified()? != after.modified()?
        {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "changed file"));
        }
        files.push((item.file_name(), bytes, format!("{:x}", hash.finalize())));
    }
    files.sort();
    for (name, bytes, sha) in files {
        println!("{}", json!([name.to_string_lossy(), bytes, sha]));
    }
    Ok(())
}

// Documents arrive normalized by the same zh-CN JS canonicalizer used by the UI.
// Keep stable ascending ordinals for equal scores across incremental updates.
use std::collections::{BTreeMap, BTreeSet};
#[derive(Default)]
struct Index {
    documents: BTreeMap<u32, String>,
    postings: HashMap<[u8; 3], BTreeSet<u32>>,
}
impl Index {
    fn change(&mut self, id: u32, text: Option<String>) {
        if let Some(old) = self.documents.remove(&id) {
            for gram in old.as_bytes().windows(3) {
                if let Some(set) = self.postings.get_mut(gram) {
                    set.remove(&id);
                    if set.is_empty() {
                        self.postings.remove(gram);
                    }
                }
            }
        }
        if let Some(value) = text {
            for g in value.as_bytes().windows(3) {
                self.postings
                    .entry([g[0], g[1], g[2]])
                    .or_default()
                    .insert(id);
            }
            self.documents.insert(id, value);
        }
    }
    fn query(&self, terms: &[(String, bool)]) -> Vec<u32> {
        let matches = |text: &String| terms.iter().all(|(term, neg)| text.contains(term) != *neg);
        let mut best: Option<&BTreeSet<u32>> = None;
        for (word, neg) in terms {
            if *neg {
                continue;
            }
            for gram in word.as_bytes().windows(3) {
                let Some(set) = self.postings.get(gram) else {
                    return vec![];
                };
                if best.is_none_or(|old| set.len() < old.len()) {
                    best = Some(set)
                }
            }
        }
        if let Some(ids) = best {
            ids.iter()
                .filter(|i| matches(&self.documents[i]))
                .copied()
                .collect()
        } else {
            self.documents
                .iter()
                .filter(|(_, v)| matches(v))
                .map(|(&i, _)| i)
                .collect()
        }
    }
}

fn main() -> io::Result<()> {
    let args: Vec<_> = std::env::args_os().collect();
    if args.len() == 3 && args[1] == "--scan" {
        return scan(Path::new(&args[2]));
    }
    let mut index = Index::default();
    let mut input = io::stdin().lock();
    let mut out = io::stdout().lock();
    loop {
        let mut data = Vec::new();
        if input
            .by_ref()
            .take(64 * 1024 * 1024)
            .read_until(b'\n', &mut data)?
            == 0
        {
            break;
        }
        if data.last() != Some(&b'\n') {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut request: Value = serde_json::from_slice(&data)?;
        let answer = match request["op"].as_str() {
            Some("patch") => {
                let entries: Vec<(u32, Option<String>)> =
                    serde_json::from_value(request["entries"].take())?;
                for (id, text) in entries {
                    index.change(id, text);
                }
                json!(index.documents.len())
            }
            Some("query") => {
                let terms: Vec<(String, bool)> = serde_json::from_value(request["terms"].take())?;
                json!(index.query(&terms))
            }
            Some("similar") => {
                let rows: Vec<Row> = serde_json::from_value(request["rows"].take())?;
                if rows.len() > 50_000 || rows.iter().any(|row| row.aspect <= 0.) {
                    return Err(io::ErrorKind::InvalidInput.into());
                }
                json!(clusters(&rows))
            }
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        };
        serde_json::to_writer(&mut out, &answer)?;
        writeln!(out)?;
        out.flush()?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn incremental_updates_do_not_return_stale_entries() {
        let mut index = Index::default();
        index.change(1, Some("春季 01".into()));
        index.change(2, Some("春季 手帐".into()));
        assert_eq!(
            index.query(&[("春季".into(), false), ("手帐".into(), true)]),
            vec![1]
        );
        index.change(1, None);
        index.change(2, Some("01".into()));
        assert!(index.query(&[("春".into(), false)]).is_empty());
        assert_eq!(index.query(&[("1".into(), false)]), vec![2]);
    }
    #[test]
    fn groups_have_complete_linkage() {
        let a = Row {
            signature: [0; 4],
            color: None,
            aspect: 1.,
            flat: false,
        };
        let mut b = a.clone();
        b.signature[0] = 63;
        let mut c = b.clone();
        c.signature[1] = 63;
        assert_eq!(clusters(&[b, a, c]), [vec![0, 1], vec![2]]);
    }
}
