//! Low-resolution shot sampling for local video search. The raw pipe has a
//! fixed frame budget; high-resolution decoding is limited to selected shots.
use super::*;

const FPS: usize = 4;
const PIXELS: usize = 40 * 24 * 3;
const WINDOW: f64 = 120.0;
const MAX_SHOTS: usize = 12;

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub(crate) struct Shot {
    pub start: f64,
    pub seconds: f64,
    pub end: f64,
}

fn shot(start: f64, end: f64) -> Shot {
    Shot {
        start,
        seconds: (start + end) / 2.,
        end,
    }
}

// Reject motion within a shot by requiring both a large absolute change
// and a peak relative to the preceding sample. Coalesce flashes and fades.
fn segments(bytes: &[u8], offset: f64, span: f64, limit: usize) -> Vec<Shot> {
    let mut prior: Option<&[u8]> = None;
    let mut changes = Vec::new();
    let mut previous = 0.;
    for (n, sample) in bytes.chunks_exact(PIXELS).enumerate() {
        if let Some(p) = prior {
            let mean = sample
                .iter()
                .zip(p)
                .map(|(a, b)| a.abs_diff(*b) as u32)
                .sum::<u32>() as f64
                / PIXELS as f64;
            let t = n as f64 / FPS as f64;
            if t >= 0.4 && t <= span - 0.4 && mean >= 28. && mean >= 1.45 * previous {
                changes.push((mean, t));
            }
            previous = mean;
        }
        prior = Some(sample);
    }
    changes.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut bounds = vec![0., span];
    for (_, t) in changes {
        if bounds.len() > limit {
            break;
        }
        if bounds.iter().all(|&v| (v - t).abs() >= 0.5) {
            bounds.push(t);
        }
    }
    bounds.sort_by(f64::total_cmp);
    let mut shots: Vec<_> = bounds
        .windows(2)
        .map(|w| shot(offset + w[0], offset + w[1]))
        .collect();
    // A static interview or screen recording can still contain changing text.
    while shots.len() < limit.min(3) {
        let Some((i, longest)) = shots
            .iter()
            .enumerate()
            .max_by(|(_, a), (_, b)| (a.end - a.start).total_cmp(&(b.end - b.start)))
        else {
            break;
        };
        if longest.end - longest.start < 8. {
            break;
        }
        let next = shot(longest.seconds, longest.end);
        shots[i] = shot(longest.start, longest.seconds);
        shots.insert(i + 1, next);
    }
    shots
}

fn frames(ctx: &Context, path: &Path, offset: f64, span: f64) -> Res<Vec<u8>> {
    let mut cmd = tool(ctx, "ffmpeg")?;
    cmd.args(["-nostdin", "-loglevel", "error", "-filter_threads", "1"]);
    restrict(&mut cmd);
    cmd.args(["-ss", &format!("{offset:.3}"), "-i"])
        .arg(path)
        .args([
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-t",
            &format!("{span:.3}"),
            "-vf",
            "fps=4:start_time=0,scale=40:24:flags=area",
            "-frames:v",
            "480",
            "-pix_fmt",
            "rgb24",
            "-c:v",
            "rawvideo",
            "-threads",
            "1",
            "-f",
            "rawvideo",
            "pipe:1",
        ]);
    run_tool(cmd, 12, (PIXELS * FPS) as u64 * WINDOW as u64, || {
        ctx.stopped()
    })
}

// Some containers contain decodable frames without a declared duration.
// Use the decoded frame count for that bounded interval, never a guessed end.
fn sample_unknown(ctx: &Context, path: &Path) -> Res<(Vec<Shot>, bool)> {
    let samples = frames(ctx, path, 0., WINDOW).unwrap_or_default();
    if ctx.stopped() {
        return Err(CANCELLED.into());
    }
    let span = (samples.len() / PIXELS) as f64 / FPS as f64;
    if span <= 0. {
        return Ok((vec![shot(0., 0.)], true));
    }
    Ok((segments(&samples, 0., span, MAX_SHOTS), true))
}

pub(crate) fn sample(
    ctx: &Context,
    path: &Path,
    length: Option<f64>,
    detailed: bool,
) -> Res<(Vec<Shot>, bool)> {
    let duration = length
        .filter(|d| d.is_finite() && *d > 0.)
        .or_else(|| {
            video::probe(ctx, path)
                .ok()
                .and_then(|v| v["duration"].as_f64())
        })
        .unwrap_or_default();
    if !duration.is_finite() || duration <= 0. {
        return sample_unknown(ctx, path);
    }
    // Long clips are sampled across their entire timeline without decoding
    // hours of footage. Mark them as sampled in the UI, including fallbacks.
    let multiplier = if detailed { 2 } else { 1 };
    let budget = WINDOW * multiplier as f64;
    let mut partial = duration > budget;
    let count = if partial {
        6 * multiplier
    } else if duration > WINDOW {
        2
    } else {
        1
    };
    let period = duration / count as f64;
    let span = period.min(WINDOW).min(budget / count as f64);
    let mut shots = vec![];
    for i in 0..count {
        if ctx.stopped() {
            return Err(CANCELLED.into());
        }
        let offset = i as f64 * period + (period - span) / 2.;
        let samples = frames(ctx, path, offset, span).unwrap_or_default();
        if samples.is_empty() {
            partial = true;
            if count == 1 && span > 1. {
                let part = span / 3.;
                for j in 0..3 {
                    shots.push(shot(j as f64 * part, (j + 1) as f64 * part))
                }
            } else {
                shots.push(shot(offset, offset + span));
            }
        } else {
            shots.extend(segments(&samples, offset, span, MAX_SHOTS * multiplier / count));
        }
    }
    Ok((shots, partial))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transitions_are_bounded_and_offset_into_file() {
        let bytes: Vec<_> = (0..20)
            .flat_map(|n| vec![if n < 8 { 12 } else { 198 }; PIXELS])
            .collect();
        let scenes = segments(&bytes, 50., 5., 12);
        assert_eq!(scenes.len(), 2);
        assert_eq!(scenes[0].end, 52.);
        assert_eq!(scenes[1].start, 52.);
        assert_eq!(scenes[1].seconds, 53.5);
        assert_eq!(segments(&bytes, 0., 5., 1).len(), 1);
        assert_eq!(segments(&[0; PIXELS], 0., 50., 12).len(), 3);
    }
    #[test]
    fn ffmpeg_changes_to_blue_at_two_seconds() {
        if std::env::var_os("JIANCANG_TEST_FFMPEG").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let ctx = Context::open(&root.join("app"), &root.join("profile"), false, None).unwrap();
        let path = root.join("shots.mp4");
        let mut cmd = tool(&ctx, "ffmpeg").unwrap();
        cmd.args([
            "-f",
            "lavfi",
            "-i",
            "color=red:s=160x90:r=12:d=2",
            "-f",
            "lavfi",
            "-i",
            "color=blue:s=160x90:r=12:d=2",
            "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0",
            "-c:v",
            "mpeg4",
        ])
        .arg(&path);
        run_tool(cmd, 10, MIB, || false).unwrap();
        let (shots, partial) = sample(&ctx, &path, None, false).unwrap();
        assert!(!partial);
        assert_eq!(shots.len(), 2);
        assert!((shots[1].start - 2.).abs() < 0.26);
        assert!((shots[1].seconds - 3.).abs() < 0.26);
        let (unknown, partial) = sample_unknown(&ctx, &path).unwrap();
        assert!(partial);
        assert_eq!(unknown.len(), 2);
        assert!((unknown[1].seconds - 3.).abs() < 0.26);
    }
}
