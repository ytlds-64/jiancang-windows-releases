import { cp, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareMedia } from './Prepare-Media.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const app = dirname(root);
const input = process.argv[2];
const version = JSON.parse(await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;

if (!['--frontend-only', '--windows'].includes(input)) throw new Error('Usage: node Prepare.mjs --windows | --frontend-only');

function replaceRequired(text, before, after) {
  if (!text.includes(before)) throw new Error(`Renderer contract has changed: ${before}`);
  return text.replace(before, after);
}

const stage = await mkdtemp(join(root, '.prepare-'));
const generated = join(root, 'generated');
const frontend = join(stage, 'frontend');
const backend = join(stage, 'backend');
try {
  await cp(join(app, 'ui'), frontend, { recursive: true });
  await cp(join(app, 'vendor/pdfjs'), join(frontend, 'pdfjs'), { recursive: true });
  for (const file of ['tauri-platform.js', 'tauri-platform.css', 'reference-platform.js', 'window-chrome.js']) {
    await copyFile(join(root, 'frontend', file), join(frontend, file));
  }
  let preload = await readFile(join(app, 'preload.cjs'), 'utf8');
  preload = replaceRequired(preload, "const { contextBridge, ipcRenderer, webUtils } = require('electron');",
    'const { contextBridge, ipcRenderer, webUtils } = window.jiancangTauriPlatform;');
  preload = replaceRequired(preload, "windowsCaption: process.platform === 'win32',", 'windowsCaption: true,');
  await writeFile(join(frontend, 'tauri-preload.js'), preload);

  const index = join(frontend, 'index.html');
  let html = await readFile(index, 'utf8');
  html = replaceRequired(html,
    '    <meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\'; img-src \'self\' jiancang:; media-src jiancang:; connect-src \'self\'; worker-src \'self\'; base-uri \'none\'; form-action \'none\'">\n',
    '');
  html = replaceRequired(html, '    <title>见藏</title>',
    '    <title>见藏</title>\n    <link rel="stylesheet" href="./tauri-platform.css">\n    <script src="./offline-web-extract.js" defer></script>\n    <script src="./tauri-platform.js" defer></script>\n    <script src="./tauri-preload.js" defer></script>\n    <script src="./window-chrome.js" defer></script>');
  html = replaceRequired(html, 'id="help-app-version" role="status">正在读取版本…',
    `id="help-app-version" role="status">当前版本 ${version}`);
  await writeFile(index, html);

  const reference = join(frontend, 'reference.html');
  await writeFile(reference, replaceRequired(await readFile(reference, 'utf8'),
    '  <script src="reference.js" defer></script>',
    '  <script src="reference-platform.js" defer></script>\n  <script src="reference.js" defer></script>'));

  const renderer = join(frontend, 'renderer.js');
  const renderSource = await readFile(renderer, 'utf8');
  const migrated = replaceRequired(renderSource,
    "  const namespace = ['video', 'board-image', 'palette-image', 'edit-image', 'pdf-original', 'text-preview'].includes(host) ? `app/${host}` : host;\n  const location = `jiancang://${namespace}/${asset.sourceLibraryId}/${asset.sourceAssetId}`;",
    '  const location = window.jiancangTauriPlatform.mediaURL(host, asset.sourceLibraryId, asset.sourceAssetId);');
  await writeFile(renderer, migrated);

  const pdf = join(frontend, 'pdf-preview.js');
  await writeFile(pdf, replaceRequired(await readFile(pdf, 'utf8'),
    "const resources = 'jiancang://app/pdfjs/';", "const resources = new URL('./pdfjs/', location.href).href;"));

  const videoTrim = join(frontend, 'video-trim.js');
  await writeFile(videoTrim, replaceRequired(await readFile(videoTrim, 'utf8'),
    "    const url = typeof value === 'string' && URL.parse(value);\n    return url?.protocol === 'jiancang:' && !url.username && !url.password ? url.href : '';",
    "    return window.jiancangTauriPlatform.playbackURL(value);"));

  const board = join(frontend, 'project-boards.js');
  await writeFile(board, replaceRequired(await readFile(board, 'utf8'),
    "      image.onerror = () => { clearTimeout(timer); fail(); };\n      image.src = src;",
    "      image.onerror = () => { clearTimeout(timer); fail(); };\n      image.crossOrigin = 'anonymous';\n      image.src = src;"));

  await mkdir(backend, { recursive: true });
  await copyFile(join(app, 'update-trust.json'), join(backend, 'update-trust.json'));
  await cp(join(app, 'browser-extension'), join(backend, 'browser-extension'), { recursive: true,
    filter: file => !['.DS_Store', '.git'].includes(file.split(/[\\/]/).at(-1)) });
  await prepareMedia({ backend, windows: input === '--windows' });
  await rm(generated, { recursive: true, force: true });
  await rename(stage, generated);
  console.log('Prepared the production renderer and native runtime resources.');
} finally {
  await rm(stage, { recursive: true, force: true });
}
