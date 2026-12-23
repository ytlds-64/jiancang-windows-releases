// The library service owns one visual review at a time. After its JSON startup
// handshake, stdout carries feature batches and stdin carries group ordinals.
// No filenames, commands or source bytes are accepted on this channel.
#[path = "../../compute/src/similarity.rs"]
mod similarity;

use similarity::{clusters, Row};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};

const HEADER: usize = 12;
const ROW: usize = 20;
const MAX_ROWS: usize = 50_000;

pub(super) struct SimilarityPipe<W> {
    writer: Mutex<Option<W>>,
    active: AtomicU32,
    closed: AtomicBool,
}

fn decode(data: &[u8]) -> Option<Vec<Row>> {
    data.chunks_exact(ROW)
        .map(|row| {
            let aspect = f64::from_le_bytes(row[8..16].try_into().ok()?);
            let flags = row[19];
            if flags > 3 || !aspect.is_finite() || aspect <= 0.0 {
                return None;
            }
            Some(Row {
                signature: std::array::from_fn(|i| {
                    u16::from_le_bytes([row[2 * i], row[2 * i + 1]])
                }),
                aspect,
                flat: flags & 1 != 0,
                color: (flags & 2 != 0).then_some([row[16], row[17], row[18]]),
            })
        })
        .collect()
}

impl<W: Write + Send + 'static> SimilarityPipe<W> {
    pub(super) fn new(writer: W) -> Arc<Self> {
        Arc::new(Self {
            writer: Mutex::new(Some(writer)),
            active: AtomicU32::new(0),
            closed: AtomicBool::new(false),
        })
    }

    pub(super) fn close(&self) {
        self.closed.store(true, Ordering::Release);
        self.active.store(0, Ordering::Relaxed);
        // Never block app shutdown on a stalled child. Backend::drop still
        // bounds the child's exit time, including a blocked pipe write.
        if let Ok(mut sink) = self.writer.try_lock() {
            sink.take();
        }
    }

    pub(super) fn serve(self: Arc<Self>, input: &mut impl Read) {
        let (send, recv) = mpsc::sync_channel::<(u32, Vec<u8>)>(1);
        let mut first = Some(recv);
        let mut header = [0u8; HEADER];
        while input.read_exact(&mut header).is_ok() {
            let id = u32::from_le_bytes(header[4..8].try_into().unwrap());
            let count = u32::from_le_bytes(header[8..12].try_into().unwrap()) as usize;
            if &header[..4] != b"JCS1" || id == 0 || count > MAX_ROWS {
                break;
            }
            if count == 0 {
                let _ = self
                    .active
                    .compare_exchange(id, 0, Ordering::Relaxed, Ordering::Relaxed);
                continue;
            }
            let mut data = vec![0; count * ROW];
            if input.read_exact(&mut data).is_err() || self.closed.load(Ordering::Acquire) {
                break;
            }
            // Start the CPU thread lazily. The reader stays available for
            // cancellation even during very dense all-pairs comparisons.
            if let Some(recv) = first.take() {
                let pipe = Arc::clone(&self);
                if std::thread::Builder::new()
                    .name("similarity".into())
                    .spawn(move || {
                        while let Ok((id, data)) = recv.recv() {
                            let cancelled = || pipe.active.load(Ordering::Relaxed) != id;
                            if cancelled() {
                                continue;
                            }
                            let groups = decode(&data).and_then(|rows| clusters(&rows, cancelled));
                            pipe.reply(id, data.len() / ROW, groups);
                        }
                    })
                    .is_err()
                {
                    self.reply_error(id);
                    break;
                }
            }
            self.active.store(id, Ordering::Relaxed);
            if send.try_send((id, data)).is_err() {
                self.reply(id, 0, None);
            }
        }
        self.active.store(0, Ordering::Relaxed);
    }

    fn reply_error(&self, id: u32) {
        self.active.store(id, Ordering::Relaxed);
        self.reply(id, 0, None);
    }

    fn reply(&self, id: u32, n: usize, groups: Option<Vec<Vec<usize>>>) {
        if self
            .active
            .compare_exchange(id, 0, Ordering::Relaxed, Ordering::Relaxed)
            .is_err()
        {
            return;
        }
        let count = if groups.is_some() { n } else { 0 };
        let mut response = Vec::with_capacity(HEADER + count * 2);
        response.extend_from_slice(b"JCS1");
        response.extend_from_slice(&id.to_le_bytes());
        response.extend_from_slice(&(count as u32).to_le_bytes());
        if let Some(groups) = groups {
            response.resize(HEADER + count * 2, 0);
            for (ordinal, members) in groups.iter().enumerate() {
                for &i in members {
                    let start = HEADER + i * 2;
                    response[start..start + 2].copy_from_slice(&(ordinal as u16).to_le_bytes());
                }
            }
        }
        if let Ok(mut sink) = self.writer.lock() {
            if let Some(writer) = sink.as_mut() {
                if writer
                    .write_all(&response)
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    sink.take();
                }
            }
        }
        // If close() raced the write it couldn't take the lock. Finish the EOF
        // notification now so the service can persist its state before exiting.
        if self.closed.load(Ordering::Acquire) {
            self.close();
        }
    }
}
