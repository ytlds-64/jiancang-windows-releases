// Check the renderer with an isolated collection. No live links are opened.
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');

(async () => {
  const app = pathToFileURL(path.join(process.env.U || path.join(__dirname, '../ui'), 'index.html')).href;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1350,height:960}, deviceScaleFactor:1.25});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, route => route.abort());
    await page.addInitScript(() => {
      const assets = ['https://www.example.com/one','https://example.com/two?q=1',
        'https://another.example.com/three','file:///invalid',''].map((sourceURL,i) => ({
        id:String(i+1).padStart(64,'0'), name:['海岸 · 石滩','森林','海岸 · 灯塔','草原','空白'][i],
        sourceURL, kind:'image', extension:'png', available:true, thumbnailAvailable:false,
        collectionIds:[], tags:[], width:200, height:200, byteCount:5000, createdAt:1710000000000+i
      }));
      const library = {kind:'local',directoryName:'QA',collections:[],assets};
      const state = {libraries:[{id:'qa',kind:'local',root:'C:/QA',available:true}],
        catalogs:[{libraryId:'qa',library,revision:1}],library};
      window.jiancang = new Proxy({windowsCaption:true,getState:async()=>state},
        {get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
    });
    await page.goto(app);
    const card = n => page.locator('#asset-grid .asset-card[data-asset-id$="'+n+'"]');
    const site = page.locator('#preview-panel .inspector-site');
    const input = page.locator('#search-input');
    const check = async (ids, query) => {
      await page.waitForFunction(value => Array.from(document.querySelectorAll('#asset-grid .asset-card[data-asset-id]'),
        x=>x.dataset.assetId.slice(-1)).sort().join('') === value, ids);
      assert.equal(await input.inputValue(),query);
    };
    await check('12345','');
    for (const i of [4,5]) {
      await card(i).click();
      await page.locator('.inspector-source-url').first().waitFor({state:'attached'});
      assert.ok(!(await site.isVisible()));
    }
    for (const reducedMotion of ['no-preference','reduce']) {
      await page.emulateMedia({reducedMotion});
      await input.fill('海岸');
      await input.press('Enter');
      await check('13','海岸');
      await card(1).click();
      await page.getByRole('button',{name:'查找来自 example.com 的素材'}).waitFor();
      await site.press('Enter');
      await check('12','example.com');
      await page.getByRole('button',{name:'返回先前的浏览位置'}).waitFor();
      await card(2).click();
      assert.equal(await site.textContent(),'返回');
      if (reducedMotion === 'reduce') assert.equal(await site.evaluate(b => getComputedStyle(b).transitionDuration),'0s');
      if (process.env.SITE_PROOF) await page.locator('#preview-panel').screenshot({path:process.env.SITE_PROOF});
      await site.click();
      await check('13','海岸');
      assert.equal(await site.textContent(),'同站');
      assert.equal(await page.locator('#preview-panel').getAttribute('data-inspected-asset').then(s=>s.slice(-1)),'1');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS same-site, missing/invalid sources, exact host, query, selection, keyboard, reduced motion');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
