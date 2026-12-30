// Exercise the real inspector offline, with distinct single-bin images. Read
// pixels and CSS colors instead of inferring motion from animation names.
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const path = require('node:path');

(async () => {
  const app = pathToFileURL(path.join(process.env.U || path.join(__dirname,'../ui'),'index.html')).href;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, headless:true});
  const errors = [];
  let release, releaseSlow;
  const delayed = new Promise(resolve => { release = resolve; });
  const slow = new Promise(resolve => { releaseSlow = resolve; });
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
      if (u.pathname.includes('/palette-image/')) {
        if (id === 3) await delayed;
        if (id === 4) return route.abort();
        if (id === 5) await slow;
      }
      const color = ['','#202020','#e0e0e0','#808080','#505050','#808080'][id];
      await route.fulfill({headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'},
        contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="100%" height="100%" fill="'+color+'"/></svg>'});
    });
    await page.addInitScript(() => {
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
      Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(url) {
        src.set.call(this,String(url).replace('jiancang://','https://qa.invalid/'));
      }});
      const current = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'currentSrc');
      Object.defineProperty(HTMLImageElement.prototype,'currentSrc',{...current,get() {
        return current.get.call(this).replace('https://qa.invalid/','jiancang://');
      }});
      const assets = [1,2,3,4,5].map(i => ({
        id:String(i).padStart(64,'0'), name:'素材 '+i, kind:'image', extension:'png',
        available:true, thumbnailAvailable:true, collectionIds:[], tags:[], width:200, height:200,
        byteCount:5000, createdAt:1710000000000+i
      }));
      const library = {kind:'local',directoryName:'QA',collections:[],assets};
      const state = {libraries:[{id:'qa',kind:'local',root:'C:/QA',available:true}],catalogs:[{libraryId:'qa',library,revision:1}],library};
      window.copied = [];
      window.jiancang = new Proxy({windowsCaption:true,getState:async()=>state,
        copyVisualPalette:async (colors, format) => { window.copied.push({colors,format}); return {ok:true}; }},
        {get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
      window.inspect = n => document.querySelector('#asset-grid [data-asset-id$="'+n+'"].asset-card').click();
      window.part = s => document.getElementById('preview-panel').querySelector(s);
      window.sample = () => {
        const color = part('.inspector-swatch, .inspector-color-seed');
        const canvas = part('.tone-histogram canvas');
        const height = bin => {
          if (!canvas) return 0;
          const col = canvas.getContext('2d').getImageData((bin+.5)*canvas.width/64,0,1,canvas.height);
          return col.data.filter((a,i) => i%4 === 3 && a > 0).length;
        };
        return {
          id:document.getElementById('preview-panel').dataset.inspectedAsset?.slice(-1),
          r:color ? +getComputedStyle(color).backgroundColor.match(/\d+/)[0] : null,
          dark:height(8), light:height(56), mid:height(32),
          busy:!!part('.tone-histogram[aria-busy], .inspector-palette[aria-busy]'),
          loading:/正在分析|正在取色/.test(part('.tone-histogram').textContent+part('.inspector-palette').textContent)
        };
      };
      window.sampleFrames = (n, interrupt = false) => new Promise(resolve => {
        const frames = [];
        const start = performance.now();
        window.inspect(n);
        function collect() {
          const s = window.sample();
          frames.push(s);
          if (interrupt && s.dark > 4 && s.light > 4 && s.r > 36 && s.r < 220) {
            window.inspect(1);
            frames.push(window.sample());
            return resolve(frames);
          }
          if (performance.now() - start > 450) return resolve(frames);
          requestAnimationFrame(collect);
        }
        collect();
      });
    });
    await page.goto(app);
    await page.locator('.asset-card').first().waitFor();
    if (!await page.locator('#preview-panel').isVisible()) await page.locator('#toggle-inspector').click();
    await page.evaluate(() => window.inspect(1));
    const ready = n => page.waitForFunction(n => {
      const s = window.sample();
      return !s.busy && s.id === String(n) && (n === 1 ? s.dark > 135 && s.r === 32 : s.light > 135 && s.r === 224);
    },n);
    await ready(1);
    await page.evaluate(() => {
      window.part('.tone-dot[data-channel=red]').click();
      window.oldCommand = window.part('.inspector-palette-menu').firstElementChild;
    });
    const pending = await page.evaluate(() => {
      window.inspect(3);
      window.oldCommand.click();
      return {s:window.sample(),active:!!window.part('.inspector-palette button'),copied:window.copied,
        hidden:window.part('.tone-histogram canvas')?.getAttribute('aria-hidden')};
    });
    assert.ok(pending.s.busy && pending.s.r === 32 && pending.s.dark > 135 && !pending.s.loading);
    assert.equal(pending.hidden,'true');
    assert.equal(pending.active,false);
    assert.deepEqual(pending.copied,[]);
    const frames = await page.evaluate(() => window.sampleFrames(2));
    assert.ok(!frames.some(f => f.loading));
    assert.ok(frames.some(f => f.dark > 0 && f.light > 0 && f.r > 32 && f.r < 224), 'histogram and palette must interpolate');
    await ready(2);
    release();
    await page.waitForTimeout(90);
    await ready(2);
    assert.equal(await page.evaluate(() => window.part('.tone-histogram select').value),'red');
    const copied = await page.evaluate(() => {
      window.part('.inspector-palette-copy').click();
      window.part('.inspector-palette-menu').firstElementChild.click();
      return window.copied;
    });
    assert.deepEqual(copied,[{colors:['#e0e0e0'],format:'hex'}]);
    await page.evaluate(() => window.inspect(1));
    await ready(1);
    const interrupted = await page.evaluate(() => window.sampleFrames(2,true));
    const [from, to] = interrupted.slice(-2);
    assert.equal(to.id,'1');
    assert.ok(Math.abs(from.r - to.r) <= 1);
    // A fresh canvas can rasterize the anti-aliased top edge one pixel differently.
    assert.ok(Math.abs(from.dark-to.dark) <= 1 && Math.abs(from.light-to.light) <= 1);
    await ready(1);
    // A stalled source should fade, and must not momentarily replay the
    // last image's histogram or swatches when its own decode finishes.
    await page.evaluate(() => window.inspect(5));
    await page.waitForFunction(() =>
      +getComputedStyle(window.part('.tone-histogram canvas')).opacity === 0 &&
      +getComputedStyle(window.part('.inspector-color-seed')).opacity === 0);
    releaseSlow();
    await page.waitForFunction(() => !window.sample().busy);
    const recovered = await page.evaluate(() => window.sample());
    assert.ok(recovered.mid > 135 && !recovered.light && !recovered.dark && recovered.r === 128);
    await page.emulateMedia({reducedMotion:'reduce'});
    const still = await page.evaluate(() => window.sampleFrames(2));
    assert.ok(still.every(f => f.r === null || f.r === 224));
    assert.ok(still.every(f => f.dark === 0));
    await ready(2);
    await page.evaluate(() => window.inspect(4));
    await page.waitForFunction(() => window.part('.tone-histogram').textContent.includes('无法读取图片') &&
      window.part('.inspector-palette').textContent.includes('暂不可用'));
    assert.deepEqual(errors,[]);
    console.log('PASS inspector color continuity, copy safety, interruption, reduced motion and read errors');
  } finally {
    release();
    releaseSlow();
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
