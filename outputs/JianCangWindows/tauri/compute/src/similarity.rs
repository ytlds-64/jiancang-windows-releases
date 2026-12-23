use serde::Deserialize;
use std::collections::HashMap;

#[derive(Clone, Deserialize)]
pub(crate) struct Row {
    pub(crate) signature: [u16; 4],
    pub(crate) aspect: f64,
    pub(crate) flat: bool,
    pub(crate) color: Option<[u8; 3]>,
}

fn close(a: &Row, b: &Row) -> bool {
    // Inclusive double-precision bounds for abs(Math.log(aspect ratio)) <= 0.36.
    // Use the same bounds as duplicate-review.cjs regardless of platform libm.
    if a.flat != b.flat
        || !(0.6976763260710311..=1.4333294145603401).contains(&(a.aspect / b.aspect))
    {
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
pub(crate) fn clusters(rows: &[Row], cancelled: impl Fn() -> bool) -> Option<Vec<Vec<usize>>> {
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
        if cancelled() {
            return None;
        }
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
    Some(groups)
}
