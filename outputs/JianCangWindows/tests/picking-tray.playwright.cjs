// Offline renderer test with an isolated read-only library. No filesystem IPC.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true });
  try {
    const page = await browser.newPage({viewport:{width:1320,height:840}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const library = {kind:'local', directoryName:'测试', collections:[], assets:Array.from({length:8}, (_, i) => ({
        id:String(i).padStart(64,'0'), name:'海浪'+i, tags:[], collectionIds:[], kind:'image', width:300, height:200,
        extension:'png', byteCount:1500, available:true, thumbnailAvailable:true, trashed:i===7
      }))};
      const state = { libraries:[{id:'test',kind:'local',root:'C:/test',available:true}], catalogs:[{libraryId:'test',library,revision:1}], library };
      // Never launch a native file transfer; keep the in-app drag alive through mouseup.
      window.jiancang = new Proxy({
        windowsCaption:true, getState:async () => state, prepareDrag:() => new Promise(() => {}),
        startDrag:() => { throw new Error('Unexpected native handoff'); }
      }, {get:(obj,key) => key in obj ? obj[key] : async () => ({ok:false})});
    });
    await page.goto(pathToFileURL(path.resolve(__dirname,'../ui/index.html')).href);
    const tray = page.locator('.picking-tray');
    const grid = page.locator('#asset-grid');
    const mark = async index => {
      const card = grid.locator('.asset-card').nth(index);
      await card.hover();
      await card.locator('.pick-mark').click();
    };
    await grid.locator('.pick-mark').first().waitFor();
    assert.equal(await grid.locator('.pick-mark').count(), 7);
    const origin = await grid.boundingBox();
    await mark(0);
    await tray.waitFor();
    assert.equal(await tray.locator('.pick-number').innerText(), '1');
    assert.equal(await tray.locator('.pick-compare').isDisabled(), true);
    assert.deepEqual(await grid.boundingBox(), origin);
    await page.fill('#search-input', '不存在');
    await page.waitForFunction(() => !document.querySelector('.asset-card'));
    assert.equal(await tray.locator('.pick-number').innerText(), '1');
    await page.fill('#search-input', '');
    await grid.locator('.pick-mark').first().waitFor();
    await mark(1);
    assert.equal(await tray.locator('.pick-compare').isEnabled(), true);
    await tray.locator('.pick-close').click();
    await tray.waitFor({state:'hidden'});
    const card = grid.locator('.asset-card').nth(2);
    const box = await card.boundingBox();
    await page.mouse.move(box.x + 30,box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 55,box.y + 60,{steps:4});
    await tray.waitFor();
    const drop = await tray.boundingBox();
    await page.mouse.move(drop.x + drop.width / 2,drop.y + 16,{steps:8});
    await page.mouse.up();
    assert.equal(await tray.locator('.pick-number').innerText(), '3');
    for (const i of [3, 4]) await mark(i);
    await tray.locator('.pick-compare').click();
    const titles = page.locator('.comparison-name');
    const pinned = await titles.first().innerText();
    const choices = new Set();
    for (let i = 0; i < 8; ++i) {
      await page.keyboard.press('ArrowRight');
      assert.equal(await titles.count(), 2);
      assert.equal(await titles.first().innerText(), pinned);
      choices.add(await titles.last().innerText());
    }
    assert.equal(choices.size, 4);
    assert(!choices.has(pinned));
    const replacement = await titles.last().innerText();
    await page.getByLabel('将候选图固定在左侧').click();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await titles.first().innerText(), replacement);
    await page.keyboard.press('Escape');
    for (const i of [3, 4]) await mark(i);
    await tray.locator('.pick-tile').nth(1).click();
    assert.equal(await tray.locator('.pick-number').innerText(), '2');
    await tray.locator('.pick-compare').click();
    await page.locator('#compare-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('.gallery-options .pick-trigger').click();
    assert.equal(await tray.locator('.pick-number').innerText(), '2');
    await grid.locator('.asset-card').nth(3).dblclick();
    await page.locator('.viewer-direct .pick-viewer').click();
    assert.equal(await tray.locator('.pick-number').innerText(), '3');
    await page.locator('.viewer-direct .pick-viewer').click();
    assert.equal(await tray.locator('.pick-number').innerText(), '2');
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('jiancang.project-boards.v1')));
    await tray.locator('.pick-board').click();
    assert.equal(await saved(), null);
    await page.locator('.board-create').click();
    const purpose = page.locator('.board-purpose').first();
    const note = page.locator('.board-note').first();
    await note.fill('原备注'.repeat(160));
    await purpose.selectOption('构图');
    assert.equal(await purpose.inputValue(), '');
    assert.equal((await saved()).boards[0].entries[0].note, '原备注'.repeat(160));
    await note.fill('前景留白 ☀️');
    await purpose.selectOption('光线');
    assert.equal((await saved()).boards[0].entries[0].note, '【光线】 前景留白 ☀️');
    await purpose.selectOption('');
    assert.equal((await saved()).boards[0].entries[0].note, '前景留白 ☀️');
    await purpose.selectOption('构图');
    const first = await saved();
    assert.equal(first.boards[0].entries.length, 2);
    await page.locator('.board-dismiss').click();
    await tray.locator('.pick-board').click();
    assert.deepEqual(await saved(), first);
    await page.locator('.board-create').click();
    const second = await saved();
    assert.equal(second.boards.length, 2);
    assert.deepEqual(second.boards[1], first.boards[0]);
    await page.locator('.board-dismiss').click();
    await page.setViewportSize({width:780,height:720});
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => {
      const toolbar = document.querySelector('.viewer-toolbar');
      const owner = document.querySelector('#browser').getBoundingClientRect();
      const tray = document.querySelector('.picking-tray').getBoundingClientRect();
      return tray.left>=owner.left && tray.right<=owner.right && toolbar.offsetWidth<=owner.width+1;
    }), true);
    assert.deepEqual(errors, []);
    console.log('PASS picking tray · click, search, drag, remove, compare, reload, viewer');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
