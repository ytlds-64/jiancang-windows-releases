'use strict';

const path = require('node:path');
const { parentPort } = require('node:worker_threads');
const { createWorker, OEM, PSM } = require('./vendor/ocr/node_modules/tesseract.js');

const data = path.join(__dirname, 'vendor', 'ocr');
let engine;

// The bundled simplified Chinese model includes legacy segmentation options
// unavailable in LSTM-only builds. Comment those config lines in a private
// buffer, preserving every binary component offset and the original archive.
function simplifiedChinese() {
  const bytes = require('node:zlib').gunzipSync(require('node:fs').readFileSync(path.join(data, 'languages', 'chi_sim.traineddata.gz')));
  const count = bytes.readInt32LE(0);
  const offsets = Array.from({ length: count }, (_, i) => Number(bytes.readBigInt64LE(4 + i * 8)));
  const start = offsets[0], end = offsets.find(n => n > start);
  if (start < 4 + count * 8 || !end || end > bytes.length) throw Error('OCR language configuration is invalid');
  const config = bytes.toString('latin1', start, end);
  const retired = /^(?:language_model_ngram_on|segsearch_max_char_wh_ratio|language_model_ngram_space_delimited_language|language_model_use_sigmoidal_certainty|language_model_ngram_nonmatch_score|classify_integer_matcher_multiplier|assume_fixed_pitch_char_segment|allow_blob_division)\s/gm;
  for (const match of config.matchAll(retired)) bytes[start + match.index] = 35;
  return { code: 'chi_sim', data: bytes };
}

async function recognizer() {
  if (!engine) engine = (async () => {
    const worker = await createWorker(['eng', simplifiedChinese()], OEM.LSTM_ONLY, {
      langPath: path.join(data, 'languages'),
      cacheMethod: 'none',
      errorHandler() {},
    });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: '0' });
    return worker;
  })();
  return engine;
}

parentPort.on('message', async ({ id, bytes }) => {
  try {
    const worker = await recognizer();
    const { data: { text } } = await worker.recognize(Buffer.from(bytes));
    parentPort.postMessage({ id, text: typeof text === 'string' ? text.slice(0, 32_768) : '' });
  } catch {
    parentPort.postMessage({ id, error: true });
  }
});
