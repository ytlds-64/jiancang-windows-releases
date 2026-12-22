'use strict';
const path = require('node:path');
const {execFile} = require('node:child_process');
// Enabled only in the separately packaged lab builds with the bundled worker.
const useLabWorker = false;
async function nativeSimilarity(rows, signal) {
  if (!useLabWorker || rows.length < 256) return null;
  const request = rows.map(({ signature, aspect, color, flat }) => ({ signature, aspect, color, flat }));
  const data = JSON.stringify({op:'similar',rows:request}) + '\n';
  signal.throwIfAborted();
  const result = await new Promise(resolve => {
    const child = execFile(path.join(__dirname, '../../compute.exe'), [], {
      signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 60000,
    }, (error, stdout) => {
      if (error) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(data);
  });
  signal.throwIfAborted();
  if (!Array.isArray(result)) return null;
  const seen = new Set();
  for (const group of result) {
    if (!Array.isArray(group) || !group.length) return null;
    for (const id of group) {
      if (!Number.isInteger(id) || !rows[id] || seen.has(id)) return null;
      seen.add(id);
    }
  }
  return seen.size === rows.length ? result.map(group => group.map(i => rows[i])) : null;
}
module.exports = {nativeSimilarity};
