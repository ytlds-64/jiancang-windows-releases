// Run with Playwright, an H.264-capable Chromium and ffmpeg (FFMPEG_PATH or PATH).
// Uses one in-memory fixture, no user media, application backend or network.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const ui = process.env.U || path.join(__dirname, '../ui');
  const output = process.env.VIDEO_QA_PREFIX;
  const movie = execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-loglevel','error','-f','lavfi','-i','testsrc2=size=216x288:rate=10:duration=6',
    '-an','-c:v','libx264','-crf','32','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'
  ]).toString('base64');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, headless:true});
  try {
    // Only the mock player uses a blob in place of Tauri's jiancang:// URL.
    const page = await browser.newPage({viewport:{width:1850,height:1114}, bypassCSP:true});
    await page.route(/^https?:/, route => route.abort());
    const errors = [], results = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror', e=>errors.push(e.message));
    await page.addInitScript(movie => {
      const data = Uint8Array.from(atob(movie), ch=>ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([data], {type:'video/mp4'}));
      const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
      Object.defineProperty(HTMLVideoElement.prototype, 'src', {
        get:src.get, set(value){src.set.call(this, value.startsWith('jiancang://app/video/') ? url : value);}
      });
      const library = {kind:'local', directoryName:'测试', collections:[], assets:[{
        id:'a'.repeat(64), name:'复古短片 长标题预览测试 每一帧都像油画 两种风格的拍摄与剪辑 '.repeat(3)+'#画面参考 #摄影练习 #竖屏视频',
        tags:[], collectionIds:[], kind:'video', width:216, height:288,
        extension:'mp4', byteCount:data.length, available:true, thumbnailAvailable:false
      }]};
      const state = {libraries:[{id:'test',kind:'local',root:'C:/test',available:true}], catalogs:[{libraryId:'test',library,revision:1}], library};
      window.jiancang = new Proxy({windowsCaption:true,getState:async()=>state},
        {get:(obj,key)=>key in obj ? obj[key] : async()=>({ok:false})});
    },movie);
    await page.goto(pathToFileURL(path.resolve(ui, 'index.html')).href);
    await page.locator('#asset-grid .asset-card').first().dblclick();
    const player = page.locator('#viewer video');
    await player.waitFor();
    assert.equal(await page.locator('#a2-viewer-name').evaluate(e=>e.title === e.textContent && e.title.length > 0), true);
    await player.evaluate(video=>video.play());
    await page.waitForFunction(()=>document.querySelector('#viewer video')?.currentTime > .2);
    await player.evaluate(video=>video.pause());
    async function check(label, left, right) {
      // Use DOM activation to continue the remaining checks even if a button is clipped.
      await page.evaluate(({left,right})=>{
        const el = s=>document.querySelector(s);
        if (!!el('#library-sidebar').offsetWidth !== left) el(left?'#viewer .a2-show-left':'#a2-hide-left').click();
        if (!!el('#preview-panel').offsetWidth !== right) el('#viewer-inspector').click();
      }, {left,right});
      await page.waitForFunction(()=>!document.querySelector('.panel-sliding'));
      await page.evaluate(()=>Promise.all(document.getAnimations()
        .filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime))
        .map(a=>a.finished.catch(()=>{}))));
      const stats = await page.evaluate(()=>{
        const el = s=>document.querySelector(s), box = s=>el(s).getBoundingClientRect();
        const canvas = box('#browser'), video = box('#viewer video'), title = el('#a2-viewer-name');
        const center = r=>r.x + r.width/2;
        const controls = ['.viewer-toolbar','#viewer-close','#viewer-inspector','#a2-film-toggle','#a2-more',
          '.desktop-video-controls','.desktop-video-play','.desktop-video-seek','.desktop-video-fullscreen','#a2-film'];
        const clipped = controls.filter(s=>{
          const b = box(s);
          const hit = document.elementFromPoint(center(b), b.y+b.height/2);
          return !b.width || b.left < canvas.left-1 || b.right > canvas.right+1 || !el(s).contains(hit);
        });
        return {left:!!el('#library-sidebar').offsetWidth,right:!!el('#preview-panel').offsetWidth,
          browserWidth:canvas.width, videoWidth:video.width, offset:center(video)-center(canvas),
          overflow:el('#viewer').scrollWidth-el('#viewer').clientWidth, clipped,
          truncated:title.scrollWidth>title.clientWidth && getComputedStyle(title).textOverflow==='ellipsis'
        };
      });
      results.push({label,...stats});
      if (stats.left!==left || stats.right!==right || Math.abs(stats.offset)>1 ||
          stats.overflow>1 || stats.clipped.length || !stats.truncated) errors.push(label);
      if(output) await page.screenshot({path:output+'-'+label+'.png'});
    }
    await check('wide',true,true);
    await check('right-off',true,false);
    await check('both-off',false,false);
    await check('left-off',false,true);
    await check('restored',true,true);
    await page.setViewportSize({width:920,height:650});
    await check('narrow',true,true);
    await page.setViewportSize({width:780,height:720});
    await check('compact',true,true);
    await page.setViewportSize({width:710,height:650});
    await check('minimum',true,true);
    await check('minimum-left-off',false,true);
    if (!errors.length) {
      await page.locator('.desktop-video-seek').click();
      await page.waitForFunction(()=>Math.abs(document.querySelector('#viewer video').currentTime - 3)<.25);
      await page.locator('.desktop-video-play').click();
      await page.waitForFunction(()=>document.querySelector('#viewer video').currentTime > 3.3);
      await page.locator('.desktop-video-play').click();
      assert.equal(await player.evaluate(video=>video.paused),true);
      await page.locator('#viewer-inspector').click();
      await page.locator('#preview-panel').waitFor({state:'hidden'});
    }
    if (output) fs.writeFileSync(output+'.json',JSON.stringify({results,errors},null,2));
    assert.deepEqual(errors,[],JSON.stringify(results));
    console.log('PASS portrait video playback, long title, both sidebars, toolbar and seek controls');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
