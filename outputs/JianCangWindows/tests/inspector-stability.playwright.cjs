// Offline Edge test. Deliberately stagger the preview and palette decodes so
// single-frame layout changes cannot hide behind a warm HTTP cache.
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
(async()=>{
  const app=pathToFileURL(path.join(process.env.U || path.join(__dirname,'../ui'),'index.html')).href;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  const problems=[];
  try {
    for (const reducedMotion of ['no-preference','reduce']) {
      const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion,bypassCSP:true});
      page.setDefaultTimeout(4500);
      page.on('pageerror',e=>problems.push(e.message));
      await page.route(/^https?:/,async route=>{
        const u=new URL(route.request().url());
        if(u.host!=='qa.invalid') return route.abort();
        const portrait=u.pathname.endsWith('1') || u.pathname.endsWith('4');
        const delay=u.pathname.includes('/palette-image/')?180:u.pathname.includes('/original/')?120:5;
        await new Promise(resolve=>setTimeout(resolve,delay));
        await route.fulfill({headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'},
          contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+(portrait?180:420)+'" height="210"><rect width="100%" height="100%" fill="#ab7854"/></svg>'});
      });
      await page.addInitScript(()=>{
        const src=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
        Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(url) {
          src.set.call(this,String(url).replace('jiancang://','https://qa.invalid/'));
        }});
        const current=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'currentSrc');
        Object.defineProperty(HTMLImageElement.prototype,'currentSrc',{...current,get() {
          return current.get.call(this).replace('https://qa.invalid/','jiancang://');
        }});
        let publish,revision=1;
        const photos=Array.from({length:6},(_,i)=>({
          id:String(i+1).padStart(64,'0'),name:'素材 '+(i+1),kind:i===4?'video':'image',
          extension:i===4?'mp4':'png',available:true,thumbnailAvailable:true,
          collectionIds:[],tags:['日常'],width:i===5?0:i%3?420:180,height:i===5?0:210,byteCount:5184,
          note:'多行备注用于验证滚动位置。'.repeat(42),createdAt:1710000000000+i,
          duration:i===4?6:undefined
        }));
        const state=()=>{
          const library={kind:'local',directoryName:'QA',collections:[],assets:photos.map(a=>({...a}))};
          return {libraries:[{id:'qa',kind:'local',root:'C:/QA',available:true}],catalogs:[{libraryId:'qa',library,revision}],library};
        };
        window.publishEdits=()=>{
          photos[1].tags=['旅行'];
          revision++;
          publish(state());
        };
        window.jiancang=new Proxy({windowsCaption:true,getState:async()=>state(),onStateChange:f=>{publish=f;},
          getVideoMetadata:async()=>({ok:true,frameRate:30,bitrate:345600})},
          {get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
        window.sampleInspector=(n,ms=500)=>new Promise(resolve=>{
          const panel=document.getElementById('preview-panel'),frames=[];
          const start=performance.now();
          if (n==='edit') window.publishEdits();
          else if (n==='toggle') document.getElementById('toggle-inspector').click();
          else document.querySelector('#asset-grid [data-asset-id$="'+n+'"].asset-card').click();
          const y=sel=>panel.querySelector(sel)?.getBoundingClientRect().top;
          // Check layout and composited movement independently. A transition
          // may move the painted row, never its reserved layout position.
          const dy=sel=>{
            const el=panel.querySelector(sel);
            const t=el&&getComputedStyle(el).transform;
            return !t || t==='none' ? 0 : new DOMMatrixReadOnly(t).m42;
          };
          function frame(){
            const box=panel.getBoundingClientRect();
            frames.push({x:box.x,width:box.width,header:y('.preview-head'),title:y('#inspector-name'),
              metrics:y('.a2-metrics'),rating:y('.a2-rate')-dy('.a2-rate'),info:y('.info')-dy('.info'),
              ratingShift:dy('.a2-rate'),infoShift:dy('.info'),scroll:panel.scrollTop,
              moving:panel.classList.contains('panel-sliding'),id:panel.dataset.inspectedAsset?.slice(-1)});
            if (performance.now()-start>=ms) resolve(frames);
            else requestAnimationFrame(frame);
          }
          frame();
        });
      });
      await page.goto(app);
      await page.locator('.asset-card').first().waitFor();
      if(!await page.locator('#preview-panel').isVisible()) await page.locator('#toggle-inspector').click();
      await page.waitForTimeout(320);
      const sample=async(n,ms)=>page.evaluate(([n,ms])=>window.sampleInspector(n,ms),[n,ms]);
      const inspect=(n,frames)=>{
        const delta={};
        for(const k of ['x','width','header','title','metrics','rating','info','scroll']){
          const values=frames.map(f=>f[k]).filter(Number.isFinite);
          if(!values.length){problems.push(n+' missing '+k); continue;}
          delta[k]=+(Math.max(...values)-Math.min(...values)).toFixed(2);
          if(delta[k]>1) problems.push(n+' '+k+' moved '+delta[k]+'px');
        }
        for (const k of ['ratingShift','infoShift']) {
          const shifts=frames.map(f=>Math.abs(f[k]));
          if(shifts.at(-1)>.1) problems.push(n+' unfinished '+k);
          if(reducedMotion==='reduce' && shifts.some(v=>v>.1)) problems.push(n+' reduced '+k);
          if(reducedMotion==='no-preference' && (n===5||n===6) &&
             !shifts.some(v=>v>1 && v<Math.max(...shifts)-1)) problems.push(n+' missing interpolation '+k);
        }
        if(frames.some(f=>f.moving)) problems.push('unrequested slide');
        if(typeof n==='number'&&frames.at(-1).id!==String(n)) problems.push('wrong selection '+n);
        console.log(reducedMotion,n,JSON.stringify(delta),'scroll',frames[0].scroll,'->',frames.at(-1).scroll);
        return frames.at(-1);
      };
      const first=inspect(1,await sample(1));
      const second=inspect(2,await sample(2));
      console.log('portrait to landscape',first.title,'->',second.title);
      if(Math.abs(first.title-second.title)>1)problems.push('aspect ratio shifted the title');
      await page.locator('.tone-dot[data-channel=red]').evaluate(el=>el.click());
      // A collapsed note now leaves the panel entirely on screen at 900px.
      // Exercise real scrolling in a smaller window, with metadata expanded.
      await page.setViewportSize({width:1440,height:640});
      await page.locator('#preview-panel details.info > summary').click();
      await page.waitForTimeout(200);
      const saved=await page.evaluate(()=>{preview.scrollTop=preview.scrollHeight; return preview.scrollTop;});
      assert.ok(saved>40);
      const edit=inspect('edit',await sample('edit'));
      if(Math.abs(saved-edit.scroll)>1)problems.push('async refresh reset scroll '+saved+' -> '+edit.scroll);
      if(!(await page.locator('#preview-panel .inspector-tags').textContent()).includes('旅行'))
        problems.push('metadata refresh was not applied');
      if(await page.locator('.tone-channels select').inputValue()!=='red')
        problems.push('metadata refresh reset histogram channel');
      const fresh=inspect(3,await sample(3));
      if(fresh.scroll!==0)problems.push('new selection did not start at top');
      inspect(4,await sample(4));
      inspect(5,await sample(5));
      if (!/30 fps/.test(await page.locator('#inspector-frame-rate').textContent())) problems.push('video probe not mounted');
      inspect(6,await sample(6));
      if((await page.locator('#inspector-dimensions').textContent())!=='420 × 210')
        problems.push('missing decoded dimensions');
      if (!await page.locator('.tone-histogram canvas').count() || !await page.locator('.inspector-swatch').count())
        problems.push('missing histogram or swatches');
      for(const opening of [false,true]){
        const frames=await sample('toggle',350);
        const animated=frames.some(f=>f.moving);
        const visible=await page.locator('#preview-panel').isVisible();
        if(visible!==opening || animated!==(reducedMotion==='no-preference'))problems.push('panel toggle '+opening);
        console.log(reducedMotion,'toggle',opening,'animated',animated);
      }
      await page.evaluate(()=>{ preferences.inspectorWidth=228; syncPanelWidths(); });
      await page.waitForTimeout(150);
      inspect(3,await sample(3));
      if (process.env.INSPECTOR_QA && reducedMotion==='no-preference') {
        await page.locator('#preview-panel').screenshot({path:process.env.INSPECTOR_QA+'-narrow.png'});
      }
      await page.close();
    }
    assert.deepEqual(problems,[]);
    console.log('PASS inspector stays in place during selection and async refresh');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
