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
    const show = page.locator('.jc-show');
    const snapshot = () => page.evaluate(() => JSON.stringify([Array.from(selectionStash),selectedId,searchInput.value,scrollingGallery.scrollTop,window.writes]));
    const prior = await snapshot();
    await tray.locator('.pick-present').click();
    await show.waitFor();
    const index = show.locator('.show-index');
    assert.equal(await index.innerText(),'1 / 2');
    await page.keyboard.press('ArrowRight');
    assert.equal(await index.innerText(),'2 / 2');
    await page.keyboard.press('c');
    assert.equal(await index.innerText(),'1–2 / 2');
    assert.equal(await show.locator('.show-pane').count(),2);
    assert.doesNotMatch(await show.innerText(),/海浪|C:|测试|私密/);
    await page.keyboard.press('z');
    assert.equal(await show.locator('.show-zoom').getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
    await show.waitFor({state:'detached'});
    assert.equal(await snapshot(),prior);
    assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('pick-present')),true);
    await tray.locator('.pick-board').click();
    await page.locator('.board-create').click();const board = page.locator('.board-present');
    await board.waitFor();
    const before = await page.evaluate(()=>JSON.stringify(localStorage));
    await board.click();
    await show.waitFor();
    await page.keyboard.press('p');
    assert.equal(await show.locator('.show-play').getAttribute('aria-pressed'),'true');
    await page.waitForFunction(()=>document.querySelector('.show-index').textContent==='2 / 2',{},{timeout:7000});
    await show.locator('.show-exit').click();
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),before);
    await page.locator('.board-dismiss').click();
    await page.evaluate(()=>{
      const still = async () => {
        const image=new Image();
        image.src="./icon.png";
        await image.decode();return image;
      };
      presentSelection({ items:[{asset:{available:true}},{asset:null},{asset:{kind:'video',available:false}}],
          button:makeIconAction, still, source:()=>'' });
    });
    await show.locator('img').waitFor();
    await page.keyboard.press('ArrowRight');
    await show.getByText('此素材暂不可用').waitFor();
    await page.keyboard.press('End');
    await show.getByText('仅预览图').waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    console.log('PASS read-only tray & board · order, pair, privacy, return, focus, playback, offline fallback');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
