'use strict';

const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { candidateReleaseFormat, stableReleaseFormat, normalizeUpdateSource, updateFileName } = require('../../windows-update.cjs');
const { createWindowsUpdater } = require('../../windows-updater.cjs');
const { createWindowsUpdateRequest } = require('./update-network.cjs');

const releaseRepository = 'https://github.com/ytlds-64/jiancang-windows-releases';
const windowsRequest = process.platform === 'win32' ? createWindowsUpdateRequest() : null;
const installStages = new Map([
  ['installing', '尚未确认后台安装完成。若版本未变，可重新检查更新。'],
  ['installed', '更新已安装，尚未确认新版自动打开。'],
  ['reopened', '更新已安装，新版已自动打开。'],
  ['webview-missing', '缺少 Microsoft Edge WebView2 Runtime。安装运行时后可重试。'],
  ['install-failed', '后台安装失败。可重试安装，或从发布页下载安装包。'],
  ['newer-installed', '系统中已有更高版本。请检查当前打开的是哪份见藏。'],
  ['cancelled', '已取消安装，可以重试。'],
  ['restart-failed', '更新已安装，自动打开失败。请从开始菜单启动见藏。'],
  ['busy', '另一个见藏安装或卸载正在运行。请稍后重试。'],
  ['interrupted', '安装程序意外退出，未能确认安装结果。可以重试。'],
  ['close-failed', '旧版见藏未能退出。请关闭见藏及通知区域中的见藏后重试。'],
  ['previous-restored', '更新未完成，已恢复旧版并请求打开。可以重新安装更新。'],
  ['restart-unconfirmed', '更新已安装，暂时无法确认新版已经打开。可从开始菜单启动。'],
]);
const installerExitStages = new Map([[0, 'installed'], [1, 'install-failed'], [2, 'webview-missing'],
  [4, 'newer-installed'], [5, 'busy'], [6, 'cancelled'], [7, 'restart-failed'], [8, 'close-failed'],
  [9, 'previous-restored'], [10, 'restart-unconfirmed']]);

function normalizeAttempt(value) {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value) ? value : '';
}

function installOutcome(version, stage) {
  return { version, stage, message: installStages.get(stage) };
}

async function readInstallReceipt(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128) return null;
    const input = await fs.open(file);
    try {
      const { buffer, bytesRead } = await input.read(Buffer.alloc(129));
      if (bytesRead > 128) return null;
      const match = /^(\d{1,5}\.\d{1,5}\.\d{1,5})\|([a-z-]+)(?:\|([a-f0-9]{32}))?$/.exec(buffer.toString('ascii', 0, bytesRead).trim());
      return match && installStages.has(match[2]) ? { ...installOutcome(match[1], match[2]), attempt: match[3] ?? '' } : null;
    } finally { await input.close(); }
  } catch { return null; }
}

function installerArguments(attempt) {
  return normalizeAttempt(attempt) ? ['/S', `/ONLINEUPDATE=${attempt}`] : [];
}

async function launchInstaller(file, _release, attempt) {
  if (process.platform !== 'win32') throw new Error('请在 Windows 上运行见藏安装程序。');
  const args = installerArguments(attempt);
  const child = spawn(file, args, { cwd: path.dirname(file), detached: true, stdio: 'ignore' });
  const completion = new Promise(resolve => child.once('exit', resolve));
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', () => reject(new Error('无法打开见藏安装程序，请重试。')));
  });
  child.unref();
  return { completion };
}

class UpdateService {
  #updater;
  #profile;
  #localOnly;
  #cacheName;
  #releaseTag;
  #officialSource;
  #installReceipt;
  #lastInstall = null;
  #confirmUntil = 0;
  #confirming = false;
  #reopenAttempt = '';
  #activeAttempt = '';
  #ready = false;

  constructor(profile, { version, installed, production = false, reopenRequested = false, reopenAttempt,
    onChange, publicKey, request = windowsRequest, launch = launchInstaller }) {
    const releaseFormat = production ? stableReleaseFormat : candidateReleaseFormat;
    updateFileName(version, releaseFormat);
    this.#profile = profile;
    this.#localOnly = typeof request !== 'function';
    this.#cacheName = production ? 'windows-webview2-updates' : 'windows-tauri-updates';
    if (production && installed) this.#installReceipt = path.join(profile, this.#cacheName, 'install-receipt.txt');
    if (this.#installReceipt && reopenRequested) {
      this.#reopenAttempt = normalizeAttempt(reopenAttempt);
      this.#confirmUntil = Date.now() + 60_000;
    }
    this.#releaseTag = production ? 'tauri-windows-x64' : 'tauri-windows-x64-preview';
    this.#officialSource = Object.freeze({ url: `${releaseRepository}/releases/download/${this.#releaseTag}/` });
    this.#updater = createWindowsUpdater({
      cacheName: this.#cacheName, profile, version, installed: installed === true,
      publicKey: publicKey ?? require('../../update-trust.json').publicKey,
      releaseFormat, request, launch: this.#installReceipt ? (file, release) => {
        this.#activeAttempt = randomUUID().replaceAll('-', '');
        return launch(file, release, this.#activeAttempt);
      } : launch,
      reportInstallerExit: production ? (code, release) => this.#finishInstall(code, release.version) : undefined,
      defaultSource: this.#localOnly ? null : this.#officialSource,
      // The stable tag already carries signed releases. Keep preview opt-in.
      activateDefaultSource: production,
      normalizeSource: source => {
        const normalized = normalizeUpdateSource(source);
        if (this.#localOnly && normalized.url) throw new Error('请先选择包含已签名更新文件的文件夹。');
        if (normalized.url === `${releaseRepository}/releases/latest/download/`) return this.#officialSource;
        return normalized;
      },
      notify: status => onChange?.(this.#publicStatus(status)),
    });
  }

  static handles(name) { return name.startsWith('windows-update:'); }

  #publicStatus(status) {
    const releasePage = status.source?.url === this.#officialSource.url ? `${releaseRepository}/releases/tag/${this.#releaseTag}` : undefined;
    return { ...status, releasePage, localOnly: this.#localOnly, lastInstall: this.#lastInstall,
      autoReopen: Boolean(this.#installReceipt) };
  }

  async initialize() {
    if (!this.#updater.status().installed) return;
    const root = path.join(this.#profile, this.#cacheName);
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(root)).isDirectory()) throw new Error('更新缓存目录不可用。');
    if (this.#installReceipt) {
      const receipt = await readInstallReceipt(this.#installReceipt);
      if (receipt) this.#lastInstall = installOutcome(receipt.version, receipt.stage);
    }
    await this.#updater.initialize();
    this.#ready = true;
  }

  close() { this.#updater.close(); }

  status() { return this.#publicStatus(this.#updater.status()); }

  async #finishInstall(code, version) {
    const receipt = await readInstallReceipt(this.#installReceipt);
    const matchingReceipt = receipt?.version === version && receipt.attempt === this.#activeAttempt;
    let stage = installerExitStages.get(code) ?? 'interrupted';
    if (code === 0 || code === 10) {
      if (matchingReceipt && receipt.stage === 'reopened') stage = 'reopened';
      else if (matchingReceipt && receipt.stage === 'installed') stage = 'restart-unconfirmed';
      else stage = 'interrupted';
    }
    this.#lastInstall = installOutcome(version, stage);
    const keepInstaller = ['interrupted', 'install-failed', 'close-failed', 'busy', 'previous-restored'].includes(stage);
    return { phase: stage === 'reopened' ? 'current' : stage === 'cancelled' ? 'available' : 'error',
      message: this.#lastInstall.message, keepInstaller };
  }

  async confirmReopened() {
    if (!this.#ready || this.#confirming || Date.now() >= this.#confirmUntil) return;
    this.#confirming = true;
    let temp;
    try {
      const receipt = await readInstallReceipt(this.#installReceipt);
      if (!receipt) return;
      if (receipt.version !== this.#updater.status().version || receipt.stage !== 'installed' ||
          receipt.attempt !== this.#reopenAttempt) {
        this.#confirmUntil = 0;
        return;
      }
      temp = path.join(path.dirname(this.#installReceipt), `install-receipt-${randomUUID()}.tmp`);
      const attempt = receipt.attempt ? `|${receipt.attempt}` : '';
      await fs.writeFile(temp, `${receipt.version}|reopened${attempt}`, { flag: 'wx' });
      await fs.rename(temp, this.#installReceipt);
      this.#lastInstall = installOutcome(receipt.version, 'reopened');
      this.#confirmUntil = 0;
    } catch { /* Retry from the visible window's next poll if Windows held the receipt open. */ }
    finally {
      if (temp) await fs.rm(temp, { force: true }).catch(() => {});
      this.#confirming = false;
    }
  }

  async command(name, args = []) {
    const [first, second] = args;
    try {
      if (name !== 'windows-update:status' && this.#updater.status().installed && !this.#ready) {
        throw new Error('更新缓存目录不可用。');
      }
      switch (name) {
        case 'windows-update:status': return this.status();
        case 'windows-update:choose-folder': {
          if (typeof first !== 'string' || !path.isAbsolute(first)) throw new Error('请选择更新文件夹。');
          const folder = await fs.realpath(first);
          if (!(await fs.stat(folder)).isDirectory()) throw new Error('请选择更新文件夹。');
          return this.#publicStatus(await this.#updater.configure({ folder }, second));
        }
        case 'windows-update:set-channel':
          if (first != null && typeof first !== 'string') throw new Error('更新通道地址无效。');
          return this.#publicStatus(await this.#updater.configure(first?.trim() ? { url: first } : null, second));
        case 'windows-update:set-automatic':
          return this.#publicStatus(await this.#updater.configure(this.#updater.status().source, first));
        case 'windows-update:restore-channel': {
          const { defaultSource } = this.#updater.status();
          if (!defaultSource) throw new Error('此版本暂未设置官方更新通道。');
          return this.#publicStatus(await this.#updater.configure(defaultSource, first));
        }
        case 'windows-update:open-release': {
          const status = this.status();
          if (!status.releasePage) throw new Error('当前更新通道没有 GitHub 发布页。');
          return status;
        }
        case 'windows-update:check': return this.#publicStatus(await this.#updater.check());
        case 'windows-update:install': return this.#publicStatus(await this.#updater.install());
        case 'windows-update:cancel': return this.#publicStatus(this.#updater.cancel());
        default: throw new Error('此版本暂未设置官方更新通道。');
      }
    } catch (error) {
      return { ok: false, message: error.code ? '更新文件夹不可用，请重新选择。' : error.message };
    }
  }
}

module.exports = { UpdateService, installerArguments };
