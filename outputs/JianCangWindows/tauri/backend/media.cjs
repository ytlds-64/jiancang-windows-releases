'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { openContainedFile, openVerifiedOriginal, exportVerified, exportReadOnly, parseByteRange,
  withVerifiedThumbnailFile, withReadOnlyThumbnailFile, readStableBytes } = require('../../original-file.cjs');
const { folderIdentity } = require('../../library-watcher.cjs');
const { readLivePhotoPart } = require('../../live-photo.cjs');
const { isTextPreview, readTextPreview } = require('../../text-preview.cjs');
const { PreviewCache, DecodeQueue } = require('./preview-budget.cjs');
const { createThumbnailCache } = require('../../thumbnail-cache.cjs');
const { toolInputProtocol } = require('../../video-trim.cjs');
const { publishSyncPreview, maxSyncPreviewBytes, isSyncPreviewJPEG } = require('../../sync-upload.cjs');

const images = new Map(Object.entries({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon' }));
const movies = new Map(Object.entries({ mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime',
  webm: 'video/webm', ogv: 'video/ogg' }));
const audio = new Map(Object.entries({ mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac',
  wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg',
  wma: 'audio/x-ms-wma', aif: 'audio/aiff', aiff: 'audio/aiff', ape: 'audio/ape' }));
const heifExtensions = new Set(['heic', 'heif']);
const heifBrands = new Set(['heic', 'heix', 'heim', 'heis', 'mif1']);
const posterVideoExtensions = new Set([...movies.keys(), 'mkv', 'avi', 'mts', 'm2ts', 'ts', 'wmv', 'flv', 'mpeg', 'mpg', '3gp']);
const supportedThumbnailInputs = new Set([...images.keys(), ...posterVideoExtensions, ...heifExtensions]);
const roles = new Set(['thumbnail', 'original', 'video', 'live-motion', 'board-image', 'palette-image', 'edit-image', 'pdf-original', 'text-preview']);
const imageRoles = new Set(['thumbnail', 'original', 'board-image', 'palette-image']);
const imageThumbnailLimit = 64 * 1024 ** 2;
const videoThumbnailLimit = 32 * 1024 ** 3;
const legacyVideoStagingLimit = 512 * 1024 ** 2;
const thumbnailBytes = 2 * 1024 ** 2;
const maximumPreviewUploads = 24;
const recentPreviewUploads = 8192;
const maximumPosterQueue = 32;
const posterRequestToken = /^[a-f0-9]{32}$/;
const importThumbnailRequests = 64;
const importThumbnailCacheEntries = 32;
const heifDemuxers = 'mov,mp4,m4a,3gp,3g2,mj2';
const thumbnailDemuxers = `image2,${heifDemuxers},matroska,webm,ogg,avi,mpegts,jpeg_pipe,png_pipe,webp_pipe,bmp_pipe,gif,mjpeg`;
const waveformDemuxers = `aac,${heifDemuxers},mp3,wav,flac,ogg,aiff,asf,ape`;
const waveformByteLimit = 256 * 1024 ** 2;
const waveformDurationLimit = 2 * 60 * 60;
const waveformType = 'image/png';
const waveformSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
const videoThumbnailDemuxers = `${heifDemuxers},matroska,webm,ogg,avi,mpegts,mpeg,mpegvideo,m4v,asf,flv`;
const toolInputLimits = ['-max_alloc', '134217728', '-probesize', '16000000', '-max_streams', '64', '-threads', '1'];

function fileDirectory(library) {
  if (library.publicLibrary.kind === 'eagle') return path.join(library.root, 'images');
  if (library.publicLibrary.kind === 'local') return path.join(library.root, 'originals');
  return null;
}

async function checkFolder(library) {
  const current = await fs.lstat(library.root, { bigint: true });
  if (!current.isDirectory() || current.isSymbolicLink() || folderIdentity(current) !== library.identity) {
    throw new Error('素材库位置已变化，请重新读取。');
  }
}

async function openAsset({ library, asset, file, candidates }, signal) {
  if (!file) throw new Error('原件暂不可用。');
  signal?.throwIfAborted();
  await checkFolder(library);
  const directory = fileDirectory(library);
  if (directory) return { file, handle: await openContainedFile(directory, file, asset.byteCount) };
  return openVerifiedOriginal(library.root, candidates || [file], asset, signal);
}

async function exportAsset({ library, asset, file, candidates }, target, protectedRoots) {
  await checkFolder(library);
  const directory = fileDirectory(library);
  if (directory) return exportReadOnly(directory, file, asset.byteCount, target, protectedRoots);
  return exportVerified(library.root, candidates || file, asset, target, protectedRoots);
}

async function findFfmpeg() {
  const platformFile = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const vendor = path.resolve(__dirname, '../../vendor/media');
  for (const candidate of [process.env.JIANCANG_FFMPEG_PATH, path.join(vendor, 'bin', platformFile), path.join(vendor, platformFile)]) {
    if (!candidate || !path.isAbsolute(candidate)) continue;
    const entry = await fs.lstat(candidate).catch(() => null);
    if (entry?.isFile() && !entry.isSymbolicLink()) return candidate;
  }
  return null;
}

function canGenerateThumbnail(asset, ffmpeg) {
  if (asset.kind === 'audio') {
    return Boolean(ffmpeg && asset.available && audio.has(asset.extension) &&
      asset.byteCount > 0 && asset.byteCount <= waveformByteLimit &&
      !(asset.duration > waveformDurationLimit));
  }
  // Serve ICO directly so the browser can select an embedded size and preserve transparency.
  return Boolean(ffmpeg && asset.available && asset.extension !== 'ico' &&
    ['image', 'video'].includes(asset.kind) && supportedThumbnailInputs.has(asset.extension) &&
    asset.byteCount > 0 && asset.byteCount <= (asset.kind === 'video' ? videoThumbnailLimit : imageThumbnailLimit));
}

function canShareThumbnail(asset) {
  return !asset.trashed && (asset.kind === 'image' || asset.kind === 'video') &&
    supportedThumbnailInputs.has(asset.extension) && asset.extension !== 'ico';
}

async function audioWaveform(ffmpeg, file, signal) {
  // Limit decoded audio before the waveform filter accumulates samples.
  const bytes = await boundedToolOutput(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-protocol_whitelist', 'file', '-format_whitelist', waveformDemuxers, ...toolInputLimits,
    '-t', String(waveformDurationLimit), '-i', file, '-filter_complex_threads', '1',
    '-filter_complex', '[0:a:0]aformat=channel_layouts=mono,aresample=2000,apad=whole_len=640,showwavespic=s=640x320:colors=0x7d8086:scale=sqrt,format=rgba[wave]',
    '-map', '[wave]', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-threads', '1', 'pipe:1'], signal, thumbnailBytes);
  if (!bytes.subarray(0, waveformSignature.length).equals(waveformSignature)) {
    throw new Error('无法生成音频波形。');
  }
  return bytes;
}

function boundedToolOutput(tool, args, signal, limit, stdin = 'ignore', onStderr) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, {
      stdio: [stdin, 'pipe', onStderr ? 'pipe' : 'ignore'], signal, killSignal: 'SIGKILL', windowsHide: true,
    });
    let count = 0;
    let failure;
    const chunks = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    child.stdout.on('data', chunk => {
      count += chunk.length;
      if (count > limit) child.kill('SIGKILL');
      else chunks.push(chunk);
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', onStderr);
    child.once('error', error => { failure = error; });
    child.once('close', code => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (code !== 0 || count < 3 || count > limit) return reject(new Error('无法生成此素材的预览。'));
      resolve(Buffer.concat(chunks, count));
    });
  });
}

async function inspectSingleHeif(ffmpeg, file, signal) {
  const ffprobe = path.join(path.dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  const executable = await fs.lstat(ffprobe);
  if (!executable.isFile() || executable.isSymbolicLink()) throw new Error('无法检查 HEIC 图片。');
  const output = await boundedToolOutput(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', heifDemuxers,
    ...toolInputLimits, '-show_streams', '-show_format', '-show_entries',
    'format=nb_streams,nb_stream_groups:format_tags=major_brand:stream=codec_name,width,height,nb_frames,color_transfer:stream_disposition=dependent',
    '-of', 'json', file], signal, 32 * 1024);
  const { streams, format } = JSON.parse(output.toString('utf8'));
  const image = streams?.[0];
  // The MOV demuxer exposes a HEIF tile grid as separate HEVC streams. Its
  // first stream is only a tile, so decoding it would show the wrong image.
  if (format?.nb_streams !== 1 || format.nb_stream_groups !== 0 || !heifBrands.has(format.tags?.major_brand) ||
      streams?.length !== 1 || image?.codec_name !== 'hevc' || image.disposition?.dependent !== 0 || image.nb_frames !== '1' ||
      !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width <= 0 || image.height <= 0 ||
      image.width * image.height > 32 * 1024 ** 2 || ['smpte2084', 'arib-std-b67'].includes(image.color_transfer)) {
    throw new Error('此 HEIC 图片暂不支持预览。');
  }
  return image.side_data_list?.some(data => data.side_data_type === 'ICC Profile');
}

async function thumbnailFrame(ffmpeg, file, signal, edge, heif, stdin = 'ignore') {
  const hasProfile = heif && await inspectSingleHeif(ffmpeg, file, signal);
  const scale = heif ? `scale='min(iw,${edge})':'min(ih,${edge})':force_original_aspect_ratio=decrease`
    : 'scale=640:640:force_original_aspect_ratio=decrease';
  const bytes = await boundedToolOutput(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-protocol_whitelist', stdin === 'ignore' ? 'file' : 'fd',
    '-format_whitelist', thumbnailDemuxers, ...toolInputLimits, '-i', file, '-map', '0:v:0', '-an', '-vf', scale,
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-threads', '1', 'pipe:1'], signal, thumbnailBytes, stdin);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || (hasProfile && !bytes.includes('ICC_PROFILE\x00'))) {
    throw new Error('预览格式无效。');
  }
  return bytes;
}

async function sampleVideoFrame(ffmpeg, input, signal, seconds, detectBlack, stdin = 'ignore', edge = 640, png = false) {
  const seek = seconds > 0 ? ['-ss', seconds.toFixed(6)] : [];
  const scale = `scale=${edge}:${edge}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  // The bundled LGPL build includes blackdetect, but excludes blackframe.
  const filter = detectBlack
    ? `${scale},format=yuv420p,blackdetect=pic_th=0.98:pix_th=0.075,metadata=mode=print:key=lavfi.black_start`
    : scale;
  let black = false;
  let inputDuration;
  let remainder = '';
  const readFrameInfo = detectBlack ? chunk => {
    const lines = (remainder + chunk).split(/\r?\n/);
    remainder = lines.pop().slice(-512);
    black ||= lines.some(line => /^\[Parsed_metadata_\d+ @ [^\]]+\]\s+frame:0\s+pts:/.test(line));
    if (inputDuration === undefined) {
      for (const line of lines) {
        const duration = /^  Duration: (\d{2,6}):([0-5]\d):([0-5]\d\.\d{2}),/.exec(line);
        if (!duration) continue;
        inputDuration = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
        break;
      }
    }
  } : undefined;
  // FFmpeg can filter one frame ahead of the encoder. Only frame zero decides
  // whether to seek, and the first JPEG remains available as a fallback.
  const bytes = await boundedToolOutput(ffmpeg, ['-hide_banner', '-loglevel', detectBlack ? 'info' : 'error', '-nostats', '-nostdin',
    '-protocol_whitelist', stdin === 'ignore' ? 'file' : 'fd', '-format_whitelist', videoThumbnailDemuxers,
    ...toolInputLimits, '-filter_threads', '1', ...seek, '-t', '2', '-i', input, '-map', '0:V:0', '-an', '-vf', png ? filter + ',format=rgb24' : filter,
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', png ? 'png' : 'mjpeg', '-threads', '1', 'pipe:1'], signal, thumbnailBytes, stdin, readFrameInfo);
  if (png ? bytes[0] !== 137 : (bytes[0] !== 0xff || bytes[1] !== 0xd8)) throw new Error('视频封面格式无效。');
  return { bytes, black, inputDuration };
}

async function probePosterDuration(ffmpeg, input, stdin, signal) {
  const ffprobe = path.join(path.dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  const executable = await fs.lstat(ffprobe);
  if (!executable.isFile() || executable.isSymbolicLink()) return null;
  const protocol = stdin === 'ignore' ? 'file' : await toolInputProtocol(ffprobe);
  const target = protocol === 'pipe' ? 'pipe:0' : input;
  const output = await boundedToolOutput(ffprobe, ['-v', 'error', '-nofind_stream_info',
    '-protocol_whitelist', protocol, '-format_whitelist', videoThumbnailDemuxers, ...toolInputLimits,
    '-select_streams', 'V:0', '-show_entries', 'format=duration:stream=duration', '-of', 'json', target], signal, 16 * 1024, stdin);
  const { streams, format } = JSON.parse(output.toString('utf8'));
  return [streams?.[0]?.duration, format?.duration].map(Number).find(value => Number.isFinite(value) && value > 0);
}

async function choosePosterFrame(ffmpeg, duration, signal, withInput) {
  const sample = (seconds, detectBlack) => withInput((file, fd) => sampleVideoFrame(ffmpeg, file, signal, seconds, detectBlack, fd));
  let first;
  try { first = await sample(0, true); }
  catch {
    signal.throwIfAborted();
    return { bytes: (await sample(0, false)).bytes, cacheable: false };
  }
  if (!first.black) return { bytes: first.bytes, cacheable: true };

  // Prefer the probe's stream duration. FFmpeg has already opened the same
  // input and reported its container duration to centisecond precision.
  const probeSignal = AbortSignal.any([signal, AbortSignal.timeout(2500)]);
  const preciseDuration = await withInput((file, fd) => probePosterDuration(ffmpeg, file, fd, probeSignal)).catch(() => null);
  signal.throwIfAborted();
  const length = preciseDuration || first.inputDuration || duration;
  try {
    if (Number.isFinite(length) && length > 0) {
      return { bytes: (await sample(length / 2, false)).bytes, cacheable: true };
    }
  } catch {
    signal.throwIfAborted();
  }
  return { bytes: first.bytes, cacheable: false };
}

async function videoPoster(ffmpeg, original, shutdown, seekTime, indexFrame = false) {
  const { library, asset, file, candidates } = original;
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(18_000)]);
  const decodeFrame = seekTime === undefined
    ? withInput => choosePosterFrame(ffmpeg, asset.duration, signal, withInput)
    : async withInput => ({
      bytes: (await withInput((input, fd) => sampleVideoFrame(ffmpeg, input, signal, seekTime, false, fd, indexFrame ? 640 : 240, indexFrame))).bytes,
      cacheable: true,
    });
  if (await toolInputProtocol(ffmpeg) === 'fd') {
    return decodeFrame(async read => {
      // Like video metadata and playback, resolve only a contained, validated
      // original. The inherited handle also avoids staging large videos.
      const { handle } = await openAsset(original, signal);
      try {
        const before = await handle.stat({ bigint: true });
        const result = await read('fd:', handle.fd);
        const after = await handle.stat({ bigint: true });
        if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
          throw new Error('原件已变化，请重新读取。');
        }
        return result;
      } finally { await handle.close(); }
    });
  }
  // Keep old FFmpeg versions working within their original staging limit.
  if (asset.byteCount > legacyVideoStagingLimit) return null;
  const decode = input => decodeFrame(read => read(input, 'ignore'));
  const folder = fileDirectory(library);
  return folder ? withReadOnlyThumbnailFile(folder, file, asset.byteCount, signal, decode)
    : withVerifiedThumbnailFile(library.root, candidates || [file], asset, signal, decode);
}

function pendingFileStamp(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

async function pendingFileThumbnail(source, ffmpeg, signal, cache) {
  const extension = path.extname(source.name).slice(1).toLowerCase();
  const video = posterVideoExtensions.has(extension);
  const heif = heifExtensions.has(extension);
  if (!ffmpeg || (!video && !heif && (!images.has(extension) || extension === 'ico'))) return null;
  const handle = await source.open();
  try {
    signal.throwIfAborted();
    const stat = await handle.stat({ bigint: true });
    if (stat.size <= 0n || stat.size > BigInt(video ? videoThumbnailLimit : imageThumbnailLimit)) return null;
    const stamp = pendingFileStamp(stat);
    const unchanged = async () => pendingFileStamp(await handle.stat({ bigint: true })) === stamp &&
      pendingFileStamp(await fs.lstat(source.path, { bigint: true })) === stamp;
    const cached = cache.get(source.assetId);
    if (cached?.stamp === stamp && cached.extension === extension) return await unchanged() ? cached.bytes : null;
    const useHandle = !heif && await toolInputProtocol(ffmpeg) === 'fd';
    if (video && !useHandle) return null;
    let bytes;
    let cacheable = true;
    if (video) {
      const poster = await choosePosterFrame(ffmpeg, null, signal, async read => {
        // FFmpeg advances the inherited handle's offset. Each seek starts with
        // its own fresh, independently validated descriptor.
        const sample = await source.open();
        try {
          if (pendingFileStamp(await sample.stat({ bigint: true })) !== stamp) throw new Error('源文件已变化。');
          const result = await read('fd:', sample.fd);
          if (pendingFileStamp(await sample.stat({ bigint: true })) !== stamp) throw new Error('源文件已变化。');
          return result;
        } finally { await sample.close(); }
      });
      bytes = poster.bytes;
      cacheable = poster.cacheable;
    } else if (useHandle) {
      bytes = await thumbnailFrame(ffmpeg, 'fd:', signal, 640, false, handle.fd);
    } else {
      bytes = await withReadOnlyThumbnailFile(source.root, source.path, Number(stat.size), signal,
        input => thumbnailFrame(ffmpeg, input, signal, 640, heif));
    }
    signal.throwIfAborted();
    if (!(await unchanged())) return null;
    if (!cacheable) return bytes;
    if (cache.size >= importThumbnailCacheEntries) cache.delete(cache.keys().next().value);
    const kind = video ? 'video' : 'image';
    cache.set(source.assetId, { bytes, stamp, kind, extension, duration: null,
      rendition: thumbnailRendition({ kind, extension }, 640, false) });
    return bytes;
  } finally { await handle.close(); }
}

async function decodeHeifStill(bytes, signal, decode) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jiancang-thumbnail-'));
  try {
    const file = path.join(directory, 'still.heic');
    await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600, signal });
    return await decode(file);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

function writeMediaHead(request, response, type, size, extra = {}) {
  const range = parseByteRange(request.headers.range, size);
  if (range === false) {
    response.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' });
    response.end();
    return false;
  }
  const headers = { 'Content-Type': type, 'Content-Length': range ? range.end - range.start + 1 : size,
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra };
  if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === 'HEAD' || size === 0) {
    response.end();
    return false;
  }
  return range || { start: 0, end: size - 1 };
}

function sendBytes(request, response, bytes, type, extra) {
  const range = writeMediaHead(request, response, type, bytes.length, extra);
  if (range) response.end(bytes.subarray(range.start, range.end + 1));
}

async function sendFile(request, response, handle, size, type, signal, offset = 0, extra) {
  const range = writeMediaHead(request, response, type, size, extra);
  if (!range) return;
  const stream = handle.createReadStream({ start: offset + range.start, end: offset + range.end, autoClose: false });
  await pipeline(stream, response, { signal });
}

function thumbnailRendition(asset, edge, still) {
  if (asset.kind === 'audio') return 'tauri-audio-waveform-640-v1';
  if (still || heifExtensions.has(asset.extension)) return `tauri-heif-jpeg-${edge}-v1`;
  return asset.kind === 'video' ? 'tauri-video-jpeg-640-v4' : 'tauri-jpeg-640-v1';
}

function thumbnailCacheKey(library, asset, rendition) {
  return JSON.stringify([rendition, library.registrationId, library.root, library.identity,
    library.publicLibrary.libraryId, asset.id, asset.mediaRevision ?? asset.id, asset.extension, asset.byteCount]);
}

function posterQueueBusy() {
  const error = new Error('视频封面正在排队。');
  error.code = 'POSTER_QUEUE_BUSY';
  error.statusCode = 429;
  return error;
}

function mediaHandler(service) {
  const cache = new PreviewCache(48 * 1024 * 1024, 64);
  const jobs = new Map();
  const disk = createThumbnailCache(path.join(service.profile, 'thumbnail-cache-v1'), { maxEntryBytes: thumbnailBytes + 1 });
  const posterJobs = new Map();
  const posterInvalidations = new Map();
  const posterRebuilds = new Map();
  const posterQueue = [];
  let activePoster = null;
  const posterRequests = new Map();
  const cancelledPosterRequests = new Set();
  const previewUploads = new Map();
  const previewUploadHistory = new Map();
  let publishingPreviews = false;
  const decodeQueue = new DecodeQueue();
  let pendingStillBytes = 0;
  let generation = 0;
  let clearing = null;
  let importCache = new Map();
  const committedImports = new Map();
  const importLanes = [Promise.resolve(), Promise.resolve()];
  let importLane = 0;
  let importRequests = 0;

  async function publishQueuedPreviews() {
    if (publishingPreviews) return;
    publishingPreviews = true;
    try {
      while (previewUploads.size && !service.shutdown.signal.aborted) {
        const [key, { library, asset, bytes }] = previewUploads.entries().next().value;
        let nextAttempt = Date.now() + 30_000;
        try {
          const entry = service.writable(library.registrationId);
          if (entry.kind === 'jiancang' && entry.root === library.root && entry.libraryId === library.publicLibrary.libraryId) {
            await publishSyncPreview({ root: entry.root, libraryId: entry.libraryId, sha256: asset.id, bytes });
            nextAttempt = Number.POSITIVE_INFINITY;
          }
        } catch { /* A cloud preview can be published on a later visit. */ }
        finally {
          previewUploads.delete(key);
          if (previewUploadHistory.size >= recentPreviewUploads) {
            previewUploadHistory.delete(previewUploadHistory.keys().next().value);
          }
          previewUploadHistory.set(key, nextAttempt);
        }
      }
    } finally {
      if (service.shutdown.signal.aborted) previewUploads.clear();
      publishingPreviews = false;
    }
  }

  function queueCloudPreview({ library, asset }, bytes) {
    if (library.publicLibrary?.format !== 6 || asset.trashed || service.shutdown.signal.aborted ||
        !Buffer.isBuffer(bytes) || bytes.length > maxSyncPreviewBytes ||
        bytes[0] !== 0xff || bytes[1] !== 0xd8 || previewUploads.size >= maximumPreviewUploads) return;
    const key = JSON.stringify([library.registrationId, library.identity, library.root, library.publicLibrary.libraryId, asset.id]);
    if (previewUploads.has(key) || (previewUploadHistory.get(key) ?? 0) > Date.now()) return;
    previewUploads.set(key, { library, asset, bytes });
    void publishQueuedPreviews();
  }

  function sendThumbnailJPEG(request, response, original, bytes, shouldPublish = true) {
    sendBytes(request, response, bytes, 'image/jpeg');
    if (shouldPublish && request.method === 'GET') queueCloudPreview(original, bytes);
  }

  async function readSharedThumbnail(library, asset, signal) {
    if (library.publicLibrary.format !== 6 || !/^[a-f\d]{64}$/.test(asset.id) || asset.syncPreview !== 'present') return null;
    await checkFolder(library);
    const directory = path.join(library.root, 'blobs', '.studio', 'v1', 'previews');
    const handle = await openContainedFile(directory, path.join(directory, asset.id + '.jpg')).catch(() => null);
    if (!handle) return null;
    try {
      const { size } = await handle.stat();
      const bytes = await readStableBytes(handle, size, maxSyncPreviewBytes, signal);
      return bytes && isSyncPreviewJPEG(bytes) ? bytes : null;
    } finally { await handle.close(); }
  }

  async function backfillCloudPreview(original, stillActive, signal, localOriginal) {
    const { library, asset, file } = original;
    const current = () => {
      const entry = service.writable(library.registrationId);
      return stillActive() && entry.kind === 'jiancang' && entry.root === library.root && entry.libraryId === library.publicLibrary.libraryId;
    };
    if (!current()) return;
    await checkFolder(library);
    const directory = path.join(library.root, 'blobs', '.studio', 'v1', 'previews');
    for (const name of [asset.id + '.jpg', '.' + asset.id + '.jpg.icloud']) {
      if (await fs.lstat(path.join(directory, name)).then(info => info.isFile() && !info.isSymbolicLink()).catch(() => false)) return 'present';
    }
    const key = thumbnailCacheKey(library, asset, thumbnailRendition(asset, 640));
    let bytes = cache.get(key) || (await disk.get(key))?.bytes;
    if (!bytes) {
      if (!asset.available || !await localOriginal(file, asset.byteCount, signal).catch(() => false)) return 'unavailable';
      bytes = await generateThumbnail({ ...original, candidates: [file] }, 640, undefined, { signal, priority: 0 });
      if (asset.kind === 'video' && cache.get(key) !== bytes) return 'failed';
    }
    signal.throwIfAborted();
    if (!bytes || !isSyncPreviewJPEG(bytes)) return 'failed';
    if (!current()) return;
    const written = await publishSyncPreview({ root: library.root, libraryId: library.publicLibrary.libraryId, sha256: asset.id, bytes });
    return written ? 'written' : 'present';
  }

  function cancelPosterRequests(ids) {
    if (!Array.isArray(ids) || ids.length > 128) throw new Error('视频封面请求数量不正确。');
    for (const id of ids) {
      if (typeof id !== 'string' || !posterRequestToken.test(id)) continue;
      cancelledPosterRequests.add(id);
      if (cancelledPosterRequests.size > 512) cancelledPosterRequests.delete(cancelledPosterRequests.values().next().value);
      for (const controller of posterRequests.get(id) ?? []) controller.abort();
    }
  }

  async function withPosterRequest(request, signal, defaultPriority, work) {
    const id = request.headers['x-jiancang-poster-request'];
    const hint = request.headers['x-jiancang-poster-priority'];
    const priority = hint === 'viewport' ? 1 : hint === 'prefetch' ? 0 : defaultPriority;
    if (typeof id !== 'string' || !posterRequestToken.test(id)) return work({ signal, priority });
    if (cancelledPosterRequests.has(id)) throw new DOMException('取消视频封面请求。', 'AbortError');
    const controller = new AbortController();
    const requests = posterRequests.get(id) ?? new Set();
    requests.add(controller);
    posterRequests.set(id, requests);
    try { return await work({ signal: AbortSignal.any([signal, controller.signal]), priority }); }
    finally {
      requests.delete(controller);
      if (!requests.size) posterRequests.delete(id);
    }
  }

  function rememberImportedThumbnail(proof) {
    const preview = importCache.get(proof.provisionalId);
    if (!preview || preview.stamp !== proof.sourceStamp) return;
    const key = `${proof.registrationId}:${proof.id}`;
    if (committedImports.size >= importThumbnailCacheEntries) committedImports.delete(committedImports.keys().next().value);
    committedImports.set(key, { proof, preview });
  }

  async function reuseImportedThumbnail(original, rendition, signal) {
    const { library, asset } = original;
    const key = `${library.registrationId}:${asset.id}`;
    const candidate = committedImports.get(key);
    if (!candidate) return null;
    const { proof, preview } = candidate;
    if (library.root !== proof.root || library.publicLibrary.libraryId !== proof.libraryId || asset.trashed ||
        !asset.available || asset.kind !== preview.kind || asset.extension !== preview.extension ||
        (asset.duration ?? null) !== preview.duration || rendition !== preview.rendition) return null;
    try {
      if (library.publicLibrary.kind === 'local') {
        if (!proof.destinationStamp || proof.mediaRevision !== asset.mediaRevision) return null;
        const { handle } = await openAsset(original, signal);
        try { if (pendingFileStamp(await handle.stat({ bigint: true })) !== proof.destinationStamp) return null; }
        finally { await handle.close(); }
      } else if (library.publicLibrary.kind === 'jiancang' && library.publicLibrary.format === 6) {
        if (proof.verifiedHash !== asset.id) return null;
        const { handle } = await openAsset(original, signal);
        await handle.close();
      } else return null;
      return committedImports.get(key) === candidate ? preview.bytes : null;
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  function rememberThumbnail(key, bytes) {
    cache.set(key, bytes);
  }

  function settlePosterJob(job, bytes, error) {
    if (job.settled) return;
    job.settled = true;
    if (posterJobs.get(job.key) === job) posterJobs.delete(job.key);
    const queued = posterQueue.indexOf(job);
    if (queued >= 0) posterQueue.splice(queued, 1);
    job.resolve({ bytes, error });
  }

  function stopPosterJob(job) {
    job.controller.abort();
    settlePosterJob(job, null);
  }

  function posterPriority(job) {
    let priority = 0;
    for (const consumer of job.consumers) priority = Math.max(priority, consumer.priority);
    return priority;
  }

  async function decodeVideoPoster(job) {
    const { original, rendition, key, signal, started, seekTime } = job;
    signal.throwIfAborted();
    await checkFolder(original.library);
    const imported = seekTime === undefined && await reuseImportedThumbnail(original, rendition, signal);
    const poster = imported ? { bytes: imported, cacheable: true } : await videoPoster(service.ffmpeg, original, signal, seekTime);
    signal.throwIfAborted();
    if (poster?.cacheable && started === generation) {
      rememberThumbnail(key, poster.bytes);
      await disk.set(key, { bytes: poster.bytes, type: 'image/jpeg' });
    }
    return poster?.bytes ?? null;
  }

  function runNextPoster() {
    if (activePoster || !posterQueue.length) return;
    let next = 0;
    for (let index = 1; index < posterQueue.length; index++) {
      if (posterPriority(posterQueue[index]) > posterPriority(posterQueue[next])) next = index;
    }
    const [job] = posterQueue.splice(next, 1);
    activePoster = job;
    void decodeVideoPoster(job).then(bytes => settlePosterJob(job, bytes), () => settlePosterJob(job, null)).finally(() => {
      activePoster = null;
      runNextPoster();
    });
  }

  async function preparePosterJob(job) {
    try {
      const stored = await disk.get(job.key);
      job.signal.throwIfAborted();
      if (stored) {
        await checkFolder(job.original.library);
        job.signal.throwIfAborted();
        if (job.started === generation) rememberThumbnail(job.key, stored.bytes);
        settlePosterJob(job, stored.bytes);
        return;
      }
      if (posterQueue.length + Number(Boolean(activePoster)) >= maximumPosterQueue) {
        const priority = posterPriority(job);
        let displaced;
        for (const queued of posterQueue) {
          if (posterPriority(queued) < priority && (!displaced || posterPriority(queued) <= posterPriority(displaced))) {
            displaced = queued;
          }
        }
        if (!displaced) {
          settlePosterJob(job, null, posterQueueBusy());
          return;
        }
        settlePosterJob(displaced, null, posterQueueBusy());
      }
      posterQueue.push(job);
      runNextPoster();
    } catch {
      settlePosterJob(job, null);
    }
  }

  async function requestVideoPoster(original, rendition, key, request, seekTime) {
    const signal = request?.signal;
    signal?.throwIfAborted();
    const consumer = { priority: request?.priority ?? 2 };
    let job = posterJobs.get(key);
    if (!job) {
      const controller = new AbortController();
      const { promise, resolve } = Promise.withResolvers();
      job = { original, rendition, key, seekTime, controller, promise, resolve, consumers: new Set(), settled: false,
        signal: AbortSignal.any([controller.signal, service.shutdown.signal]), started: generation };
      posterJobs.set(key, job);
      void preparePosterJob(job);
    }
    job.consumers.add(consumer);
    let abort;
    try {
      const result = await (signal ? Promise.race([job.promise, new Promise(resolve => {
        abort = () => resolve({ bytes: null });
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      })]) : job.promise);
      signal?.throwIfAborted();
      if (result.error) throw result.error;
      return result.bytes;
    } finally {
      if (abort) signal.removeEventListener('abort', abort);
      job.consumers.delete(consumer);
      if (!job.settled && !job.consumers.size) stopPosterJob(job);
    }
  }

  async function generateThumbnail(original, edge = 640, still, posterRequest) {
    const { library, asset, file, candidates } = original;
    if (!file || !service.ffmpeg || (!still && !canGenerateThumbnail(asset, service.ffmpeg))) return null;
    await clearing?.catch(() => {});
    const heif = Boolean(still) || heifExtensions.has(asset.extension);
    const waveform = asset.kind === 'audio';
    const rendition = thumbnailRendition(asset, edge, still);
    const key = thumbnailCacheKey(library, asset, rendition);
    if (asset.kind === 'video') {
      await posterInvalidations.get(key);
      posterRequest?.signal?.throwIfAborted();
    }
    if (cache.has(key)) return cache.get(key);
    if (asset.kind === 'video') return requestVideoPoster(original, rendition, key, posterRequest);
    const priority = posterRequest?.priority ?? (edge > 640 ? 3 : 2);
    const existing = jobs.get(key);
    if (existing) {
      existing.priority = Math.max(existing.priority, priority);
      decodeQueue.promote(key, priority);
      return existing.promise;
    }
    const task = { priority };
    const stillSize = still?.length ?? 0;
    if (pendingStillBytes + stillSize > imageThumbnailLimit) return null;
    pendingStillBytes += stillSize;
    const started = generation;
    const job = (async () => {
      const signal = service.shutdown.signal;
      signal.throwIfAborted();
      const stored = await disk.get(key);
      if (stored) {
        signal.throwIfAborted();
        await checkFolder(library);
        if (started === generation) rememberThumbnail(key, stored.bytes);
        return stored.bytes;
      }
      return decodeQueue.submit(key, task.priority, async () => {
        signal.throwIfAborted();
        await checkFolder(library);
        const decode = waveform ? input => audioWaveform(service.ffmpeg, input, signal)
          : input => thumbnailFrame(service.ffmpeg, input, signal, edge, heif);
        const folder = fileDirectory(library);
        const imported = await reuseImportedThumbnail(original, rendition, signal);
        const bytes = imported ?? await (still ? decodeHeifStill(still, signal, decode)
          : folder ? withReadOnlyThumbnailFile(folder, file, asset.byteCount, signal, decode)
          : withVerifiedThumbnailFile(library.root, candidates || [file], asset, signal, decode));
        if (bytes && started === generation) {
          rememberThumbnail(key, bytes);
          await disk.set(key, { bytes, type: waveform ? waveformType : 'image/jpeg' });
        }
        return bytes;
      });
    })().catch(() => null).finally(() => {
      pendingStillBytes -= stillSize;
      jobs.delete(key);
    });
    task.promise = job;
    jobs.set(key, task);
    return job;
  }

  function regenerateVideoPoster(registrationId, id) {
    if (typeof registrationId !== 'string' || typeof id !== 'string') throw new Error('请选择可用的视频素材。');
    const original = service.asset(id, registrationId);
    const { library, asset, file } = original;
    if (asset.kind !== 'video' || !file || !canGenerateThumbnail(asset, service.ffmpeg)) {
      throw new Error('视频原件暂不可用，无法重建封面。');
    }
    const key = thumbnailCacheKey(library, asset, thumbnailRendition(asset, 640));
    const existing = posterRebuilds.get(key);
    if (existing) return existing;
    const job = posterJobs.get(key);
    if (job) stopPosterJob(job);
    cache.delete(key);
    committedImports.delete(`${library.registrationId}:${asset.id}`);
    // Disk writes issued by the previous job are serialized before this removal.
    const invalidation = disk.remove(key).finally(() => posterInvalidations.delete(key));
    posterInvalidations.set(key, invalidation);
    const rebuild = invalidation.then(async () => {
      const bytes = await generateThumbnail(original);
      if (!bytes || !cache.has(key)) throw new Error('暂时无法重建完整的视频封面。');
      return { ok: true };
    }).finally(() => posterRebuilds.delete(key));
    posterRebuilds.set(key, rebuild);
    return rebuild;
  }

  async function serveRole(request, response, role, registrationId, id, signal, posterRequest) {
    if (!roles.has(role)) throw new Error('该预览类型尚不支持。');
    const original = service.asset(id, registrationId);
    const { asset, library, sourceThumbnail } = original;
    if (role === 'text-preview') {
      if (!isTextPreview(asset)) throw new Error('此文件类型不支持文字预览。');
      const preview = await readTextPreview(original, async input => (await openAsset(input, signal)).handle, signal);
      sendBytes(request, response, Buffer.from(JSON.stringify(preview)), 'application/json; charset=utf-8');
      return;
    }
    if (role === 'thumbnail') {
      const seekAt = request.headers['x-jiancang-video-seek-ms'];
      if (seekAt !== undefined) {
        if (request.method !== 'GET' || !/^\d{1,9}$/.test(seekAt) || asset.kind !== 'video' ||
            !original.file || !canGenerateThumbnail(asset, service.ffmpeg)) throw new Error('视频时间轴预览暂不可用。');
        const maximumTime = asset.duration > 0 ? Math.max(0, asset.duration - 0.05) : 86_400;
        const milliseconds = Number(seekAt);
        if (milliseconds > Math.max(1, asset.duration || maximumTime) * 1000 + 1000) {
          throw new Error('视频预览时间超出范围。');
        }
        const seconds = Math.min(maximumTime, milliseconds / 1000);
        const rendition = `seek-v1-${milliseconds}`;
        const key = thumbnailCacheKey(library, asset, rendition);
        const bytes = cache.get(key) || await requestVideoPoster(original, rendition, key, { ...posterRequest, priority: 3 }, seconds);
        signal.throwIfAborted();
        if (!bytes) throw new Error('此位置的视频帧暂不可读取。');
        sendBytes(request, response, bytes, 'image/jpeg');
        return;
      }
      if (asset.kind === 'audio') {
        const waveform = await generateThumbnail(original);
        signal.throwIfAborted();
        if (waveform) { sendBytes(request, response, waveform, waveformType); return; }
      }
      const sourceType = sourceThumbnail && images.get(sourceThumbnail.extension);
      if (sourceType) {
        if (asset.kind === 'video') {
          const key = thumbnailCacheKey(library, asset, thumbnailRendition(asset, 640));
          await posterInvalidations.get(key);
          const generated = cache.get(key) || (await disk.get(key))?.bytes;
          signal.throwIfAborted();
          if (generated) {
            await checkFolder(library);
            sendThumbnailJPEG(request, response, original, generated);
            return;
          }
        }
        await checkFolder(library);
        const thumbnail = await openContainedFile(path.join(library.root, 'images'), sourceThumbnail.file, sourceThumbnail.byteCount).catch(() => null);
        if (thumbnail) {
          try { await sendFile(request, response, thumbnail, sourceThumbnail.byteCount, sourceType, signal); }
          finally { await thumbnail.close(); }
          return;
        }
      }
      if (asset.syncPreview === 'present') {
        const key = thumbnailCacheKey(library, asset, thumbnailRendition(asset, 640));
        await posterInvalidations.get(key);
        const cached = cache.get(key) || (asset.kind === 'video' ? (await disk.get(key))?.bytes : null);
        const shared = cached ?? await readSharedThumbnail(library, asset, signal).catch(() => null);
        signal.throwIfAborted();
        if (shared) {
          sendThumbnailJPEG(request, response, original, shared, false);
          return;
        }
      }
      if (asset.kind !== 'audio' && !heifExtensions.has(asset.extension)) {
        const generated = await generateThumbnail(original, 640, undefined, posterRequest);
        signal.throwIfAborted();
        if (generated) {
          // A transient fallback can show the first video frame but only
          // the renderer's durable poster should be shared with peers.
          const shouldPublish = asset.kind !== 'video' ||
            cache.get(thumbnailCacheKey(library, asset, thumbnailRendition(asset, 640))) === generated;
          sendThumbnailJPEG(request, response, original, generated, shouldPublish);
          return;
        }
      }
    }
    if (imageRoles.has(role) && heifExtensions.has(asset.extension)) {
      const bytes = await generateThumbnail(original, role === 'thumbnail' ? 640 : 1600, undefined, posterRequest);
      signal.throwIfAborted();
      if (!bytes) throw new Error('此 HEIC 图片暂不支持预览。');
      sendThumbnailJPEG(request, response, original, bytes, role === 'thumbnail');
      return;
    }
    if (asset.extension === 'livp' && (role === 'live-motion' || ['thumbnail', 'original', 'board-image', 'palette-image'].includes(role))) {
      const { handle } = await openAsset(original, signal);
      try {
        const motion = role === 'live-motion';
        const resource = await readLivePhotoPart(handle, asset.byteCount, motion ? 'movie' : 'still', signal);
        if (!motion && heifExtensions.has(resource.extension)) {
          const bytes = await generateThumbnail(original, role === 'thumbnail' ? 640 : 1600, resource.bytes, posterRequest);
          signal.throwIfAborted();
          if (!bytes) throw new Error('此实况照片的 HEIC 封面暂不支持预览。');
          sendThumbnailJPEG(request, response, original, bytes, role === 'thumbnail');
          return;
        }
        const type = motion ? 'video/quicktime' : images.get(resource.extension);
        if (!type) throw new Error('此实况照片的封面格式暂不支持预览。');
        if (resource.bytes) sendBytes(request, response, resource.bytes, type);
        else await sendFile(request, response, handle, resource.size, type, signal, resource.offset);
      } finally { await handle.close(); }
      return;
    }
    const image = images.get(asset.extension);
    const type = role === 'pdf-original' && asset.kind === 'pdf' && asset.extension === 'pdf' ? 'application/pdf'
      : role === 'video' && asset.kind === 'video' ? movies.get(asset.extension)
      : role === 'original' ? image || movies.get(asset.extension) || audio.get(asset.extension)
      : ['thumbnail', 'board-image', 'palette-image', 'edit-image'].includes(role) ? image : null;
    if (!type) throw new Error('该素材暂不支持预览。');
    const { handle } = await openAsset(original, signal);
    try {
      const extra = type === 'application/pdf' ? { 'Content-Security-Policy': "sandbox; default-src 'none'", 'Content-Disposition': 'attachment' } : undefined;
      await sendFile(request, response, handle, asset.byteCount, type, signal, 0, extra);
    } finally { await handle.close(); }
  }

  const serve = (request, response, role, registrationId, id, signal) => role === 'thumbnail'
    ? withPosterRequest(request, signal, 2, posterRequest => serveRole(request, response, role, registrationId, id, posterRequest.signal, posterRequest))
    : serveRole(request, response, role, registrationId, id, signal);

  async function serveImportThumbnail(request, response, registrationId, taskId, posterRequest) {
    const unavailable = () => new Error('这份素材暂时没有可用的导入预览。');
    if (importRequests >= importThumbnailRequests) throw unavailable();
    const lane = importLane;
    importLane = (importLane + 1) % importLanes.length;
    importRequests++;
    const signal = AbortSignal.any([posterRequest.signal, AbortSignal.timeout(12_000)]);
    const work = importLanes[lane].then(async () => {
      signal.throwIfAborted();
      const source = service.importThumbnailSource(registrationId, taskId);
      if (!source) throw unavailable();
      if (source.original) {
        const { library, asset, sourceThumbnail } = source.original;
        if (asset.kind !== 'video' && asset.kind !== 'image') throw unavailable();
        const type = sourceThumbnail && images.get(sourceThumbnail.extension);
        if (type && sourceThumbnail.byteCount <= thumbnailBytes) {
          await checkFolder(library);
          const handle = await openContainedFile(path.join(library.root, 'images'),
            sourceThumbnail.file, sourceThumbnail.byteCount).catch(() => null);
          if (handle) {
            try {
              signal.throwIfAborted();
              if (service.importThumbnailSource(registrationId, taskId)?.assetId !== source.assetId) throw unavailable();
              await sendFile(request, response, handle, sourceThumbnail.byteCount, type, signal);
              return;
            } finally { await handle.close(); }
          }
        }
      }
      const bytes = source.original ? await generateThumbnail(source.original, 640, undefined, { ...posterRequest, signal })
        : await pendingFileThumbnail(source, service.ffmpeg, signal, importCache);
      signal.throwIfAborted();
      if (!bytes || service.importThumbnailSource(registrationId, taskId)?.assetId !== source.assetId) throw unavailable();
      sendBytes(request, response, bytes, 'image/jpeg');
    });
    importLanes[lane] = work.catch(() => {});
    try { await work; }
    catch (error) {
      if (error.code === 'POSTER_QUEUE_BUSY') throw error;
      throw unavailable();
    }
    finally { importRequests--; }
  }
  serve.importThumbnail = (request, response, registrationId, taskId, signal) =>
    withPosterRequest(request, signal, 0, posterRequest => serveImportThumbnail(request, response, registrationId, taskId, posterRequest));
  serve.cancelPosterRequests = cancelPosterRequests;
  serve.regenerateVideoPoster = regenerateVideoPoster;
  serve.backfillCloudPreview = backfillCloudPreview;
  serve.thumbnailStatus = disk.status;
  serve.rememberImportedThumbnail = rememberImportedThumbnail;
  serve.clearThumbnails = () => {
    if (clearing) return clearing;
    generation++;
    cache.clear();
    importCache = new Map();
    committedImports.clear();
    clearing = disk.clear().finally(() => { clearing = null; });
    return clearing;
  };
  return serve;
}

module.exports = { videoPoster, findFfmpeg, openAsset, exportAsset, canGenerateThumbnail, canShareThumbnail, mediaHandler };
