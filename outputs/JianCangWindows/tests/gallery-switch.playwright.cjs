// Exercise the renderer with an isolated, deterministic gallery. No actual library is opened.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
(async()=>{
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true });
  try {
    const page = await browser.newPage({viewport:{width:1620,height:930}});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:/,route=>route.abort());
    await page.addInitScript(()=>{
      const library = {kind:'local',directoryName:'摄影',collections:[],assets:Array.from({length:320},(_,i)=>({
        id:String(i).padStart(64,'0'), name:'海岸习作 '+(i+1), tags:[], collectionIds:[], kind:'image',
        width: 360, height: [280,440,270,360,460,285,380][i%7], extension:'png', byteCount:2345, available:true,
        thumbnailAvailable:false
      }))};
      const state={libraries:[{id:'test',kind:'local',root:'C:/test',available:true}], catalogs:[{libraryId:'test',library,revision:1}], library};
      window.jiancang=new Proxy({windowsCaption:true,getState:async()=>state},{get:(obj,k)=>k in obj?obj[k]:async()=>({ok:false})});
    });
    await page.goto(pathToFileURL(path.resolve(__dirname,'../ui/index.html')).href);
    const rail=page.locator('#layout-rail');
    await rail.waitFor({timeout:8000});
    await page.locator('#asset-grid .asset-card').first().waitFor();
    const viewport=page.locator('.gallery-scroll').first();
    await viewport.evaluate(e=>e.scrollTop=3900);
    const settle = async()=>page.evaluate(async()=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime))
        .map(a=>a.finished.catch(()=>{})));
    });
    await settle();
    const id=await page.evaluate(()=>{
      const cards=[...document.querySelectorAll('#asset-grid .asset-card')];
      const centre=e=>{const b=e.getBoundingClientRect();return Math.abs(b.top+b.height/2-innerHeight/2);};
      return cards.sort((a,b)=>centre(a)-centre(b))[0].dataset.assetId;
    });
    const card=page.locator('#asset-grid [data-asset-id="'+id+'"]');
    await card.click(); await settle();
    const centre=async()=>card.locator('.asset-frame').evaluate(e=>{
      const b=e.getBoundingClientRect();return b.y+b.height/2;
    });
    const y=await centre();
    const moves=async()=>page.evaluate(()=>document.getAnimations().filter(a=>a.effect.target?.matches('.asset-frame')).length);
    const check=async mode=>{
      await page.waitForFunction(m=>document.querySelector('.gallery-scroll').dataset.layout===m,mode,{timeout:3500});
      await settle();
      assert.equal(await rail.locator('[aria-checked=true]').getAttribute('data-mode'),mode);
      assert.equal(await page.locator('#layout-select').inputValue(),mode);
      assert.equal(await card.getAttribute('aria-pressed'),'true');
      const end=await centre();
      assert(Math.abs(y-end)<7, mode+' lost centre: '+y+' -> '+end);
    };
    await rail.locator('[data-mode=grid]').click();
    await page.waitForFunction(()=>document.querySelector('.gallery-scroll').dataset.layout==='grid');
    assert(await moves()>0);
    await check('grid');
    await page.keyboard.press('ArrowRight'); await check('rows');
    await page.keyboard.press('End'); await check('list');
    await page.keyboard.press('Home'); await check('masonry');
    await rail.evaluate(async r=>{
      for(const m of ['grid','rows','list','grid']) {
        r.querySelector('[data-mode='+m+']').click();
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      }
    });
    await check('grid');
    await page.emulateMedia({reducedMotion:'reduce'});
    await rail.locator('[data-mode=rows]').click();
    await page.waitForFunction(()=>document.querySelector('.gallery-scroll').dataset.layout==='rows');
    assert.equal(await moves(),0);
    await check('rows');
    if (process.env.GALLERY_CAPTURE) await page.screenshot({path:process.env.GALLERY_CAPTURE});
    await page.setViewportSize({width:880,height:720});
    await rail.waitFor({state:'hidden',timeout:3000});
    await page.locator('#a2-view').click();
    await page.locator('#layout-select').selectOption('masonry');
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:1620,height:930});
    await rail.waitFor();
    assert.equal(await rail.getAttribute('data-mode'),'masonry');
    assert.deepEqual(errors,[]);
    console.log('PASS gallery switch: ID and vertical centre, keyboard, interruption, reduced motion, narrow View menu');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
