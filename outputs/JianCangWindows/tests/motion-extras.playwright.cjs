// Run in an isolated browser. No library, network or production profile required.
'use strict';
// Set MOTION_QA to an existing output directory for frame logs. WIDE=1 tests panoramic media.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function check(browser, deviceScaleFactor, reducedMotion) {
  const page = await browser.newPage({
    viewport:{width:1360,height:840}, deviceScaleFactor, reducedMotion, bypassCSP:true
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.addInitScript(() => {
    const library = {kind:'local',directoryName:'预览',collections:[],assets:[1,2].map(n=>({
      id:String(n).padStart(64,'0'), name:'画面 '+n, kind:'image', available:true, extension:'png',
      width:1080,height:1620,thumbnailAvailable:true,byteCount:24000,collectionIds:[],tags:[]
    }))};
    const state = {libraries:[{id:'qa',kind:'local',root:'C:/QA',available:true}],catalogs:[{libraryId:'qa',library,revision:1}],library};
    window.jiancang = new Proxy({windowsCaption:true,getState:async()=>state},
      {get:(o,k)=>k in o ? o[k] : async()=>({ok:false})});
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
    const current = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'currentSrc');
    Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(url) {
      src.set.call(this,String(url).replace('jiancang://','https://qa.invalid/'));
    }});
    Object.defineProperty(HTMLImageElement.prototype,'currentSrc',{...current,get() {
      return current.get.call(this).replace('https://qa.invalid/','jiancang://');
    }});
  });
  await page.route(/^https?:/,r=>r.request().url().startsWith('https://qa.invalid/') ? r.fulfill({
    headers:{'Access-Control-Allow-Origin':'*'},contentType:'image/svg+xml',
    body:'<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1620"><rect height="1620" width="1080" fill="#21789a"/></svg>'
  }) : r.abort());
  const root = process.env.U || path.resolve(__dirname,'../ui');
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  const motion = reducedMotion === 'no-preference';
  const card = page.locator('.asset-card').first();
  await card.click(); await page.waitForTimeout(220);
  const galleryBar = async()=>page.evaluate(()=>document.querySelector('.gallery-toolbar').getBoundingClientRect().top);
  const y=await galleryBar();
  const toggle=async close=>page.evaluate(close=>{
    const tab=document.querySelector('#workspace-tabs');
    if(close) tab.querySelector('.desk-tab-close')?.click();
    else document.querySelector('#desktop-new-tab').click();
    const toolbar=document.querySelector('.gallery-toolbar');
    const moves=toolbar.getAnimations().filter(a=>a.effect.getTiming().duration===195);
    return {count:tab.querySelectorAll('.desk-tab').length,hidden:tab.hidden,top:toolbar.getBoundingClientRect().top, moves:moves.length};
  },close);
  const incoming=await toggle(false);
  await page.waitForTimeout(300);
  const y2=await galleryBar();const outgoing=await toggle(true);await page.waitForTimeout(300);
  const y3=await galleryBar();
  console.log(reducedMotion,'tabs',y,incoming,y2,outgoing,y3);
  assert.ok(y2>y && y===y3 && !incoming.hidden && outgoing.hidden);
  assert.equal(!!incoming.moves,motion);
  assert.equal(!!outgoing.moves,motion);
  await toggle(false);await toggle(true);await toggle(false);await page.waitForTimeout(340);
  assert.equal(await page.locator('#workspace-tabs:not([inert]) .desk-tab').count(),2);
  await toggle(true);await page.waitForTimeout(280);
  await page.evaluate(()=>{
    window.menu=window.jiancangAssetContextMenu.showMenu([{label:'选片',enabled:true,children:[{label:'操作',action:'pick',enabled:true}]}],{x:160,y:130},'菜单');
    document.querySelector('.tauri-context-menu button').focus();
  });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(195);
  const layer=page.locator('.tauri-menu-layer');
  assert.equal(await layer.locator('[role=menu]:not([hidden])').count(),2);
  await page.keyboard.press('Escape');
  const sub=await layer.evaluate(el=>el.lastChild.getAnimations().map(a=>a.transitionProperty));
  await page.waitForTimeout(195);
  await page.keyboard.press('Escape');
  const closed=await page.evaluate(()=>Array.from(document.querySelectorAll('.tauri-menu-layer')).map(el=>[el.inert,...el.getAnimations().map(a=>a.transitionProperty)]));
  console.log(reducedMotion,'menu',sub,closed);
  await page.waitForTimeout(250);
  assert.equal(await layer.count(),0);
  assert.equal(sub.includes('opacity'),motion);
  assert.equal(closed[0]?.includes('opacity')??false,motion);
  await page.evaluate(()=>{
    let counter=0;
    presentSelection({items:[0,1,2].map(i=>({asset:{available:true,n:i}})),button:makeIconAction,source:()=>'',
      still:async(entry,signal)=>{
        const image = new Image();
        image.src='./icon.png';
        await image.decode();image.dataset.n=entry.asset.n;
        if(entry.asset.n===1)await new Promise(r=>setTimeout(r,300));
        return image;
      }});
  });
  await page.locator('.show-pane img').waitFor();
  await page.waitForTimeout(210);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(130);
  assert.equal(await page.locator('.show-retiring img').count(),Number(motion));
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(470);
  assert.equal(await page.locator('.show-pane img').getAttribute('data-n'),'2');
  assert.equal(await page.locator('.show-retiring').count(),0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(230);
  assert.equal(await page.locator('.jc-show').count(),0);
  console.log(reducedMotion,'300ms decode, supersession, no stale deck', errors);
  assert.deepEqual(errors,[]);
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  try { for (const mode of ['no-preference','reduce']) await check(browser,1.5,mode) }
  finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1});
