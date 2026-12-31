// Real renderer, isolated in-memory libraries; no cloud/NAS access.
'use strict';
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.setDefaultTimeout(3500);
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    await page.route(/^https?:/, route => route.abort());
    await page.addInitScript(() => {
      const asset = (code, params) => ({ id: code.repeat(64), name: '同名', kind: 'image', extension: 'jpg',
        tags: [], collectionIds: [], width: 1000, height: 800, available: true, favorite: true, byteCount: 120,
        createdAt: '2026-10-01T00:00:00Z', importedAt: '2026-10-01T00:00:00Z', ...params });
      let publish, version = 0;
      const state = ready => {
        const libraries = [
          { id: 'cloud', libraryId: 's', name: '源库', root: 'C:/iCloudDrive/Art' },
          { id: 'nas', libraryId: 't', name: '归档库', root: 'N:/Art' },
        ].map(entry => ({ ...entry, kind: 'jiancang', status: 'available', format: 6 }));
        const catalogs = libraries.map((entry, index) => ({
          libraryId: entry.id, revision: ++version, library: {
            kind: 'jiancang', directoryName: entry.name, libraryId: entry.libraryId,
            collections: [{ id: 'col', parentId: null, name: '相册' }],
            assets: [
              asset('a', index ? { name: '归档照片', available: ready, originalHealth: ready ? 'verified' : 'missing' }
                : { name: '原始照片', originalHealth: 'cloud', available: false, thumbnailAvailable: true,
                    tags: ['云端标签'], collectionIds: ['col'] }),
              asset(index ? 'b' : 'c', { favorite: false }),
              asset('d', { trashed: true }),
            ],
          },
        }));
        return { libraries, catalogs, library: catalogs[0].library };
      };
      window.loadNAS = () => publish(state(true));
      let cached;
      window.cacheHealthy = () => {
        cached = state(true);
        Object.assign(cached.catalogs[0].library.assets[0], { available: true, originalHealth: 'verified' });
        publish(cached);
      };
      window.toggleOffline = offline => publish({
        ...cached, libraries: cached.libraries.map(row => row.id === 'nas'
          ? { ...row, status: offline ? 'unavailable' : 'available' } : row),
      });
      window.detachNAS = () => {
        const next = state(true);
        next.libraries.pop();
        next.catalogs.pop();
        publish(next);
      };
      window.jiancang = new Proxy({ windowsCaption: true, getState: async () => state(false),
        onStateChange: fn => { publish = fn; } }, { get: (obj, key) => key in obj ? obj[key] : async () => ({ ok: false }) });
    });
    await page.goto(pathToFileURL(path.resolve(process.env.U || path.join(__dirname, '../ui'), 'index.html')).href);
    const cards = page.locator('#asset-grid .asset-card');
    const card = library => page.locator('#asset-grid [data-asset-id="' + library + ':' + 'a'.repeat(64) + '"]');
    const count = async n => {
      await page.waitForFunction(n => document.querySelector('#gallery-count').textContent.startsWith(n + ' 份'), n);
      assert.equal(await cards.count(), n);
    };
    const nav = id => page.locator('[data-section="' + id + '"]');
    await count(3);
    assert.equal(await nav('all').locator('.navigation-number').textContent(), '3');
    assert.equal(await nav('favorites').locator('.navigation-number').textContent(), '1');
    assert.equal(await nav('trash').locator('.navigation-number').textContent(), '2');
    await card('cloud').click();
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('jiancang-nas-archive-plan', { detail: { sourceId: 's', targetId: 't' } }));
      window.loadNAS();
    });
    await card('nas').waitFor();
    assert.equal(await card('nas').getAttribute('aria-pressed'), 'true');
    assert.match(await card('nas').textContent(), /NAS \+ iCloud/);
    await page.locator('#search-input').fill('云端标签');
    await count(1);
    assert.equal(await card('nas').count(), 1);
    await page.locator('#search-input').fill('');
    await count(3);
    await nav('favorites').locator('button').first().click();
    await count(1);
    await nav('trash').locator('button').first().click();
    await count(2);
    await page.locator('[data-collection-id="library:cloud"]').click();
    await count(2);
    assert.equal(await card('cloud').count(), 1);
    await nav('all').locator('button').first().click();
    await count(3);
    await card('nas').click();
    const links = page.locator('#preview-panel .info button[aria-label^="在此素材库中查看"]');
    assert.equal(await links.count(), 2);
    await links.filter({ hasText: 'iCloud' }).evaluate(button => button.click());
    await count(2);
    assert.equal(await card('cloud').getAttribute('aria-pressed'), 'true');
    assert.equal(await card('nas').count(), 0);
    await page.locator('#all-libraries').evaluate(button => button.click());
    await count(3);
    await page.evaluate(() => window.cacheHealthy());
    await card('nas').click();
    // Preserve catalog revisions to exercise a status-only transition.
    await page.evaluate(() => window.toggleOffline(true));
    await card('cloud').waitFor();
    assert.equal(await card('cloud').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => window.toggleOffline(false));
    await card('nas').waitFor();
    assert.equal(await card('nas').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => window.detachNAS());
    await count(2);
    assert.equal(await card('cloud').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
    console.log('PASS merged IDs, counts, source-only keyword, selection transfer, favorites, trash, collections, inspector locations, offline/online fallback and share detachment');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
