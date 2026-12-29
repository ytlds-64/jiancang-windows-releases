// Run with Playwright and CHROMIUM_PATH set to Edge. No network or library access.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1040, height: 720 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(4000);
    await page.setContent('<dialog class="compare-dialog"><header><button>关闭</button></header><div id="compare-content"></div></dialog>');
    const file = name => path.join(__dirname, '../ui', name);
    for (const css of ['styles', 'image-comparison', 'a2', 'dialogs', 'desktop-workspace', 'interaction-motion', 'picking-tray']) {
      await page.addStyleTag({ path: file(css + '.css') });
    }
    await page.addScriptTag({ path: file('image-comparison.js') });
    async function mount(count, fromStash, failed = false, delayAt = -1) {
      await page.evaluate(({ count, fromStash, failed, delayAt }) => {
        const dialog = document.querySelector('dialog');
        dialog.close();
        window.comparison?.dispose();
        function source(index, size) {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = Math.round(size * (index % 2 ? .78 : 1.2));
          const context = canvas.getContext('2d');
          context.fillStyle = ['#375d74', '#d7b280', '#32776b', '#925e60'][index % 4];
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = '#eee';
          context.fillRect(index % 8 * size / 8, 0, size / 10, canvas.height);
          return canvas.toDataURL();
        }
        window.comparison = window.createJianCangComparison({
          fromStash,
          items: Array.from({ length: count }, (_, i) => ({
            name: '山与水 ' + i + ' · 观察自然光与雾气的关系', libraryName: '参考',
            original: i === delayAt ? 'https://localhost.invalid/slow.png' : failed && !i ? null : source(i, 336),
            thumbnail: failed && !i ? null : source(i, 44),
          })),
          readColors: async () => ['#262622', '#444438', '#525e60', '#b7ae80', '#aab09a'],
          copyColor: async () => ({ ok: true }),
        });
        document.getElementById('compare-content').replaceChildren(window.comparison.element);
        dialog.showModal();
        if (fromStash) window.comparison.element.querySelectorAll('.comparison-stage')[1].focus();
      }, { count, fromStash, failed, delayAt });
    }
    const eye = page.getByRole('button', { name: '按住看参照' });
    const ready = () => page.waitForFunction(() => !document.querySelector('.comparison-hold')?.disabled);
    const right = page.locator('.comparison-stage').last();
    const preview = right.locator('.comparison-reference');
    const assertHeld = async value => {
      assert.equal(await eye.getAttribute('aria-pressed'), String(value));
      assert.equal(await preview.count(), Number(value));
    };
    const snapshot = () => page.locator('.comparison-panel').evaluateAll(panels =>
      panels.map(panel => [panel.querySelector('.comparison-name').title, panel.querySelector('img').style.transform]));
    const screenshot = async name => {
      if (process.env.COMPARE_QA) await page.screenshot({ path: path.join(process.env.COMPARE_QA, name + '.png') });
    };
    await mount(8, true);
    await ready();
    await page.locator('.comparison-colors').first().waitFor();
    await right.focus();
    await page.keyboard.press('=');
    await page.waitForFunction(() => document.querySelector('.comparison-zoom-value').textContent === '125%');
    const before = await snapshot();
    await eye.hover();
    await assertHeld(false);
    await page.mouse.down();
    await assertHeld(true);
    const color = await preview.locator('canvas').evaluate(canvas =>
      [...canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data]);
    assert.deepEqual(color, [55, 93, 116, 255]);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await assertHeld(true);
    await screenshot('hold');
    await page.mouse.up();
    await assertHeld(false);
    assert.deepEqual(await snapshot(), before);
    await page.mouse.down();
    await page.mouse.move(80, 200);
    await assertHeld(false);
    await page.mouse.up();
    await eye.hover();
    await page.mouse.down();
    await eye.evaluate(button => button.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 })));
    await assertHeld(false);
    await page.mouse.up();
    for (const key of ['Space', 'Enter', 'r']) {
      await eye.focus();
      await page.keyboard.down(key);
      await assertHeld(true);
      await page.keyboard.up(key);
      await assertHeld(false);
    }
    await right.focus();
    await page.keyboard.down('r');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await assertHeld(false);
    await page.keyboard.up('r');
    await eye.focus();
    await page.keyboard.down('r');
    await page.keyboard.press('ArrowRight');
    await assertHeld(false);
    await page.keyboard.up('r');
    await ready();
    assert.match((await snapshot())[1][0], /山与水 2 /);
    const tiles = page.locator('.comparison-tile');
    await tiles.nth(6).click();
    await ready();
    assert.match((await snapshot())[1][0], /山与水 6 /);
    assert.equal(await tiles.nth(6).getAttribute('aria-current'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.equal(await tiles.nth(7).evaluate(el => el === document.activeElement), true);
    await page.getByLabel('将候选图固定在左侧').click();
    await ready();
    assert.equal(await tiles.nth(7).isDisabled(), true);
    assert.equal(await tiles.first().getAttribute('aria-current'), 'true');
    await page.getByLabel('滑动对照').click();
    await page.waitForFunction(() => document.querySelector('.comparison-hold').disabled);
    await page.getByRole('slider').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('slider').getAttribute('aria-valuenow'), '52');
    await page.keyboard.down('r');
    await assertHeld(false);
    await page.keyboard.up('r');
    await page.getByLabel('滑动对照').click();
    await ready();
    await screenshot('comparison');
    // A pending original should show only its own thumbnail, even when
    // interrupted by a later selection. Intercept in memory without any I/O.
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route('https://localhost.invalid/slow.png', async route => {
      await delayed;
      await route.abort();
    });
    await mount(5, true, false, 2);
    await ready();
    await page.waitForFunction(() => document.querySelectorAll('.comparison-tile img')[2].naturalWidth);
    await tiles.nth(2).click();
    const bridge = right.locator('.comparison-loading-preview');
    await bridge.waitFor();
    assert.equal(await bridge.getAttribute('src'), await tiles.nth(2).locator('img').getAttribute('src'));
    await tiles.nth(3).click();
    release();
    await ready();
    assert.equal(await bridge.count(), 0);
    assert.match((await snapshot())[1][0], /山与水 3 /);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 580 });
    await mount(80, true);
    await ready();
    await page.locator('.comparison-colors').first().waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelector('.comparison-rail').scrollLeft > 0);
    assert.equal(await tiles.nth(79).getAttribute('aria-current'), 'true');
    assert.equal(await page.locator('.comparison-image').count(), 2);
    assert.equal(await page.locator('.comparison-image').last().evaluate(el => getComputedStyle(el).animationName), 'none');
    assert(await page.locator('.comparison-tile img[src]').count() < 50);
    assert.equal(await page.locator('.image-comparison').evaluate(el => el.scrollWidth === el.clientWidth), true);
    await screenshot('narrow');
    await page.locator('.comparison-rail').hover();
    const left = await page.locator('.comparison-rail').evaluate(el => el.scrollLeft);
    await page.mouse.wheel(0, -220);
    await page.waitForFunction(value => document.querySelector('.comparison-rail').scrollLeft < value, left);
    await mount(2, false);
    await ready();
    await page.keyboard.down('r');
    await assertHeld(true);
    await page.evaluate(() => window.comparison.dispose());
    await page.keyboard.up('r');
    assert.equal(await page.locator('.comparison-reference').count(), 0);
    await mount(3, false);
    assert.equal(await eye.count(), 0);
    await mount(2, true, true);
    assert.equal(await eye.isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log('PASS comparison hold, R/Space/Enter, pointer cancellation, blur, zoom, rail, swap, wipe, narrow, reduced motion, unavailable and dispose');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
