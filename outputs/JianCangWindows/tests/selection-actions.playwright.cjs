'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  try {
  const page=await browser.newPage({viewport:{width:1260,height:820},bypassCSP:true});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.setDefaultTimeout(4500);
  await page.addInitScript(processWide => {
    const library = {kind:'local',directoryName:'预览',collections:[],assets:[1,2,3].map(n=>({
      id:String(n).padStart(64,'0'), name:'素材原图'.repeat(20)+'-0'+n+'.png', kind:'image', available:true, extension:'png',
      width:processWide?2400:1080,height:processWide?780:1620,thumbnailAvailable:true,byteCount:24000,collectionIds:[],tags:[]
    }))};
    const state = {libraries:[{id:'qa',kind:'local',root:'C:/QA',available:true}],catalogs:[{libraryId:'qa',library,revision:1}],library};
    window.jiancang = new Proxy({windowsCaption:true,copyVisualColor:async hex=>{window.copied=hex;return {ok:true}},getState:async()=>state},
      {get:(o,k)=>k in o ? o[k] : async()=>({ok:false})});
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
    const current = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'currentSrc');
    Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(url) {
      src.set.call(this,String(url).replace('jiancang://','https://qa.invalid/'));
    }});
    Object.defineProperty(HTMLImageElement.prototype,'currentSrc',{...current,get() {
      return current.get.call(this).replace('https://qa.invalid/','jiancang://');
    }});
  },!!process.env.WIDE);
  await page.route(/^https?:/,r=>r.request().url().startsWith('https://qa.invalid/') ? r.fulfill({
    headers:{'Access-Control-Allow-Origin':'*'},contentType:'image/svg+xml',
    body:process.env.WIDE?'<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="780"><rect height="780" width="2400" fill="#21789a"/></svg>':'<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1620"><rect height="1620" width="1080" fill="#21789a"/></svg>'
  }) : r.abort());
  const root = process.env.U || path.resolve(__dirname,'../ui');
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  const card=page.locator('.asset-card').first();
  await card.click();

  const show=async()=>{
    await page.keyboard.press('Control+k');
    const menu=page.locator('.tauri-menu-layer:popover-open').getByRole('menu',{name:'快捷操作'});
    await menu.waitFor();
    return menu.getByRole('menuitem');
  };
  let items=await show();
  assert.equal(await items.first().innerText(),'查找相似图片');
  await items.filter({hasText:'复制主色'}).click();
  await page.waitForFunction(()=>window.copied);
  assert.match(await page.evaluate(()=>window.copied),/^#[0-9A-F]{6}$/);
  await card.dblclick();
  await page.locator('#a2-viewer-name').waitFor();
  assert.match(await page.locator('#a2-viewer-name span:last-child').innerText(),/-0[123]\.png$/);
  items=await show();
  assert.ok(await items.count()>=2);
  await page.keyboard.press('Escape');
  await page.locator('#a2-viewer-name').waitFor();
  await page.keyboard.press('Escape');
  await card.waitFor();
  await page.waitForFunction(()=>!viewer);
  const select=n=>page.evaluate(n=>{
    const group=visibleAssets.slice(0,n);
    applyAssetSelection(new Set(group.map(a=>a.id)),group[0].id);
  },n);
  await select(2);
  items=await show();
  assert.equal(await items.first().innerText(),'对照');
  await page.keyboard.press('Enter');
  await page.locator('.comparison-stage').first().waitFor();
  await page.keyboard.press('Escape');
  await select(3);
  items=await show();
  assert.ok((await items.allTextContents()).includes('按选择顺序演示'));
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
  console.log('PASS quick actions / primary HEX / title suffix / compare / selection / Esc');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
