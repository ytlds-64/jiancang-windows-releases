// Run in an isolated browser. No library, network or production profile required.
'use strict';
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
  await page.locator('.asset-card').first().dblclick();
  await page.locator('#viewer-media .viewer-image').first().waitFor();
  await page.waitForTimeout(460);
  const read = () => page.evaluate(()=>{
    const f=document.querySelector('#a2-film');
    const view=document.querySelector('#viewer-viewport').getBoundingClientRect();
    const r=document.querySelector('#viewer-media .viewer-image').getBoundingClientRect();
    const btn=document.querySelector('.viewer-direct .pick-trigger');
    const a=btn.getBoundingClientRect(), b=btn.querySelector('svg').getBoundingClientRect();
    return {
      shown:!f.hidden, inert:f.inert, frames:f.querySelectorAll('.a2-frame').length,
      top:f.getBoundingClientRect().top, pressed:document.querySelector('#a2-film-toggle').ariaPressed,
      height:r.height, y:r.top+r.height/2, center:view.top+view.height/2,
      dx:a.left+a.width/2-b.left-b.width/2,dy:a.top+a.height/2-b.top-b.height/2,
      animations:f.getAnimations().length
    };
  });
  const settle = async () => {
    await page.waitForFunction(()=>document.querySelector('#a2-film').getAnimations().length===0);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    return read();
  };
  const toggle = () => page.evaluate(()=>document.querySelector('#a2-film-toggle').click());
  const sample = async portion => {
    await page.evaluate(async portion=>{
      const a=document.querySelector('#a2-film').getAnimations()[0];
      if (!a || !a.effect.getTiming().easing.startsWith('cubic-bezier')) throw Error('missing film curve');
      a.pause();
      a.currentTime=portion*a.effect.getTiming().duration;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    },portion);
    return read();
  };
  const resume = () => page.evaluate(()=>document.querySelector('#a2-film').getAnimations()[0].play());
  const start=await read();
  assert.ok(start.frames && Math.abs(start.dx)<.51 && Math.abs(start.dy)<.51,JSON.stringify(start));
  await page.locator('.viewer-direct .pick-viewer').click();
  await page.waitForTimeout(310);
  const added=await read();
  assert.ok(Math.abs(added.dx)<.51 && Math.abs(added.dy)<.51);
  await page.locator('.viewer-direct .pick-badge').filter({hasText:'1'}).waitFor();
  await page.mouse.move(1,1);
  await toggle();
  if (reducedMotion==='reduce') {
    assert.equal((await read()).animations,0);
    assert.equal((await read()).shown,false);
    await page.keyboard.press('t');
    assert.equal((await read()).animations,0);
    assert.ok((await settle()).shown);
  } else {
    const c1=await sample(.25), c2=await sample(.62);
    assert.ok(c1.frames && c1.inert && c1.pressed==='false');
    assert.ok(start.top<c1.top && c1.top<c2.top && start.y<c1.y && c1.y<c2.y);
    assert.ok(start.height<c1.height && c1.height<c2.height && Math.abs(c2.y-c2.center)<1);
    await resume();
    const closed=await settle();
    assert.ok(!closed.shown && !closed.frames && closed.y>c2.y);
    await page.keyboard.press('t');
    const open=await sample(.28);
    assert.ok(open.shown && !open.inert && open.y>start.y && open.y<closed.y && open.frames);
    await toggle();
    const reverse=await sample(0);
    assert.ok(Math.abs(reverse.y-open.y)<1.1 && Math.abs(reverse.height-open.height)<1.1);
    await toggle();
    const end=await settle();
    assert.ok(end.shown && end.frames && Math.abs(end.y-start.y)<1 && Math.abs(end.height-start.height)<1);
    await page.evaluate(()=>document.querySelector('#viewer-actual').click());
    await page.waitForTimeout(270);
    const zoom=await read();
    await toggle();
    const halfway=await sample(.45);
    assert.ok(zoom.height>start.height && Math.abs(zoom.height-halfway.height)<1 && halfway.y>zoom.y);
    await page.emulateMedia({reducedMotion:'reduce'});
    const interrupted=await settle();
    assert.ok(!interrupted.shown && !interrupted.frames);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await toggle();
    await page.keyboard.press('Escape');
    await page.locator('#viewer').waitFor({state:'hidden'});
    await page.locator('.asset-card').last().dblclick();
    await page.locator('#a2-film .a2-frame[aria-pressed=true]').waitFor();
    assert.ok((await settle()).shown);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS film',deviceScaleFactor,reducedMotion,'icon offsets',start.dx,added.dx);
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  try {
    for(const dpr of [1,1.25,1.5,2]) await check(browser,dpr,'no-preference');
    await check(browser,1.5,'reduce');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
