// Render the shipping inspector. Force the thumbnail and original to finish
// independently, including a late original after the next selection.
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');

(async () => {
  const app = pathToFileURL(path.join(process.env.U || path.join(__dirname,'../ui'),'index.html')).href;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, headless:true});
  const errors = [];
  let phase, unlock;
  const held = new Promise(resolve => { unlock = resolve; });
  try {
    const page = await browser.newPage({
      viewport:{width:1440,height:1000}, deviceScaleFactor:1.25, reducedMotion:'no-preference', bypassCSP:true
    });
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, async route => {
      const u = new URL(route.request().url());
      if (u.host !== 'qa.invalid') return route.abort();
      const id = +u.pathname.at(-1);
      if (!u.pathname.includes('/palette-image/')) {
        if (id === 3 && phase && u.pathname.includes('/original/')) await held;
        if (id === 4 && phase === 'wait') await held;
        if (id === 5 && phase === 'bad') return route.abort();
      }
      const color = ['','#202020','#e0e0e0','#808080','#505050','#808080'][id];
      await route.fulfill({headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'},
        contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="100%" height="100%" fill="'+color+'"/></svg>'});
    });
    await page.addInitScript(() => {
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
      Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(url) {
        const key=window.cold && /[345]$/.test(new URL(url,location.href).pathname) ? "&cold=1" : "";
        src.set.call(this,String(url).replace('jiancang://','https://qa.invalid/') + key);
      }});
      const current = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'currentSrc');
      Object.defineProperty(HTMLImageElement.prototype,'currentSrc',{...current,get() {
        return current.get.call(this).replace('https://qa.invalid/','jiancang://');
      }});
      const assets = [1,2,3,4,5].map(i => ({
        id:String(i).padStart(64,'0'), name:'素材 '+i, kind:'image', extension:'png',
        available:true, thumbnailAvailable:true, collectionIds:[], tags:i===2 ? Array.from({length:14},(_,j)=>'标签'+j) : [], width:200, height:200,
        note:i===2 ? "详细的拍摄说明与调整记录。".repeat(12) : "备注", byteCount:i*5200, createdAt:1710000000000+i
      }));
      const library = {kind:'local',directoryName:'QA',collections:[],assets};
      const state = {libraries:[{id:'qa',kind:'local',root:'C:/QA',available:true}],catalogs:[{libraryId:'qa',library,revision:1}],library};
      window.jiancang = new Proxy({windowsCaption:true,getState:async()=>state},
        {get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
      window.pick = (n,evict) => {
        const card = document.querySelector('#asset-grid [data-asset-id$="'+n+'"].asset-card');
        window.cold = evict;
        if (evict) card.querySelector('.asset-picture img')?.remove();
        card.click();
      };
    });
    await page.goto(app);
    await page.locator('.asset-card').first().waitFor();
    if (!await page.locator('#preview-panel').isVisible()) await page.locator('#toggle-inspector').click();
    const pane = page.locator('#preview-panel');
    const stage = pane.locator('.preview-stage');
    const pick = (n,evict=false) => page.evaluate(([n,e])=>pick(n,e),[n,evict]);
    const original = n => stage.locator('img[data-preview-photo-id$="'+n+'"][data-preview-original=true]').waitFor();
    await pick(1);
    await original(1);
    await page.waitForTimeout(300);
    const transition = async n=>pane.evaluate((panel,n)=>{
      pick(n);
      const stage=panel.querySelector('.preview-stage');
      const timings=panel.getAnimations({subtree:true}).map(a=>[a.effect.target.id,a.effect.getTiming().duration]);
      return {
        title:panel.querySelector('#inspector-name').value ?? panel.querySelector('#inspector-name').textContent,
        count:panel.querySelectorAll('#inspector-name').length,
        cue:!!panel.querySelector('.detail-outgoing-photo'),
        seed:stage.querySelector('[data-preview-photo-id]')?.dataset.previewPhotoId.at(-1),
        reading:stage.textContent,
        fields:timings.filter(([id])=>id==='inspector-name').length
      };
    },n);
    const switched = await transition(2);
    assert.equal(switched.title,'素材 2');
    assert.equal(switched.count,1);
    assert.equal(switched.reading,'');
    assert.equal(switched.seed,'2');
    assert.ok(switched.cue && switched.fields>0,JSON.stringify(switched));
    await original(2);
    phase='thumb';
    await pick(3,true);
    await stage.locator('img[data-preview-photo-id$="3"]:not([data-preview-original])').waitFor();
    assert.equal(await stage.textContent(),'');
    assert.equal(await stage.getAttribute('aria-busy'),null);
    phase='wait';
    await pick(4,true);
    await stage.locator('..').locator('.preview-stage[aria-busy=true]').waitFor({state:'attached',timeout:3000});
    assert.equal(await stage.textContent(),'');
    assert.equal(await pane.locator('.detail-outgoing-photo').count(),0);
    await pick(1);
    await original(1);
    unlock();
    await page.waitForTimeout(350);
    assert.equal(await stage.locator('[data-preview-photo-id]').count(),1);
    assert.ok((await stage.locator('img').getAttribute('data-preview-photo-id')).endsWith('1'));
    assert.equal(await pane.locator('.detail-outgoing-photo,.inspector-photo-underlay').count(),0);
    phase='bad';
    await pick(5,true);
    await stage.getByText(/暂时无法预览/).first().waitFor();
    assert.equal(await stage.getAttribute('aria-busy'),null);
    assert.equal(await pane.locator('.detail-outgoing-photo').count(),0);
    await page.emulateMedia({reducedMotion:'reduce'});
    await pick(1);
    await original(1);
    const instant = await transition(2);
    assert.equal(instant.fields,0);
    assert.equal(instant.cue,false);
    await original(2);
    assert.deepEqual(errors,[]);
    console.log('PASS preview seed, changed fields, thumbnail first, delayed read, superseded original, error fallback, reduced motion');
  } finally {
    unlock();
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
