// Offline renderer test with isolated in-memory catalogs. No filesystem IPC.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true });
  try {
    const page = await browser.newPage({viewport:{width:1320,height:840}, deviceScaleFactor:Number(process.env.DPR||1)});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const library = {kind:'local', directoryName:'测试', collections:[], assets:Array.from({length:localStorage.getItem('tray-test-large') ? 19 : 8}, (_, i) => ({
        id:String(i).padStart(64,'0'), name:'海浪'+i, tags:[], collectionIds:[], kind:'image', width:300, height:200,
        extension:'png', byteCount:1500, available:true, thumbnailAvailable:true, trashed:i===7
      }))};
      const large = localStorage.getItem('tray-test-large');
      if (large) {
        library.collections.push({id:'work',name:'拍摄记录',parentId:null});
        library.assets[0].collectionIds = ['work'];
      }
      window.writes = [];
      const state = { libraries:[{id:'test',kind:'local',root:'C:/test',available:true}], catalogs:[{libraryId:'test',library,revision:1}], library };
      // Never launch a native file transfer; keep the in-app drag alive through mouseup.
      window.jiancang = new Proxy({
        windowsCaption:true, getState:async () => state, prepareDrag:() => new Promise(() => {}),
        startDrag:() => { throw new Error('Unexpected native handoff'); },
        mutateLocalLibrary:async (id, command) => {
          window.writes.push([id,command]);
          if (id !== 'test') return {ok:false};
          if (command.action === 'undo') return {ok:command.revision === '16',state};
          const next = structuredClone(state);
          next.catalogs[0].revision = 16;
          for (const asset of next.library.assets) {
            if (command.ids.includes(asset.id)) asset.collectionIds = ['work'];
          }
          return {ok:true, journalID:'journal-entry',revision:'16', count:command.ids.length, state:next};
        }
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
    await tray.locator('.pick-preview').waitFor();
    assert.equal(await tray.locator('.pick-number').innerText(), '3');
    await page.keyboard.press('Escape');
    await tray.locator('.pick-preview').waitFor({state:'hidden'});
    await tray.locator('.pick-slot').nth(1).hover();
    await tray.locator('.pick-remove').nth(1).click();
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
    // A larger library exercises the whole strip, including unavailable IDs.
    await page.setViewportSize({width:1430,height:940});
    await page.evaluate(() => {
      localStorage.removeItem('jiancang.selection-stash.v1');
      localStorage.setItem('tray-test-large', '1');
    });
    await page.reload();
    await grid.locator('.pick-mark').first().waitFor();
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('jiancang.selection-stash.v1')));
    const tiles = tray.locator('.pick-tile');
    const strip = tray.locator('.pick-list');
    for (let i = 0; i < 12; ++i) await mark(i);
    assert.equal(await tiles.count(), 8);
    await tray.locator('.pick-expand').click();
    await page.waitForTimeout(240);
    assert.equal((await read()).length, 12);
    assert.equal(await strip.evaluate(el => el.scrollWidth), 12 * 48);
    const before = await read();
    const drag = async (from, to, cancel = false) => {
      const a = await tiles.nth(from).boundingBox();
      const b = await tiles.nth(to).boundingBox();
      await page.mouse.move(a.x + 18,a.y + 20);
      await page.mouse.down();
      await page.mouse.move(b.x + 18,b.y + 20,{steps:4});
      assert.equal(await page.locator('.pick-ghost').count(), 1);
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal(await page.locator('.pick-ghost').count(), 0);
      assert.equal(await tray.locator('.pick-preview').isVisible(), false);
    };
    const after = before.slice();
    const trials = Math.max(1, Number(process.env.PICK_REPEATS || 1));
    for (let trial = 0; trial < trials; ++trial) {
      const from = trial % 2 ? 1 : 4;
      const to = trial % 2 ? 4 : 1;
      await drag(from, to, true);
      assert.deepEqual(await read(), after);
      await drag(from, to);
      after.splice(to, 0, after.splice(from, 1)[0]);
      assert.deepEqual(await read(), after);
      await page.waitForTimeout(185);
    }
    if (trials % 2 === 0) {
      await drag(4, 1);
      after.splice(1, 0, after.splice(4, 1)[0]);
      await page.waitForTimeout(185);
    }
    console.log('DPR',process.env.DPR || 1,'cancel + immediate re-drag',trials,'pairs');
    await tray.locator('.pick-slot').nth(2).hover();
    await tray.locator('.pick-remove').nth(2).click();
    assert.equal((await read()).length, 11);
    await tray.locator('.pick-undo').click();
    assert.deepEqual(await read(), after);
    await tiles.nth(1).focus();
    await page.keyboard.press('Alt+ArrowRight');
    assert.equal((await read())[2], before[4]);
    await page.keyboard.press('Alt+ArrowLeft');
    assert.deepEqual(await read(), after);
    await page.keyboard.press('Delete');
    assert.equal((await read()).length, 11);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await read(), after);
    await page.fill('#search-input', '不存在');
    await page.waitForFunction(() => !document.querySelector('.asset-card'));
    await tiles.nth(1).click();
    assert.match(await tray.locator('.pick-caption').innerText(), /海浪4/);
    await tray.locator('.pick-later').click();
    assert.equal((await read())[2], before[4]);
    await tray.locator('.pick-earlier').click();
    await page.keyboard.press('Escape');
    assert.deepEqual(await read(), after);
    assert.equal(await page.locator('#search-input').inputValue(), '不存在');
    await page.fill('#search-input', '');
    await grid.locator('.pick-mark').first().waitFor();
    await tray.locator('.pick-compare').click();
    assert.equal(await titles.first().innerText(), '海浪0');
    assert.equal(await titles.last().innerText(), '海浪4');
    await page.keyboard.press('Escape');
    await tray.locator('.pick-board').click();
    await page.locator('.board-create').click();
    assert.deepEqual((await saved()).boards[0].entries.map(item => 'test:' + item.id), after);
    await page.locator('.board-dismiss').click();
    const choose = tray.locator('.pick-choose');
    await tray.locator('.pick-folder').click();
    await choose.fill('不匹配的路径');
    await choose.press('Enter');
    assert.equal(await choose.isVisible(),true);
    await choose.press('Escape');
    assert.ok(await choose.evaluate(el => el.parentElement.closest('.pick-destinations').inert));
    await choose.waitFor({state:'hidden',timeout:1500});
    assert.equal(await choose.isVisible(),false);
    await tray.locator('.pick-folder').click();
    await choose.fill('拍摄');
    await choose.press('Enter');
    await tray.getByLabel('撤销加入集合').click();
    const writes = await page.evaluate(() => window.writes);
    assert.deepEqual(writes, [
      ['test', {action:'edit',ids:after.slice(1).map(id => id.slice(5)),addCollectionIds:['work']}],
      ['test', {action:'undo',revision:'16'}]
    ]);
    assert.deepEqual(await read(), after);
    await page.setViewportSize({width:880,height:940});
    await page.waitForTimeout(300);
    await strip.evaluate(el => { el.scrollLeft = 90; });
    const left = await strip.evaluate(el => el.scrollLeft);
    assert(left > 0);
    await mark(12);
    assert.equal(await strip.evaluate(el => el.scrollLeft), left);
    await page.emulateMedia({reducedMotion:'reduce'});
    await tiles.first().focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('Alt+ArrowRight');
    assert.equal((await read())[1], after[0]);
    assert.equal(await tray.evaluate(el => el.getAnimations({subtree:true}).length), 0);
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) {
        if (k === 'jiancang.selection-stash.v1') throw Error('Quota');
        return set.call(this,k,v);
      };
    });
    const untouched = await read();
    await page.keyboard.press('Delete');
    assert.deepEqual(await read(), untouched);
    assert.equal(await tray.locator('.pick-number').innerText(), '13');
    assert.equal(await tray.locator('.pick-undo').isVisible(), false);
    // A long queue must not create a thumbnail per off-screen asset.
    await page.reload();
    await page.evaluate(() => {
      localStorage.setItem('jiancang.selection-stash.v1',JSON.stringify(Array.from({length:2000},(_,i) =>
        'test:' + String(i).padStart(64, '0'))));
    });
    await page.reload();
    await page.locator('.gallery-options .pick-trigger').click();
    await tray.locator('.pick-expand').click();
    assert.equal(await strip.evaluate(el => el.scrollWidth), 2000 * 48);
    assert(await tiles.count() < 24);
    await tiles.first().focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.match(await tray.locator('.pick-caption').innerText(), /2000 \/ 2000.*当前库不可用/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await tray.locator('.pick-all').click();
    await page.locator('#clear-selection-stash').click();
    await page.keyboard.press('Escape');
    assert.equal((await read()).length,2000);
    await page.locator('#clear-selection-stash').click();
    await page.locator('.pick-confirm .primary-button').click();
    assert.equal((await read()).length,0);
    await tray.locator('.pick-undo').click();
    assert.equal((await read()).length,2000);
    assert.deepEqual(errors, []);
    console.log('PASS picks · preview, reorder, undo, compare, board, collection journal, reduced motion, 2k virtual strip');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
