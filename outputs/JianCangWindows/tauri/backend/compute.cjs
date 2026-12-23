'use strict';

// Private child pipes, negotiated at startup by the Tauri host. JCS1 frames use
// little-endian integers and carry only image features or group ordinals.
const headerSize = 12;
const featureSize = 20;
const maximumRows = 50_000;
let requestSimilarity;

function frame(id, count) {
  const data = Buffer.alloc(headerSize + count * featureSize);
  data.write('JCS1');
  data.writeUInt32LE(id, 4);
  data.writeUInt32LE(count, 8);
  return data;
}

function features(id, rows) {
  const bytes = frame(id, rows.length);
  let offset = headerSize;
  for (const { signature, aspect, color, flat } of rows) {
    for (let i = 0; i < 4; i++) bytes.writeUInt16LE(signature[i], offset + 2 * i);
    bytes.writeDoubleLE(aspect, offset + 8);
    if (color) bytes.set(color, offset + 16);
    bytes[offset + 19] = (flat ? 1 : 0) | (color ? 2 : 0);
    offset += featureSize;
  }
  return bytes;
}

function readGroups(bytes, rows) {
  const groups = [];
  for (let i = 0; i < rows.length; i++) {
    const ordinal = bytes.readUInt16LE(headerSize + i * 2);
    // A group is created when its first member is encountered.
    if (ordinal > groups.length) return null;
    if (ordinal === groups.length) groups.push([]);
    groups[ordinal].push(rows[i]);
  }
  return groups;
}

function attachSimilarityPipe(input, output, timeoutMs) {
  let pending = null;
  let sequence = 0;
  let buffered = Buffer.alloc(0);
  function close() {
    if (requestSimilarity === request) requestSimilarity = undefined;
    input.off('data', receive);
    input.off('end', close);
    input.off('close', close);
    input.off('error', close);
    output.off('error', close);
    output.off('close', close);
    pending?.finish(null);
    buffered = Buffer.alloc(0);
  }
  function receive(chunk) {
    buffered = buffered.length ? Buffer.concat([buffered, chunk]) : chunk;
    while (buffered.length >= headerSize) {
      const id = buffered.readUInt32LE(4);
      const count = buffered.readUInt32LE(8);
      if (buffered.toString('latin1', 0, 4) !== 'JCS1' || !id || count > maximumRows) return close();
      const size = headerSize + 2 * count;
      if (buffered.length < size) return;
      const reply = buffered.subarray(0, size);
      buffered = buffered.subarray(size);
      if (pending?.id !== id) continue; // A cancelled request may have finished concurrently.
      if (!count) { pending.finish(null); continue; } // Host temporarily unable to process this batch.
      if (count !== pending.rows.length) return close();
      const result = readGroups(reply, pending.rows);
      if (!result) return close();
      pending.finish(result);
    }
  }
  function request(rows, signal) {
    if (pending || !output.writable || output.writableNeedDrain || rows.length > maximumRows) return null;
    const id = sequence = (sequence + 1) >>> 0 || 1;
    let data;
    try { data = features(id, rows); } catch { return null; }
    return new Promise(resolve => {
      function finish(value) {
        if (pending?.id !== id) return;
        pending = null;
        signal.removeEventListener('abort', cancel);
        clearTimeout(timer);
        resolve(value);
      }
      function cancel() {
        finish(null);
        // A zero-length request cancels the matching batch on the CPU thread.
        try { output.write(frame(id, 0)); } catch { close(); }
      }
      const timer = setTimeout(() => { cancel(); close(); }, timeoutMs ?? Math.max(1000, rows.length / 3));
      pending = { id, rows, finish };
      signal.addEventListener('abort', cancel, { once: true });
      try { output.write(data); } catch { close(); }
    });
  }
  input.on('data', receive);
  input.once('end', close);
  input.once('close', close);
  input.once('error', close);
  output.once('error', close);
  output.once('close', close);
  requestSimilarity = request;
  return close;
}

async function nativeSimilarity(rows, signal) {
  signal.throwIfAborted();
  if (!requestSimilarity || !rows.length) return null;
  const result = await requestSimilarity(rows, signal);
  signal.throwIfAborted();
  return result;
}
module.exports = { attachSimilarityPipe, nativeSimilarity };
