use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
const INVALID: &str = "灵感板格式有误，请重新生成。";
const BAD_NOTE: &str = "没有有效的视频备注。";
fn project(v: &Value) -> Res<Value> {
    let name = s(&v["name"]).trim();
    if name.is_empty() || name.encode_utf16().count() > 80 {
        return Err(INVALID.into());
    }
    let mut seen = HashSet::new();
    let mut entries = vec![];
    let key = |v: &Value| {
        let t = s(v);
        (1..=128).contains(&t.len()) && t.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    };
    for e in v["entries"]
        .as_array()
        .filter(|v| v.len() <= 80)
        .ok_or(INVALID)?
    {
        let id = s(&e["id"]);
        if id.len() != 64
            || !id
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
            || !key(&e["registrationId"])
            || (!e["libraryId"].is_null() && !key(&e["libraryId"]))
            || !seen.insert((id, s(&e["registrationId"])))
            || s(&e["title"]).trim().is_empty()
        {
            return Err(INVALID.into());
        }
        for (k, max) in [("title", 160), ("source", 120), ("note", 480)] {
            if !e[k].is_string() || s(&e[k]).encode_utf16().count() > max {
                return Err(INVALID.into());
            }
        }
        entries.push(json!({"id":id,"registrationId":e["registrationId"],"libraryId":e["libraryId"],"title":e["title"],"source":e["source"],"note":e["note"]}));
    }
    Ok(json!({"format":"jiancang-board","version":1,"name":name,"entries":entries}))
}

fn at(t: u64, sep: char) -> String {
    format!(
        "{:02}:{:02}:{:02}{sep}{:03}",
        t / 3600000,
        t / 60000 % 60,
        t / 1000 % 60,
        t % 1000
    )
}
fn markers(v: &Value, duration: f64) -> Res<String> {
    let mut notes = vec![];
    for item in v["notes"]
        .as_array()
        .filter(|v| (1..=3000).contains(&v.len()))
        .ok_or(BAD_NOTE)?
    {
        let t = item["seconds"]
            .as_f64()
            .filter(|t| (0.0..=1209600.0).contains(t))
            .ok_or(BAD_NOTE)?;
        let text = s(&item["text"])
            .trim()
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .replace(|c: char| c.is_control() && c != '\n' && c != '\t', " ");
        if text.trim().is_empty() || text.encode_utf16().count() > 500 {
            return Err(BAD_NOTE.into());
        }
        notes.push(((t * 1000.).round() as u64, text));
    }
    notes.sort_by_key(|v| v.0);
    if v["format"] == "csv" {
        let mut result = "\u{feff}时间码,秒数,备注\r\n".to_owned();
        for (t, text) in notes {
            result += &format!(
                "{},{:.3},\"{}\"\r\n",
                at(t, '.'),
                t as f64 / 1000.,
                export::sheet(&text)
                    .replace('\n', "\r\n")
                    .replace('"', "\"\"")
            );
        }
        return Ok(result);
    }
    let end = if duration > 0. && duration <= 1209600. {
        ((duration * 1000.).round() as u64).max(1)
    } else {
        u64::MAX
    };
    let mut groups: Vec<(u64, String)> = vec![];
    for (t, text) in notes {
        let text = text
            .lines()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join("\r\n")
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let t = t.min(end - 1);
        if let Some(g) = groups.last_mut().filter(|g| g.0 == t) {
            g.1 += "\r\n";
            g.1 += &text;
        } else {
            groups.push((t, text));
        }
    }
    let mut result = String::new();
    for (i, (t, text)) in groups.iter().enumerate() {
        let to = (t + 3000).min(groups.get(i + 1).map_or(end, |g| g.0));
        result += &format!(
            "{}\r\n{} --> {}\r\n{text}\r\n\r\n",
            i + 1,
            at(*t, ','),
            at(to, ',')
        );
    }
    Ok(result)
}
struct Upload {
    key: String,
    format: String,
    updated: Instant,
    size: usize,
    chunks: usize,
    pages: HashMap<u64, Vec<u8>>,
}
static UPLOAD: Mutex<Option<Upload>> = Mutex::new(None);
fn jpeg(data: &[u8], w: u64, h: u64) -> bool {
    if !(1..=2400).contains(&w)
        || !(1..=3400).contains(&h)
        || !data.starts_with(&[255, 216])
        || !data.ends_with(&[255, 217])
    {
        return false;
    }
    let mut p = 2;
    let num = |i: usize| u16::from_be_bytes([data[i], data[i + 1]]);
    while p + 4 < data.len() && data[p] == 255 {
        p += 1;
        while data.get(p) == Some(&255) {
            p += 1
        }
        if p + 3 > data.len() {
            break;
        }
        let code = data[p];
        p += 1;
        let len = num(p) as usize;
        if len < 2 || p + len > data.len() || code == 218 {
            break;
        }
        if (192..=194).contains(&code) {
            return len >= 11
                && data[p + 2] == 8
                && num(p + 3) as u64 == h
                && num(p + 5) as u64 == w
                && data[p + 7] == 3;
        }
        p += len;
    }
    false
}
fn pdf_object(out: &mut Vec<u8>, off: &mut Vec<usize>, body: &str, data: Option<&[u8]>) {
    off.push(out.len());
    out.extend_from_slice(format!("{} 0 obj\n{body}\n", off.len()).as_bytes());
    if let Some(bytes) = data {
        out.extend_from_slice(b"stream\n");
        out.extend_from_slice(bytes);
        out.extend_from_slice(b"\nendstream\n");
    }
    out.extend_from_slice(b"endobj\n");
}
fn render(mut upload: Upload, meta: &Value) -> Res<Vec<u8>> {
    if upload.format == "png" {
        let data = upload.pages.remove(&0).ok_or(INVALID)?;
        if data.len() < 45
            || !data.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
            || !data.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82")
        {
            return Err(INVALID.into());
        }
        let w = u32::from_be_bytes(data[16..20].try_into().unwrap());
        let h = u32::from_be_bytes(data[20..24].try_into().unwrap());
        if !(1..=2400).contains(&w) || !(1..=24000).contains(&h) || w * h > 24000000 {
            return Err(INVALID.into());
        }
        return Ok(data);
    }
    let pages = meta
        .as_array()
        .filter(|v| !v.is_empty() && v.len() == upload.pages.len())
        .ok_or(INVALID)?;
    let kids = (0..pages.len())
        .map(|i| format!("{} 0 R", 3 + 3 * i))
        .collect::<Vec<_>>()
        .join(" ");
    let mut out = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n".to_vec();
    let mut off = vec![];
    pdf_object(
        &mut out,
        &mut off,
        "<< /Type /Catalog /Pages 2 0 R >>",
        None,
    );
    pdf_object(
        &mut out,
        &mut off,
        &format!("<< /Type /Pages /Count {} /Kids [{kids}] >>", pages.len()),
        None,
    );
    for (i, page) in pages.iter().enumerate() {
        let (w, h) = (u(&page["width"]), u(&page["height"]));
        let bytes = upload.pages.remove(&(i as u64)).ok_or(INVALID)?;
        if !jpeg(&bytes, w, h) {
            return Err(INVALID.into());
        }
        let paint = format!("q\n{w} 0 0 {h} 0 0 cm\n/Img Do\nQ");
        pdf_object(&mut out,&mut off,&format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Resources << /XObject << /Img {} 0 R >> >> /Contents {} 0 R >>",4+3*i,5+3*i),None);
        pdf_object(&mut out,&mut off,&format!("<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>",bytes.len()),Some(&bytes));
        pdf_object(
            &mut out,
            &mut off,
            &format!("<< /Length {} >>", paint.len()),
            Some(paint.as_bytes()),
        );
    }
    let xref = out.len();
    let count = off.len() + 1;
    out.extend_from_slice(format!("xref\n0 {count}\n0000000000 65535 f \n").as_bytes());
    for p in off {
        out.extend_from_slice(format!("{p:010} 00000 n \n").as_bytes())
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size {count} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes(),
    );
    Ok(out)
}
pub(super) fn handle(ctx: &Context, op: &str, args: &[Value]) -> Res<Value> {
    let v = a(args, 0);
    let ext = s(&v["format"]);
    let output = a(args, 1);
    match op {
        "asset:save-markers" | "asset:save-markers-name" => {
            let asset = ctx.library()?.asset(s(&v["registrationId"]), s(&v["id"]))?;
            if asset["kind"] != "video" || asset["trashed"] == true || !matches!(ext, "csv" | "srt")
            {
                return Err(BAD_NOTE.into());
            }
            let content = markers(
                v,
                if n(&v["duration"]) > 0. {
                    n(&v["duration"])
                } else {
                    n(&asset["duration"])
                },
            )?;
            if op.ends_with("-name") {
                return Ok(
                    json!({"defaultName":export::filename(&format!("{} - 时间点备注",s(&asset["name"])),ext),"extension":ext,"duration":asset["duration"]}),
                );
            }
            export::save(&export::target(ctx, output, ext)?, content.as_bytes())?;
            Ok(json!({"ok":true,"message":"视频备注已导出。"}))
        }
        "board:import-project" => {
            let p = Path::new(s(v));
            if !p.is_absolute()
                || !p
                    .extension()
                    .is_some_and(|v| v.eq_ignore_ascii_case("jiancangboard"))
            {
                return Err(INVALID.into());
            }
            let item: Value =
                serde_json::from_slice(&bounded(p, 512 * 1024)?).map_err(|_| INVALID)?;
            if item["format"] != "jiancang-board" || item["version"] != 1 {
                return Err(INVALID.into());
            }
            Ok(json!({"ok":true,"project":project(&item)?}))
        }
        "board:export" | "board:export-name" => {
            if !matches!(ext, "png" | "pdf" | "jiancangboard") {
                return Err(INVALID.into());
            }
            if op.ends_with("-name") {
                let name = s(&v["name"]).trim();
                return Ok(
                    json!({"defaultName":export::filename(if name.is_empty(){"灵感板"}else{name},ext),"extension":ext}),
                );
            }
            let dest = export::target(ctx, output, ext)?;
            let bytes = if ext == "jiancangboard" {
                let bytes = serde_json::to_vec(&project(v)?).map_err(|_| INVALID)?;
                if bytes.len() > 512 * 1024 {
                    return Err(INVALID.into());
                }
                bytes
            } else {
                let job = {
                    let mut state = UPLOAD.lock().map_err(|_| INVALID)?;
                    if !state
                        .as_ref()
                        .is_some_and(|j| j.key == v["uploadToken"] && j.format == ext)
                    {
                        return Err(INVALID.into());
                    }
                    state.take().ok_or(INVALID)?
                };
                render(job, &v["pages"])?
            };
            export::save(&dest, &bytes)?;
            Ok(json!({"ok":true,"message":"灵感板已导出。"}))
        }
        _ => {
            let mut state = UPLOAD.lock().map_err(|_| INVALID)?;
            if state
                .as_ref()
                .is_some_and(|job| job.updated.elapsed().as_secs() > 120)
            {
                *state = None
            }
            if op == "board:export-begin" && matches!(s(v), "png" | "pdf") && state.is_none() {
                let key = token();
                *state = Some(Upload {
                    key: key.clone(),
                    format: s(v).into(),
                    chunks: 0,
                    size: 0,
                    pages: HashMap::new(),
                    updated: Instant::now(),
                });
                return Ok(json!({"token":key}));
            }
            if op == "board:export-discard" {
                if state.as_ref().is_some_and(|j| j.key == s(v)) {
                    *state = None
                }
                return Ok(json!({"ok":true}));
            }
            let j = state
                .as_mut()
                .filter(|j| j.key == s(v) && op == "board:export-append")
                .ok_or(INVALID)?;
            let i = output
                .as_u64()
                .filter(|i| *i < if j.format == "png" { 1 } else { 80 })
                .ok_or(INVALID)?;
            let chunk = s(a(args, 2));
            if chunk.is_empty() || chunk.len() > 1398104 {
                return Err(INVALID.into());
            }
            let data = STANDARD.decode(chunk).map_err(|_| INVALID)?;
            if j.chunks >= 512 || j.size + data.len() > MAX_BODY as usize {
                *state = None;
                return Err(INVALID.into());
            }
            j.updated = Instant::now();
            j.chunks += 1;
            j.size += data.len();
            j.pages.entry(i).or_default().extend(data);
            Ok(json!({"ok":true}))
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn markers_group_and_clamp() {
        let v = json!({"notes":[{"seconds":2,"text":"1"},{"seconds":2,"text":"<1>"},{"seconds":4,"text":"2"}]});
        assert_eq!(markers(&v,4.).unwrap(),"1\r\n00:00:02,000 --> 00:00:03,999\r\n1\r\n&lt;1&gt;\r\n\r\n2\r\n00:00:03,999 --> 00:00:04,000\r\n2\r\n\r\n")
    }
    #[test]
    fn project_filters_unsafe_refs() {
        let mut v = json!({"name":"board","entries":[{"id":"a".repeat(64),"registrationId":"abc","title":"demo","source":"","note":"","path":"ignore"}]});
        assert!(project(&v).unwrap()["entries"][0]["path"].is_null());
        v["entries"][0]["registrationId"] = json!("../");
        assert!(project(&v).is_err())
    }
}
