use super::*;
#[cfg(any(test, windows))]
const ERROR: &str = "无法读取剪贴板，请重新复制图片或文件。";

#[cfg(windows)]
pub fn read() -> Answer {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::ptr::null_mut;
    use windows_sys::Win32::{
        System::{DataExchange::*, Memory::*},
        UI::Shell::DragQueryFileW,
    };
    struct Open;
    impl Drop for Open {
        fn drop(&mut self) {
            unsafe {
                CloseClipboard();
            }
        }
    }
    let mut opened = false;
    for _ in 0..6 {
        if unsafe { OpenClipboard(null_mut()) } != 0 {
            opened = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(12));
    }
    if !opened {
        return Err(ERROR.into());
    }
    let _open = Open;
    // The OS owns each handle. Copy before closing the clipboard or unlocking HGLOBAL.
    let copy = |format: u32, limit: usize| -> Option<Vec<u8>> {
        if format == 0 {
            return None;
        }
        unsafe {
            let data = GetClipboardData(format);
            if data.is_null() {
                return None;
            }
            let size = GlobalSize(data);
            if size == 0 || size > limit {
                return None;
            }
            let p = GlobalLock(data);
            if p.is_null() {
                return None;
            }
            let out = std::slice::from_raw_parts(p.cast::<u8>(), size).to_vec();
            GlobalUnlock(data);
            Some(out)
        }
    };
    let files = unsafe { GetClipboardData(15) };
    if !files.is_null() {
        let count = unsafe { DragQueryFileW(files, u32::MAX, null_mut(), 0) };
        if count > 10000 {
            return Err(ERROR.into());
        }
        let mut paths = vec![];
        for i in 0..count {
            let n = unsafe { DragQueryFileW(files, i, null_mut(), 0) };
            if n == 0 || n > 32767 {
                return Err(ERROR.into());
            }
            let mut wide = vec![0; n as usize + 1];
            if unsafe { DragQueryFileW(files, i, wide.as_mut_ptr(), n + 1) } != n {
                return Err(ERROR.into());
            }
            paths.push(String::from_utf16(&wide[..n as usize]).map_err(|_| ERROR)?)
        }
        if !paths.is_empty() {
            return Ok(json!({"paths":paths}));
        }
    }
    let png = unsafe { RegisterClipboardFormatW(windows_sys::w!("PNG")) };
    if let Some(data) = copy(png, 32 << 20).filter(|d| d.starts_with(b"\x89PNG\r\n\x1a\n")) {
        return Ok(json!({"image":STANDARD.encode(data)}));
    }
    if let Some(dib) = copy(8, 160 << 20) {
        drop(_open);
        return Ok(json!({"image":STANDARD.encode(convert_dib(&dib)?)}));
    }
    if let Some(data) = copy(13, 2 << 20) {
        let wide: Vec<_> = data
            .chunks_exact(2)
            .map(|x| u16::from_le_bytes([x[0], x[1]]))
            .take_while(|x| *x != 0)
            .take(164001)
            .collect();
        return Ok(json!({"text":String::from_utf16_lossy(&wide)}));
    }
    Err(ERROR.into())
}
#[cfg(not(windows))]
pub fn read() -> Answer {
    Err("剪贴板需要 Windows".into())
}

#[cfg(any(test, windows))]
fn convert_dib(buf: &[u8]) -> Result<Vec<u8>, String> {
    if buf.len() < 40 {
        return Err(ERROR.into());
    }
    let u = |i: usize| u32::from_le_bytes(buf[i..i + 4].try_into().unwrap());
    let header = u(0) as usize;
    let width = u(4) as usize;
    let height = u(8) as i32;
    let h = height.unsigned_abs() as usize;
    let bits = u(12) >> 16;
    if !matches!(header, 40 | 52 | 56 | 108 | 124)
        || !matches!(bits, 24 | 32)
        || !matches!(u(16), 0 | 3)
        || u(12) & 0xffff != 1
        || width == 0
        || h == 0
        || width * h > 40_000_000
    {
        return Err(ERROR.into());
    }
    let start = header + if u(16) == 3 && header == 40 { 12 } else { 0 };
    let b = bits as usize / 8;
    let stride = (width * b + 3) & !3;
    if start + h * stride > buf.len() {
        return Err(ERROR.into());
    }
    let mut rgb = Vec::with_capacity(width * h * 3);
    for y in 0..h {
        let i = start + (if height > 0 { h - y - 1 } else { y }) * stride;
        for px in buf[i..i + width * b].chunks_exact(b) {
            rgb.extend([px[2], px[1], px[0]])
        }
    }
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width as u32, h as u32);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut w = enc.write_header().map_err(|_| ERROR)?;
        w.write_image_data(&rgb).map_err(|_| ERROR)?;
    }
    if out.len() > 32 << 20 {
        return Err(ERROR.into());
    }
    Ok(out)
}
#[test]
fn dib_rows_and_bounds() {
    let mut dib = vec![0u8; 48];
    dib[0] = 40;
    dib[4] = 1;
    dib[8] = 2;
    dib[12] = 1;
    dib[14] = 24;
    dib[40] = 255;
    dib[46] = 255;
    let png = convert_dib(&dib).unwrap();
    let mut reader = png::Decoder::new(png.as_slice()).read_info().unwrap();
    let mut out = [0; 6];
    reader.next_frame(&mut out).unwrap();
    assert_eq!(out, [255, 0, 0, 0, 0, 255]);
    assert!(convert_dib(&dib[..47]).is_err());
    dib[7] = 255;
    assert!(convert_dib(&dib).is_err());
}
