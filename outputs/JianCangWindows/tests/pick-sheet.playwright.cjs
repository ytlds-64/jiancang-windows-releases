// Isolated synthetic movie and colored photos. Playwright + an H.264-capable browser.
'use strict';
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const movie = execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-loglevel','error','-f','lavfi','-i','testsrc2=size=216x288:rate=10:duration=6',
    '-an','-c:v','libx264','-crf','32','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'
  ]).toString('base64');
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true });
  try {
    const page = await browser.newPage({viewport:{width:1320,height:840},bypassCSP:true});
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route(/^https?:/,route=>route.abort());
    await page.addInitScript(movie=>{
      const bytes = Uint8Array.from(atob(movie),ch=>ch.charCodeAt(0));
      const movieURL = URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));
      const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
      Object.defineProperty(HTMLVideoElement.prototype,'src',{
        get:src.get,set(url){src.set.call(this,url.startsWith('jiancang://app/video/')?movieURL:url);}
      });
      function photo(color) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0,0,300,150);
        return canvas.toDataURL();
      }
      const img = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
      Object.defineProperty(HTMLImageElement.prototype,'src',{
        get:img.get,set(url){img.set.call(this,url.startsWith('jiancang://') ? photo('#298da8') : url);}
      });
      window.sheetFrames = [];
      window.fakes = {
        async fetchThumbnail(url,{seekAt}) {
          window.sheetFrames.push(seekAt);
          return fetch(photo(seekAt<2000?'#F28C40':'#C25A72'));
        }
      };
      const library = {kind:'local',directoryName:'测试',collections:[],assets:['video','image'].map((kind,i)=>({
        id:String(i+1).repeat(64),name:i?'蓝色窗景':'拍摄记录',tags:[],collectionIds:[],kind,width:216,height:288,frameRate:i?null:10,
        extension:i?'png':'mp4',byteCount:i?1024:bytes.length,available:true,thumbnailAvailable:false
      }))};
      const state = {libraries:[{id:'test',kind:'local',root:'C:/test',available:true}], catalogs:[{libraryId:'test',library,revision:1}],library};
      window.saves = [];
      window.jiancang = new Proxy({
        windowsCaption:true,getState:async()=>state,
        exportBoard:async p=>{
          const signature = Array.from((p.data || p.pages[0].data).slice(0,3));
          window.saves.push([p.format,signature,p.pages?.length || 1]);
          return {ok:true};
        }
      },{get:(obj,k)=>k in obj ? obj[k] : async()=>({ok:false})});
    },movie);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../ui/index.html')).href);
    await page.locator('#asset-grid .asset-card').first().waitFor();
    await page.evaluate(()=> { window.jiancangTauriPlatform = window.fakes; });
    const image = page.locator('.asset-card').filter({hasText:'蓝色窗景'}).first();
    await image.hover();
    await image.locator('.pick-mark').click();
    await page.locator('.asset-card').filter({hasText:'拍摄记录'}).first().dblclick();
    const player = page.locator('#viewer video');
    await player.waitFor();
    const stash = page.locator('.desktop-video-stash');
    async function seek(t) {
      await player.evaluate((el,t)=>{el.pause();el.currentTime=t;},t);
      await page.waitForFunction(()=>!document.querySelector('.desktop-video-stash').disabled);
      await page.waitForTimeout(100);
    }
    await seek(1.2);
    await page.keyboard.press('Period');
    await page.waitForFunction(()=>Math.abs(document.querySelector('#viewer video').currentTime-1.3)<.002);
    await page.keyboard.press('Comma');
    await page.waitForFunction(()=>Math.abs(document.querySelector('#viewer video').currentTime-1.2)<.002);
    await page.waitForTimeout(120);
    await stash.click();
    await stash.click();
    assert.equal(await page.locator('.pick-number').textContent(),'2');
    await seek(3.4);
    await stash.click();
    assert.equal(await page.locator('.pick-number').textContent(),'3');
    await page.locator('.pick-sample').click();
    const paper = page.locator('.sheet-paper canvas');
    await paper.waitFor();
    const bounds = await paper.boundingBox();
    assert.ok(bounds.width>300 && Math.abs(bounds.width/bounds.height - 1600/440)<.02, JSON.stringify(bounds));
    const chips = page.locator('.sheet-time');
    assert.equal(await chips.count(),2);
    const times = await chips.allTextContents();
    assert.ok(times[0].includes('00:01') && times[1].includes('00:03'));
    if (process.env.SHEET_QA_PREFIX) await page.screenshot({path:process.env.SHEET_QA_PREFIX+'-sheet.png'});
    await chips.nth(1).click();
    await page.waitForFunction(()=>document.querySelector('.sheet-review video')?.currentTime>3);
    await page.keyboard.press('Escape');
    await page.locator('.sheet-review').waitFor({state:'hidden'});
    const stashKeys=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('jiancang.selection-stash.v1')));
    const prior=await stashKeys();
    const reviewSeek=async seconds=>{
      await page.locator('.sheet-review video').evaluate((v,t)=>{ v.pause(); v.currentTime=t; },seconds);
      await page.waitForFunction(t=>{
        const v=document.querySelector('.sheet-review video');
        return !v.seeking && v.readyState>=2 && Math.abs(v.currentTime-t)<.001;
      },seconds);
    };
    await chips.nth(1).click();
    await page.waitForFunction(()=>document.querySelector('.sheet-review video')?.currentTime>3);
    await reviewSeek(1.2);
    await page.locator('.sheet-replace').click();
    assert.deepEqual(await stashKeys(),prior);
    assert.ok(await page.locator('.sheet-review').isVisible());
    await reviewSeek(2.6);
    await page.locator('.sheet-replace').click();
    await page.waitForFunction(()=>document.querySelectorAll('.sheet-time')[1]?.textContent.includes('00:02.600'));
    const replaced=await stashKeys();
    assert.deepEqual(replaced.slice(0,2),prior.slice(0,2));
    assert.notEqual(replaced[2],prior[2]);
    assert.equal(await page.evaluate(()=>document.activeElement?.className),'sheet-time');
    await page.locator('.sheet-undo').click();
    await page.waitForFunction(()=>document.querySelectorAll('.sheet-time')[1]?.textContent.includes('00:03.400'));
    assert.deepEqual(await stashKeys(),prior);
    const reads=await page.evaluate(()=>window.sheetFrames.length);
    await page.locator('.sheet-title').fill('首轮选片');
    await page.waitForFunction(()=>!document.querySelector('.sheet-pdf').disabled);
    assert.equal(await page.evaluate(()=>window.sheetFrames.length),reads,'a title edit should not decode the frames again');
    await page.locator('.sheet-present').click();
    assert.equal(await page.locator('.sheet-settings').isVisible(),false);
    await page.keyboard.press('Escape');
    await page.locator('.sheet-settings').waitFor();
    await page.locator('.sheet-png').click();
    await page.locator('.sheet-pdf').click();
    await page.waitForFunction(()=>window.saves.length===2);
    assert.deepEqual(await page.evaluate(()=>window.saves),[['png',[137,80,78],1],['pdf',[255,216,255],1]]);
    await page.locator('.sheet-close').click();
    assert.equal(await page.locator('.pick-number').textContent(),'3');
    await page.evaluate(()=>{
      const key = 'jiancang.selection-stash.v1';
      localStorage.setItem(key,JSON.stringify(['missing',...JSON.parse(localStorage.getItem(key))]));
    });
    await page.reload();
    await page.locator('.gallery-options .pick-trigger').click();
    await page.evaluate(()=> { window.jiancangTauriPlatform = window.fakes; });
    await page.locator('.pick-sample').click();
    await page.locator('.sheet-skip').waitFor();
    assert.equal(await page.locator('.sheet-png').isDisabled(),true);
    await page.locator('.sheet-skip').click();
    await page.locator('.sheet-restore').waitFor();
    assert.equal(await page.locator('.sheet-count').textContent(),'3 项');
    await page.locator('.sheet-close').click();
    assert.equal(await page.locator('.pick-number').textContent(),'4');
    await page.setViewportSize({width:760,height:560});
    await page.evaluate(()=>{
      const canvas = document.createElement('canvas');
      const asset = {id:'a',kind:'image',available:true};
      window.jcPickSheet.open({
        ids:Array.from({length:61},(_,i)=>String(i)),
        lookup:()=>asset,revision:()=>1, load:async()=>canvas, button:makeIconAction,
        save:async p=>{ window.saves.push(p.pages.length); return {ok:true}; }
      });
    });
    await paper.waitFor();
    const full = await paper.boundingBox();
    assert.ok(full.width>200 && full.height<550 && Math.abs(full.width/full.height-1600/1460)<.02,JSON.stringify(full));
    assert.equal(await page.locator('.sheet-page').textContent(),'1 / 6');
    await page.locator('.sheet-present').click();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.sheet-page').textContent(),'2 / 6');
    await page.keyboard.press('Escape');
    await page.locator('.sheet-pdf').click();
    assert.equal(await page.evaluate(()=>window.saves.length),0);
    await page.locator('.sheet-pdf').click();
    await page.waitForFunction(()=>window.saves.length===2);
    assert.deepEqual(await page.evaluate(()=>window.saves),[5,1]);
    await page.locator('.sheet-close').click();
    await page.locator('.pick-sheet').waitFor({state:'detached'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{
      const canvas = document.createElement('canvas');
      const assets = new Map(Array.from({length:61},(_,i)=>['item'+(i+1),
        {id:'item'+(i+1),kind:'image',available:true,version:1}]));
      window.proof={assets,broken:new Set(['item13','item61']),attempts:[],saved:[],outcomes:[],seen:[]};
      const original=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(text,...args){
        if(this.canvas.width===1600 && /^\d+$/.test(text)) window.proof.seen.push(Number(text));
        return original.call(this,text,...args);
      };
      window.openProof=()=>window.jcPickSheet.open({
        ids:[...assets.keys()],lookup:key=>assets.get(key),revision:a=>a.version,button:makeIconAction,
        async load(asset) {
          if (window.proof.broken.has(asset.id)) throw Error('offline');
          return canvas;
        },
        async save(p) {
          const model=window.proof;
          model.attempts.push(p.name);
          const outcome=model.outcomes.shift();
          const labels=model.seen.splice(0);
          if(outcome==='cancel') return {cancelled:true};
          if(outcome==='fail') throw Error('模拟保存失败');
          model.saved.push(labels);
          return {ok:true};
        }
      });
      window.openProof();
    });
    const confirmPDF = async () => {
      await page.locator('.sheet-pdf').click();
      await page.locator('.sheet-pdf').click();
    };
    const ready=()=>page.waitForFunction(()=>!document.querySelector('.sheet-pdf').disabled);
    const resume=()=>page.waitForFunction(()=>document.querySelector('.sheet-pdf')?.textContent.includes('继续第 2 批'));
    await ready();
    await confirmPDF();
    await page.waitForFunction(()=>document.querySelector('.sheet-issue-count').textContent==='2 项异常');
    assert.deepEqual(await page.evaluate(()=>window.proof.attempts),[],'checks precede the first save');
    assert.equal(await page.locator('.sheet-page').textContent(),'2 / 6');
    await page.locator('.sheet-other').click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')?.includes('61'));
    assert.equal(await page.locator('.sheet-page').textContent(),'6 / 6');
    if (process.env.SHEET_QA_PREFIX) await page.screenshot({path:process.env.SHEET_QA_PREFIX+'-audit.png'});
    await page.locator('.sheet-skip').click();
    await ready();
    assert.equal(await page.locator('.sheet-count').textContent(),'59 项');
    await page.locator('.sheet-restore').click();
    await page.locator('.sheet-retry').waitFor();
    await page.evaluate(()=>{ window.proof.broken.clear(); window.proof.outcomes=['ok','cancel','fail','ok']; });
    await page.locator('.sheet-retry').click();
    await ready();
    await confirmPDF();
    await resume();
    await page.locator('.sheet-pdf').click();
    await page.waitForFunction(()=>document.querySelector('.sheet-status').textContent.includes('模拟保存失败'));
    await resume();
    await page.locator('.sheet-pdf').click();
    await page.waitForFunction(()=>window.proof.saved.length===2);
    assert.deepEqual(await page.evaluate(()=>window.proof.attempts),['选片样张-01','选片样张-02','选片样张-02','选片样张-02']);
    assert.deepEqual(await page.evaluate(()=>window.proof.saved.flat()),Array.from({length:61},(_,i)=>i+1));
    await page.evaluate(()=>{window.proof.outcomes=['ok','cancel'];});
    await confirmPDF();
    await resume();
    await page.locator('.sheet-title').fill('复核后');
    await ready();
    assert.match(await page.locator('.sheet-status').textContent(),/第一批/);
    await confirmPDF();
    await page.waitForFunction(()=>window.proof.saved.length===5);
    assert.deepEqual(await page.evaluate(()=>window.proof.attempts.slice(-2)),['复核后-01','复核后-02']);
    await page.evaluate(()=>{window.proof.outcomes=['ok','cancel'];});
    await confirmPDF();
    await resume();
    const savedBefore=await page.evaluate(()=>window.proof.saved.length);
    await page.evaluate(()=>{window.proof.assets.get('item1').version++;});
    await page.locator('.sheet-pdf').click();
    await page.waitForFunction(()=>document.querySelector('.sheet-locate').textContent.includes('原件已变化'));
    assert.equal(await page.evaluate(()=>window.proof.saved.length),savedBefore);
    assert.equal(await page.locator('.sheet-page').textContent(),'1 / 6');
    assert.equal(await page.locator('.sheet-pdf').textContent(),'分页 PDF');
    assert.equal(await page.locator('.sheet-pdf').isDisabled(),true);
    await page.locator('.sheet-close').click();
    assert.deepEqual(errors,[]);
    console.log('PASS ordered mixed sheet, video capture dedupe, playback, presentation, PNG/PDF encoding, offline recovery, replace/undo, preflight, retry, resume, invalidation',times);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
