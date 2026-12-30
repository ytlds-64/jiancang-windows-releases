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
  await page.addInitScript(processWide => {
    const library = {kind:'local',directoryName:'预览',collections:[],assets:[1,2].map(n=>({
      id:String(n).padStart(64,'0'), name:'画面 '+n, kind:'image', available:true, extension:'png',
      width:processWide?2400:1080,height:processWide?780:1620,thumbnailAvailable:true,byteCount:24000,collectionIds:[],tags:[]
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
  },!!process.env.WIDE);
  await page.route(/^https?:/,r=>r.request().url().startsWith('https://qa.invalid/') ? r.fulfill({
    headers:{'Access-Control-Allow-Origin':'*'},contentType:'image/svg+xml',
    body:process.env.WIDE?'<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="780"><rect height="780" width="2400" fill="#21789a"/></svg>':'<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1620"><rect height="1620" width="1080" fill="#21789a"/></svg>'
  }) : r.abort());
  const root = process.env.U || path.resolve(__dirname,'../ui');
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  const card=page.locator('.asset-card').first();
  await card.click();
  await page.waitForFunction(()=>document.querySelector('.preview-stage img')?.naturalWidth);
  await page.waitForTimeout(350);
  await page.evaluate(()=>{
    const q=selector=>document.querySelector(selector);
    const round=n=>Math.round(n*1000)/1000;
    window.samples=[];
    window.snap=()=>{
      const view=q('#viewer'), bar=q('.viewer-toolbar'),film=q('#a2-film'),detail=q('.preview-stage'),
        editor=q('.inspector-editor'), pic=q('.preview-transition-layer canvas'),gallery=q('.gallery-toolbar');
      const present=!view.hidden && !film.hidden;
      const alpha=view.hidden?0:Number(getComputedStyle(view).opacity);
      const img=detail.querySelector('img');
      const box=img.getBoundingClientRect(), actualH=Math.min(box.height,box.width*img.naturalHeight/img.naturalWidth);
      return {
        previewCenter:round(box.top+box.height/2), painted:round(actualH),
        a:round(alpha*Number(getComputedStyle(bar).opacity)),
        b:round(detail.getBoundingClientRect().height),
        c:present?round(alpha*Number(getComputedStyle(film).opacity)):0,
        bar:round(bar.getBoundingClientRect().top),
        editor:round(editor?.getBoundingClientRect().top||0),
        bottom:present?round(film.getBoundingClientRect().top):0,
        asset:round(pic?.getBoundingClientRect().height||0),
        width:round(q('#preview-panel').getBoundingClientRect().width),
        gallery:round(gallery.getBoundingClientRect().height), motion:q('.browser').classList.contains('is-crossing'),
        active:document.activeElement.id||document.activeElement.className, hidden:view.hidden, inert:view.inert,
        cards:film.childElementCount?film.querySelectorAll('.a2-frame').length:0,
        ms:round(performance.now()-window.t0)
      };
    };
    window.record=()=>{window.t0=performance.now();window.samples=[]; const loop=()=>{
       window.samples.push(window.snap());
       if (performance.now()-window.t0<430) requestAnimationFrame(loop);
    }; loop()};
  });
  const sample=async(trigger)=>{
    await page.evaluate(()=>window.record());
    await trigger();
    await page.waitForFunction(()=>window.samples.at(-1).ms>=430);
    return page.evaluate(()=>window.samples);
  };
  const open=await sample(()=>card.dblclick());
  const close=await sample(()=>page.keyboard.press('Escape'));
  const before=open[0],after=open.at(-1);
  const count=(items,k)=>new Set(items.map(it=>it[k]).filter(n=>n>Math.min(before[k],after[k])+.001 && n<Math.max(before[k],after[k])-.001)).size;
  const summary=items=>['a','previewCenter','c','editor'].map(k=>count(items,k));
  const tag=(process.env.WIDE?'wide-':'')+(process.env.OLD?'old':'new')+'-'+deviceScaleFactor+'-'+reducedMotion;
  if (process.env.MOTION_QA) require('node:fs').writeFileSync(path.join(process.env.MOTION_QA,tag)+'.json',JSON.stringify({open,close},null,1));
  const normal=!process.env.OLD&&reducedMotion==='no-preference';
  console.log(tag, 'sampled intermediate positions [bar, inspector, film, fields]',summary(open),summary(close), 'height',before.b,after.b);
  assert.equal(after.a,1);assert.equal(after.c,1);assert.ok(before.b>after.b);
  assert.equal(close.at(-1).b,before.b);assert.equal(close.at(-1).hidden,true);
  assert.equal(close.at(-1).cards,0);
  assert.match(close.at(-1).active,/asset-card/);
  assert.equal(after.active,'viewer-viewport');
  for(const items of [open,close]) {
    assert.ok(items.every(it=>it.width===before.width));
    if (process.env.WIDE) assert.ok(items.every(it=>Math.abs(it.painted-before.painted)<.5));
    else if(normal) assert.ok(count(items,'painted')>=4);
    if(normal) assert.ok(summary(items).every(n=>n>=4));
    else if(reducedMotion==='reduce') assert.ok(summary(items).every(n=>!n));
  }
  if(!process.env.OLD) {
    await page.keyboard.press('Space');
    await page.waitForFunction(()=>document.body.classList.contains('in-viewer'));
    await page.waitForTimeout(370);
    await page.keyboard.press('t'); await page.waitForTimeout(380);
    assert.equal(await page.locator('#a2-film').isHidden(),true);
    await page.keyboard.press('Escape');await page.waitForTimeout(380);
    const hidden=await sample(()=>card.dblclick());
    assert.ok(hidden.every(it=>!it.cards && !it.c));
    await page.keyboard.press('t');await page.waitForTimeout(380);
    await page.keyboard.press('Escape');await page.waitForTimeout(380);
    if(normal) {
      // Freeze a real opening, then reverse twice within the same task.
      const frames=await page.evaluate(async()=>{
        function setFrame(t){
          const anims=document.getAnimations().filter(x=>x.effect.getTiming().duration===255);
          for(const anim of anims){anim.pause();anim.currentTime=t;}
          return snap();
        }
        function press(key,code) {
          const el=document.activeElement;
          for(const type of ['keydown','keyup']) el.dispatchEvent(new KeyboardEvent(type,{key,code,bubbles:true}));
        }
        document.querySelector('.asset-card').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
        const a=setFrame(57); press('Escape','Escape');const b=snap();
        for(const anim of document.getAnimations()) {
          if(anim.effect.getTiming().duration<256){anim.pause();anim.currentTime=35;}
        }
        const c=snap();
        document.querySelector('.asset-card').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
        const d=snap();
        for(const anim of document.getAnimations()) if(anim.playState==='paused') anim.play();
        return {a,b,c,d};
      });
      if (process.env.MOTION_QA) require('node:fs').writeFileSync(path.join(process.env.MOTION_QA,tag)+'-reverse.json',JSON.stringify(frames,null,1));
      assert.ok(frames.a.a>0 && frames.a.a<1);
      for (const [a,b] of [[frames.a,frames.b],[frames.c,frames.d]]) {
        for(const key of ['a','previewCenter','painted','c','editor','asset','bottom','bar']) {
          assert.ok(Math.abs(a[key]-b[key])<.55,key+' jump '+a[key]+'→'+b[key]);
        }
      }
      await page.waitForTimeout(440);
      assert.ok(await page.evaluate(()=>document.body.classList.contains('in-viewer')&&!document.querySelector('#viewer').inert));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(360);
      assert.equal(await page.locator('.is-crossing,.preview-transition-layer').count(),0);
    }
  }
  if (normal && deviceScaleFactor === 1 && !process.env.OLD) {
    // Do not regenerate Blink's broken-image shadow tree on discarded preload nodes.
    const release = await page.evaluate(() => {
      const done = new Image(), pending = new Image();
      Object.defineProperty(pending, 'complete', {value:false});
      const empty = warmPhotos.size === 0;
      const before = done.getAttribute('src');
      let removed = false;
      done.removeAttribute = () => { removed = true; };
      warmPhotos.set('ready', done);
      warmPhotos.set('pending', pending);
      for (const [url, image] of warmPhotos) retireWarmPhoto(url, image);
      return [empty, warmPhotos.size, !removed && done.getAttribute('src') === before,
              pending.getAttribute('src') === './icon.png'];
    });
    assert.deepEqual(release,[true,0,true,true]);
  }
  assert.deepEqual(errors,[]);
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  try {
    for (const dpr of process.env.WIDE?[1.5]:process.env.OLD?[1,1.5]:[1,1.25,1.5,2]) await check(browser,dpr,'no-preference');
    if(!process.env.OLD && !process.env.WIDE)await check(browser,1.5,'reduce');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
