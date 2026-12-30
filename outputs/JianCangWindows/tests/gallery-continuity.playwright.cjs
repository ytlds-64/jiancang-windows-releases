// Offline UI benchmark. No catalog files, network, or installed profile are used.
// GALLERY_BASELINE=/path/to/old/ui runs only the measurement, with no assertions on old behavior.
'use strict';
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const reference=process.env.GALLERY_BASELINE;
const app=pathToFileURL(path.join(reference || path.resolve(__dirname,'../ui'),'index.html')).href;

async function openLibrary(browser,count,scale,errors) {
  const page=await browser.newPage({viewport:{width:Math.round(1920/scale),height:Math.round(1080/scale)},
    deviceScaleFactor:scale,bypassCSP:true});
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,r=>r.abort());
  await page.addInitScript(n=>{
    const src=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
    Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(url) {
      if(!String(url).startsWith('jiancang://')) return src.set.call(this,url);
      const fill=['#8e9b80','#8ca2b8','#aa746c','#567c77','#eec384'][+url.slice(-1)%5 || 0];
      src.set.call(this,'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="270"><rect width="100%" height="100%" fill="'+fill+'"/></svg>'));
    }});
    let publish,revision=1;
    const assets=Array.from({length:n},(_,i)=>({
      id:String(i+1).padStart(64,'0'),name:'海岸习作 '+(i+1),tags:['旅行'],collectionIds:[],kind:'image',
      width:360,height:[280,440,270,360,460,285,380][i%7],extension:'png',byteCount:2345,available:true,thumbnailAvailable:true
    }));
    function state(){
      const library={kind:'local',directoryName:'QA',collections:[],assets:assets.map(a=>({...a}))};
      return {libraries:[{id:'test',kind:'local',root:'C:/QA',available:true}],catalogs:[{libraryId:'test',library,revision}],library};
    }
    window.dropFromSearch=id=>{
      assets.find(a=>id.endsWith(a.id)).name='失配';
      revision++;
      publish(state());
    };
    window.jiancang=new Proxy({windowsCaption:true,getState:async()=>state(),onStateChange:f=>{publish=f;}},
      {get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
  },count);
  await page.goto(app);
  await page.locator('#asset-grid .asset-card').first().waitFor();
  await page.locator('#search-input').fill('海岸');
  await page.waitForTimeout(500);
  await page.locator('#gallery-scroll').evaluate(e=>e.scrollTop=e.scrollHeight*.43);
  await page.waitForTimeout(300);
  return page;
}

async function benchmark(page) {
  return page.evaluate(async()=>{
    const el=id=>document.getElementById(id), box=el('gallery-scroll'), slider=el('thumbnail-size');
    const batch=()=>[...document.querySelectorAll('#asset-grid .asset-card')];
    const centre=e=>{const b=e.querySelector('.asset-frame').getBoundingClientRect();return b.top+b.height/2;};
    const middle=box.getBoundingClientRect().top+box.clientHeight/2;
    const closest=batch().sort((a,b)=>Math.abs(centre(a)-middle)-Math.abs(centre(b)-middle));
    closest[1].click();
    closest[0].dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}));
    const ids=closest.slice(0,2).map(e=>e.dataset.assetId);
    const frame=()=>new Promise(r=>requestAnimationFrame(()=>r(performance.now())));
    await new Promise(r=>setTimeout(r,450));
    const startY=centre(closest[0]),startTop=box.scrollTop,initial=slider.value;
    const latencies=[],times=[],samples=[];
    let peak=0,drift=0,misses=0;
    for(let i=0;i<20;i++){
      const t=await frame();
      slider.value=i%2?initial:'230';
      slider.dispatchEvent(new Event('input',{bubbles:true}));
      // First animation frame callback after the renderer commits layout.
      const next=await frame();
      latencies.push(next-t);
      let last=next;
      while(last-t<145) {
        const now=await frame();
        times.push(now-last); last=now;
        peak=Math.max(peak,performance.memory.usedJSHeapSize);
      }
      const cards=ids.map(id=>batch().find(e=>e.dataset.assetId===id));
      if(!cards.every(e=>e?.getAttribute('aria-pressed')==='true')||el('search-input').value!=='海岸') misses++;
      if(cards[0])drift=Math.max(drift,Math.abs(centre(cards[0])-startY));
      samples.push(box.scrollTop);
    }
    await new Promise(r=>setTimeout(r,400));
    const p95=v=>+v.slice().sort((a,b)=>a-b)[Math.ceil(v.length*.95)-1].toFixed(2);
    return {dpr:devicePixelRatio,count:el('gallery-count').textContent,steps:latencies.length,firstMs:+latencies[0].toFixed(2),
      firstFrameP95Ms:p95(latencies),frameP95Ms:p95([...latencies,...times]),peakJsMiB:+(peak/1048576).toFixed(2),
      selectedOrSearchMisses:misses,maxCenterDelta:+drift.toFixed(2),scrollDelta:box.scrollTop-startTop,
      samples,latencies:latencies.map(v=>+v.toFixed(2))};
  });
}

async function roundTrip(page) {
  const cards=page.locator('#asset-grid .asset-card');
  const byId=id=>page.locator('#asset-grid .asset-card[data-asset-id="'+id+'"]');
  const selected=async()=>page.locator('#asset-grid .asset-card[aria-pressed=true]').evaluateAll(v=>v.map(el=>el.dataset.assetId).sort());
  const settle=async()=>page.waitForTimeout(400);
  const picked=await cards.evaluateAll(items=>{
    const v=document.querySelector('#gallery-scroll').getBoundingClientRect();
    const center=e=>{const r=e.querySelector('.asset-frame').getBoundingClientRect();return Math.abs((r.top+r.bottom-v.top-v.bottom)/2);};
    return items.sort((a,b)=>center(a)-center(b)).slice(0,2).map(e=>e.dataset.assetId);
  });
  const primary=byId(picked[0]);
  await byId(picked[1]).click();
  await primary.click({modifiers:[process.platform==='darwin'?'Meta':'Control']});
  await settle();
  const initial=await page.locator('#gallery-scroll').evaluate(e=>e.scrollTop);
  const expected=picked.slice().sort();
  assert.deepEqual(await selected(),expected);
  for(const open of [()=>primary.press('Space'),()=>primary.dblclick()]){
    await open();
    await page.locator('#viewer').waitFor();
    await settle();
    await page.keyboard.press('Escape');
    await page.locator('#viewer').waitFor({state:'hidden'});
    await settle();
    assert.deepEqual(await selected(),expected);
  }
  await page.locator('#a2-view').click();
  const density=page.locator('#thumbnail-controls');
  if (process.env.GALLERY_QA_DIR) {
    await density.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await density.screenshot({path:path.join(process.env.GALLERY_QA_DIR,'win-density-'+await page.evaluate(()=>devicePixelRatio)+'.png')});
  }
  await density.locator('[data-tile-size="210"]').click();
  await settle();
  assert.equal(await page.locator('#thumbnail-size').inputValue(),'210');
  await density.locator('[data-tile-size="136"]').click();
  await settle();
  assert.equal(await page.locator('#thumbnail-size').inputValue(),'136');
  await page.keyboard.press('Escape');
  await page.locator('.inspector-batch-compare').click();
  await page.locator('#compare-dialog').waitFor();
  await page.locator('#close-compare').click();
  await settle();
  assert.deepEqual(await selected(),expected);
  assert.equal(await page.locator('#search-input').inputValue(),'海岸');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.locator('#thumbnail-size').evaluate(e=>{
    for(const value of [130,200,290,162]){e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));}
  });
  await page.waitForTimeout(65);
  assert.equal(await page.locator('#asset-grid').evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.effect.target.matches('.asset-frame')).length),0);
  assert(Math.abs(initial-await page.locator('#gallery-scroll').evaluate(e=>e.scrollTop))<4);
  await primary.press('Enter');
  await page.locator('#viewer').waitFor();
  await page.evaluate(id=>window.dropFromSearch(id),picked[0]);
  await page.locator('#viewer').waitFor({state:'hidden'});
  await settle();
  assert.deepEqual(await selected(),[picked[1]]);
  const neighbour=await byId(picked[1]).evaluate(el=>el.nextElementSibling.dataset.assetId);
  await byId(picked[1]).press('Enter');
  await page.locator('#viewer').waitFor();
  await page.evaluate(id=>window.dropFromSearch(id),picked[1]);
  await page.locator('#viewer').waitFor({state:'hidden'});
  await settle();
  assert.deepEqual(await selected(),[neighbour]);
  assert.equal(await page.locator('#search-input').inputValue(),'海岸');
  assert.equal(await page.locator('#preview-panel details.info').evaluate(e=>e.open),false);
  if (process.env.GALLERY_QA_DIR) {
    await page.locator('#preview-panel').screenshot({path:path.join(process.env.GALLERY_QA_DIR,'win-inspector-'+await page.evaluate(()=>devicePixelRatio)+'.png')});
  }
  await page.locator('#preview-panel details.info summary').first().click();
  assert.equal(await page.locator('#preview-panel details.info').evaluate(e=>e.open),true);
  console.log(JSON.stringify({roundTrip:true,dpr:await page.evaluate(()=>devicePixelRatio)}));
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--enable-precise-memory-info']});
  const errors=[];
  try {
    console.log(JSON.stringify({browser:browser.version(),host:process.platform,baseline:!!reference}));
    if (!reference) for (const scale of [1.25,1.5]) {
      const page=await openLibrary(browser,1000,scale,errors);
      await roundTrip(page);
      await page.close();
    }
    if (!process.env.GALLERY_SMOKE_ONLY) for(const count of [1000,10000]) for(const scale of [1.25,1.5]) {
      const page=await openLibrary(browser,count,scale,errors);
      const data=await benchmark(page);
      console.log(JSON.stringify({count,scale,data}));
      if(!reference){
        assert.equal(data.selectedOrSearchMisses,0);
        assert(Math.abs(data.scrollDelta)<4);
        assert(data.maxCenterDelta<5);
      }
      await page.close();
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
