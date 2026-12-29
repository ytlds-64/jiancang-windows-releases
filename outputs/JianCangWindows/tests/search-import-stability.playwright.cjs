// Run against the real renderer with a deterministic, network-free queue.
'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, headless:true});
  try {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const page = await browser.newPage({viewport:{width:1440,height:900}, reducedMotion});
      page.setDefaultTimeout(4000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route(/^https?:/,route=>route.abort());
      await page.addInitScript(()=>{
        const photo = i => ({id:String(i).padStart(64,'0'), name:'Photo '+i, kind:'image',
          extension:'webp', available:true, thumbnailAvailable:false, collectionIds:[],tags:[],
          width:900, height:i===999?1920:960+i%3*200,byteCount:2350,createdAt:1710000000000+i});
        let revision=1, tasks=[], signal, publish;
        const assets=Array.from({length:110},(_,i)=>photo(i+1));
        const state=()=>{
          const library={kind:'local',directoryName:'QA',collections:[],assets:assets.slice()};
          return {libraries:[{id:'test',kind:'local',root:'C:/test',available:true}],catalogs:[{libraryId:'test',library,revision}],library};
        };
        window.queuePhoto=(status)=>{
          const item=photo(999);
          tasks=status?[{id:'f'.repeat(32),targetId:'test',status,name:'portrait.webp',resultId:status==='done'?item.id:null}]:[];
          signal(['test']);
          if(status==='done'){assets.unshift(item);revision++;publish(state());}
        };
        window.jiancang=new Proxy({windowsCaption:true,getState:async()=>state(),
          onStateChange:f=>{publish=f;},onImportChange:f=>{signal=f;},
          importTasks:async(_,o)=>o?.inline?{ok:true,tasks}:{ok:false}
        },{get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
      });
      await page.goto(pathToFileURL(path.resolve(process.env.U || path.join(__dirname,'../ui'),'index.html')).href);
      await page.locator('#asset-grid .asset-card').first().waitFor();
      const button=page.locator('#natural-search-button');
      const panel=page.locator('#natural-image-search');
      for(const how of ['button','close','escape','outside','repeat']){
        await button.click();
        await page.waitForFunction(()=>document.querySelector('#natural-image-search').open);
        await page.waitForTimeout(how==='repeat'?12:250);
        await panel.evaluate(el=>{
          const rect=()=>{const {left,width,top}=el.getBoundingClientRect();return [left,width,top];};
          window.positions=[rect()];
          const trace=()=>{if(el.getClientRects().length)window.positions.push(rect());if(performance.now()<end)requestAnimationFrame(trace);};
          const end=performance.now()+290;
          requestAnimationFrame(trace);
        });
        if(how==='escape')await page.keyboard.press('Escape');
        else if(how==='outside')await page.mouse.click(300,80);
        else if(how==='close')await panel.locator('.visual-close').click();
        else await button.click();
        if(how==='repeat')await button.evaluate(el=>{el.click();el.click();});
        await page.waitForTimeout(210);
        const positions=await page.evaluate(()=>window.positions);
        const [x,w,y]=positions[0];
        const drift=Math.max(...positions.map(([a,b,c])=>Math.max(Math.abs(a-x),Math.abs(b-w),Math.abs(c-y))));
        if(drift>12)errors.push(how+' close drift '+drift+'px');
        assert.equal(await panel.isVisible(),false);
        assert.equal(await button.getAttribute('aria-expanded'),'false');
      }
      const measure=()=>page.evaluate(()=>[...document.querySelectorAll('#asset-grid [data-asset-id].asset-card')].slice(0,16)
        .map(el=>{const r=el.getBoundingClientRect();return [el.dataset.assetId,r.x,r.y,r.width,r.height];}));
      const stable=await measure();
      assert.ok(stable.length>=8);
      for (const status of ['pending','running','failed',null,'running','done']){
        await page.evaluate(status=>window.queuePhoto(status),status);
        await page.waitForTimeout(status==='done'?520:125);
        if(status!=='done'&&JSON.stringify(await measure())!==JSON.stringify(stable))errors.push(status+' moved existing photos');
        if(status==='running'&&!(await page.locator('#gallery-count').innerText()).includes('导入中'))errors.push('no pending feedback');
      }
      assert.match(await page.locator('#gallery-count').innerText(),/111 份/);
      assert.doesNotMatch(await page.locator('#gallery-count').innerText(),/导入中/);
      const final=await measure();
      await page.waitForTimeout(180);
      assert.deepEqual(await measure(),final);
      assert.deepEqual(errors,[]);
      console.log('PASS search dismissal + portrait import · '+reducedMotion);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
