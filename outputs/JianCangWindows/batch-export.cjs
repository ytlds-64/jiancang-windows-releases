'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { exportFilename, isWithin } = require('./original-file.cjs');

function nameKey(name) {
  return name.normalize('NFC').toLowerCase();
}

function shortenFilename(stem, extension, suffix) {
  // Leave room for numbering even for filenames composed of four-byte characters.
  const budget = 240 - Buffer.byteLength(extension + suffix);
  let result = '';
  let bytes = 0;
  for (const character of stem) {
    bytes += Buffer.byteLength(character);
    if (bytes > budget) break;
    result += character;
  }
  return (result.replace(/[ .]+$/u, '') || '素材') + suffix + extension;
}

function failureMessage(error) {
  const code = error?.code;
  if (code === 'ENOSPC') return '目标磁盘空间不足。';
  if (['EACCES', 'EPERM', 'EROFS'].includes(code)) return '无法读取原件或写入目标文件夹，请检查权限。';
  if (['ENOENT', 'ENOTDIR'].includes(code)) return '找不到原件或目标文件夹，请刷新后重新导出。';
  return code ? '无法导出原件，请检查原件和目标文件夹。' : error?.message || '无法导出原件。';
}

function nextFilename(name, ext, occupied, nextNumbers) {
  const suggested = exportFilename(name, ext || '');
  const ending = path.extname(suggested);
  const extension = Buffer.byteLength(ending) <= 32 ? ending : '';
  const stem = path.basename(suggested, extension);
  const suggestedKey = nameKey(shortenFilename(stem, extension, ''));
  let number = nextNumbers.get(suggestedKey) || 1;
  while (true) {
    const filename = shortenFilename(stem, extension, number === 1 ? '' : ` (${number})`);
    const key = nameKey(filename);
    if (!occupied.has(key)) return { filename, key, suggestedKey, number: number + 1 };
    number += 1;
  }
}

function previewBatch(items, names = []) {
  const occupied = new Set(names.map(nameKey));
  const nextNumbers = new Map();
  const filenames = [];
  let available = 0;
  let renamed = 0;
  for (const item of items) {
    if (item.available === false) continue;
    const row = nextFilename(item.name || '未命名素材', item.extension, occupied, nextNumbers);
    occupied.add(row.key);
    nextNumbers.set(row.suggestedKey, row.number);
    if (row.number > 2) renamed += 1;
    if (available < 3) filenames.push(row.filename);
    available += 1;
  }
  return { available, unavailable: items.length - available, filenames, renamed };
}

async function exportBatch({ items, destination, libraryRoots, copy, signal, onProgress }) {
  const lexicalDestination = path.resolve(destination);
  const directory = await fs.realpath(lexicalDestination);
  const lexicalRoots = [...new Set(libraryRoots.map(root => path.resolve(root)))];
  const canonicalRoots = await Promise.all(lexicalRoots.map(root => fs.realpath(root).catch(() => root)));
  const protectedRoots = [...new Set([...lexicalRoots, ...canonicalRoots])];
  if (protectedRoots.some(root => isWithin(root, lexicalDestination) || isWithin(root, directory))) {
    throw new Error('请选择素材库以外的文件夹保存副本。');
  }
  const occupied = new Set((await fs.readdir(directory)).map(nameKey));
  const nextNumbers = new Map();
  const failed = [];
  let written = 0;
  const report = name => onProgress?.({ current: name, processed: written + failed.length, total: items.length, written });

  for (const item of items) {
    if (signal?.aborted) break;
    const name = item.name || '未命名素材';
    report(name);
    if (item.available === false) {
      failed.push({ name, message: item.failure || '原件暂不可用，请检查文件是否已下载。' });
      continue;
    }
    try {
      while (true) {
        const { filename, key, suggestedKey, number } = nextFilename(name, item.extension, occupied, nextNumbers);
        try {
          await copy(item, path.join(directory, filename), protectedRoots);
          occupied.add(key);
          nextNumbers.set(suggestedKey, number);
          written += 1;
          break;
        } catch (error) {
          // Original exporters reserve each destination exclusively. A new
          // file can still arrive after the initial directory listing.
          if (error?.code !== 'EEXIST') throw error;
          occupied.add(key);
        }
      }
    } catch (error) {
      if (signal?.aborted) break;
      failed.push({ name, message: failureMessage(error) });
    }
  }
  report('');
  return { written, failed };
}

function nameConvertedImages(items, options) {
  if (options?.naming == null || options.naming === 'name') return items;
  const prefix = typeof options.prefix === 'string' ? options.prefix.trim() : '';
  if (options.naming !== 'numbered' || !prefix || prefix.length > 48 || /[<>:"/\\|?*\x00-\x1f]/.test(prefix)) {
    throw new Error('请设置有效的导出文件名前缀。');
  }
  const digits = Math.max(3, String(items.length).length);
  return items.map((item, index) => ({ ...item, name: prefix + '-' + String(index + 1).padStart(digits, '0') }));
}

module.exports = { exportBatch, previewBatch, nameConvertedImages };
