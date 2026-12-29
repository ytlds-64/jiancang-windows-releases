'use strict';
// Optional integration test: Node + Playwright, Chromium or CHROMIUM_PATH.
// Real mouse events in an isolated page. No network or user library access.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const ext = process.env.TEST_EXTENSION || path.resolve(__dirname, '../browser-extension');
const collector = fs.readFileSync(path.join(ext, 'collector.js'), 'utf8');
const fixture = `<!doctype html><meta charset="UTF-8"><title>海岸游记</title>
<style>body{margin:0;background:#f4f3ee}img{margin:38px;width:220px} @media(prefers-color-scheme: dark){body{background:#151516}}</style>
<img src="https://images.invalid/sea.svg" alt="远山与海">`;
const image = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="580">
<rect width="440" height="580" fill="#d5e7ed"/><circle cx="130" cy="154" r="70" fill="#fc965d"/>
<path fill="#529598" d="M0 200L100 320 220 180 440 410V580H0Z"/>
<path fill="#14394c" d="M0 422L190 388 440 230V580H0Z"/>
<path fill="#1e7184" d="M0 445H440V580H0Z"/></svg>`;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 620 }, locale: 'zh-CN' });
    page.setDefaultTimeout(4000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().resourceType() === 'image'
      ? r.fulfill({ body: image, contentType: 'image/svg+xml' })
      : r.fulfill({ body: fixture, contentType: 'text/html;charset=utf-8' }));
    await page.goto('https://example.invalid/gallery');
    await page.evaluate(() => {
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) {
        const root = attach.call(this, options);
        if (this.hasAttribute('data-jiancang-collector')) window.panel = root;
        if (this.hasAttribute('data-jiancang-capture-notice')) window.notice = root;
        return root;
      };
      const drag = DataTransfer.prototype.setDragImage;
      DataTransfer.prototype.setDragImage = function (card, x, y) {
        window.dragImage = [card.nodeName, card.width, card.isConnected, x, y];
        return drag.call(this, card, x, y);
      };
      window.sent = []; window.located = [];
      window.complete = [];
      window.chrome.runtime = {
        id: 'spec', onMessage: { addListener(f) { window.toggle = () => f({ type: 'jiancang:collector-toggle' }, { id: 'spec' }, () => {}); } },
        sendMessage: async m => {
          if (m.type === 'jiancang:auto-drag-status') return { ok: true, enabled: true };
          if (m.type === 'jiancang:collector-targets') return {
            ok: true, libraries: [{ libraryId: 'local', targetId: 'main', name: '作品库',
              collections: ['灵感', '旅拍', '样片', '海岸与山脉', '意向参考与项目成片归档对比测试'].map((name, i) => ({ name, id: String(i) })) }]
          };
          if (m.type === 'jiancang:collector-locate') window.located.push(m);
          if (m.type === 'jiancang:collector-image') {
            window.sent.push(m);
            return new Promise(resolve => window.complete.push(resolve));
          }
          return { ok: true };
        }
      };
    });
    await page.addScriptTag({ content: collector });
    const snapshot = async name => {
      if (process.env.CAPTURE_QA_DIR) await page.screenshot({ path: path.join(process.env.CAPTURE_QA_DIR, name + '.png') });
    };
    async function overRow() {
      await page.mouse.move(136, 155);
      await page.mouse.down();
      await page.mouse.move(162, 166, { steps: 4 });
      await page.waitForFunction(() => window.panel?.host.hasAttribute('data-jiancang-collector') &&
        panel.host.isConnected && panel.querySelectorAll('.row').length === 5);
      const point = await page.evaluate(() => {
        const r = panel.querySelectorAll('.row')[1].getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
      await page.mouse.move(...point, { steps: 6 });
      await page.mouse.move(point[0] + 1, point[1]);
      await page.waitForFunction(() => panel.querySelectorAll('.row')[1].hasAttribute('data-over'));
      assert.equal(await page.evaluate(() => panel.querySelector('.well span').textContent), '旅拍');
      assert.deepEqual(await page.evaluate(() => dragImage.slice(0, 3)), ['CANVAS', 128, true]);
      assert(await page.evaluate(() => panel.querySelector('.well canvas') && panel.host.offsetWidth <= 284));
    }
    const respond = async (index, result) => page.evaluate(([i, r]) => complete[i](r), [index, result]);
    const state = () => page.evaluate(() => panel.querySelector('.receipt strong')?.textContent);
    await overRow();
    await page.waitForTimeout(200);
    await snapshot('drag');
    await page.mouse.up();
    assert.equal(await state(), '正在保存');
    assert.equal(await page.evaluate(() => sent[0].target.collectionId), '1');
    await respond(0, { ok: true, destination: '作品库 / 旅拍' });
    assert.equal(await state(), '已保存');
    await page.waitForTimeout(305);
    await snapshot('saved');
    await overRow();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await page.evaluate(() => sent.length), 1);
    assert.equal(await page.locator('[data-jiancang-collector],[data-jiancang-drag-card],[data-jiancang-receipt]').count(), 0);
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await page.setViewportSize({ width: 480, height: 360 });
    await overRow();
    await snapshot('reduced');
    assert.equal(await page.evaluate(() => getComputedStyle(panel.querySelector('.panel')).colorScheme), 'light dark');
    await page.mouse.up();
    assert.equal(await page.evaluate(() => panel.getAnimations().length), 0);
    await overRow();
    await page.mouse.up();
    await respond(2, { ok: true, waiting: true, message: '已加入待保存列表' });
    await respond(1, { ok: true, existing: true });
    assert.equal(await state(), '等待保存');
    await overRow();
    await page.mouse.up();
    await respond(3, { ok: false, message: '磁盘空间不足' });
    assert.equal(await page.evaluate(() => notice.querySelector('[role=alert]').textContent), '磁盘空间不足');
    const retry = await page.evaluate(() => {
      const b = notice.querySelector('.retry-save').getBoundingClientRect();
      return [b.x + b.width / 2, b.y + b.height / 2];
    });
    await page.mouse.click(...retry);
    assert(await page.evaluate(() => sent[4].retry && sent[4].requestId === sent[3].requestId));
    await respond(4, { ok: true, existing: true });
    for (const [index, name, generic] of [[5, '🍃☀️🐈-07', false], [6, '抖音图文-07', true]]) {
      await overRow();
      await page.mouse.up();
      await respond(index, { ok: true, destination: '作品库 / 旅拍', assetId: 'asset',
        title: name, canEditTitle: generic, existing: generic });
      assert.equal(await state(), name);
      assert.equal(await page.evaluate(() => panel.querySelector('.receipt small').textContent),
        (generic ? '已在库中' : '已保存') + ' · 作品库 / 旅拍');
      assert.equal(await page.evaluate(() => !!panel.querySelector('.receipt .rename')), generic);
      const point = await page.evaluate(edit => {
        const b = panel.querySelector(edit ? '.receipt .rename' : '.receipt strong').getBoundingClientRect();
        return [b.x + b.width / 2, b.y + b.height / 2];
      }, generic);
      await snapshot(generic ? 'title-fallback' : 'title-emoji');
      await page.mouse.click(...point);
      assert(await page.evaluate(i => located.at(-1)?.requestId === sent[i].requestId, index));
      assert.equal(await page.evaluate(() => located.at(-1).editTitle), generic);
    }
    await page.evaluate(() => window.toggle());
    assert(await page.evaluate(() => panel.querySelector('.batch-toggle').offsetWidth > 0 && panel.querySelector('.fields').offsetWidth > 0));
    assert.deepEqual(errors, []);
    console.log('PASS first native drag, destination, receipt, Escape, reduced motion, stale reply, pending, retry, manual controls');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
