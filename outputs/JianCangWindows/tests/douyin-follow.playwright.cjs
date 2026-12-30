// No production changes. All network requests are intercepted and fulfilled locally.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
// Optional direct run from tests/. Install Playwright and Chromium or set CHROMIUM_PATH.
const ext=process.env.TEST_EXTENSION || path.resolve(__dirname,'../browser-extension');
const collector=fs.readFileSync(path.join(ext,'collector.js'),'utf8');
const title='下雨前一起去海边。';
const cdn='https://p3-sign.douyinpic.com/tos-cn-i-0813c001/';
const resource=n=>cdn+n+'~tplv-dy-aweme-images-v2_1920_1440_q75.webp?x-expires=17223455&x-signature=fake';
const nameA='Synthetic012345ImageWithNoAlt67890';
const rows=[
 {k:'old',title:'上一条不应被采集的内容',author:'旧作品作者',cover:'oldPicture'},
 {k:'one',title,author:'拍摄甲',cover:nameA},
 {k:'two',title:'第二组图片该用新的标题。',author:'另一位作者',cover:'alternatePost20'},
 {k:'empty',title:'',author:'无标题作者',cover:'blankCaption'}
];
const fixture=`<!doctype html><meta charset=utf-8><title>抖音 - 记录美好生活</title><meta property="og:title" content="缓存的上一条作品"><meta property="og:description" content="评论区外层无关信息"><style>
body{margin:0;overflow:hidden;color:white;background:#191919;font:20px sans-serif}
#feed{height:760px;width:960px;position:relative;overflow:hidden}
article{width:960px;height:760px;position:absolute;top:0;left:0;overflow:hidden;transform:translateY(-100%)}
.active{transform:translateY(0)}.dySwiperSlide{position:absolute;width:960px;height:720px;position:relative}
.dySwiperSlide img{width:100%;height:100%;display:block;pointer-events:none}
.cover{cursor:grab;background:transparent;border:none;position:absolute;inset:0}
.caption{position:absolute;left:25px;bottom:20px;z-index:2}
aside{position:absolute;left:1000px;top:0}
</style>
<main id="feed">${rows.map(({k,title,author,cover})=>`<article id="${k}" data-e2e="feed-active-video" class="${k==='one'?'active':''}">
<div class="dySwiper"><div class="dySwiperWrapper"><div class="dySwiperSlide" data-swiper-slide-index="0"><img alt="" src="${resource(cover)}"><button class="cover"></button></div>
<div class="dySwiperSlide" data-swiper-slide-index="1"><img alt="" src="${resource(cover+'Two')}"></div></div></div>
<div class="caption"><div data-e2e="video-author"><a href="/user/not-work">@${author}</a> · 3小时前 图文</div>
${title?`<div data-e2e="video-desc"><span>${title}</span> <a href="/hashtag/211">#海岸</a></div>`:''}</div>
</article>`).join('')}</main>
<aside data-e2e="comment-list"><div>评论 · AI · TA的作品</div><div data-e2e="comment-item"><div data-e2e="video-desc">评论内容不应作为标题</div><a href="/note/7255555555555555555">更多推荐</a></div></aside>`;
const errors=[];
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
 try {
  const context=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN',serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror',e=>errors.push(e.message));
  const fixtureImage=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1920;c.height=1440;const ctx=c.getContext('2d');ctx.fillStyle='#694f46';ctx.fillRect(0,0,c.width,c.height);return c.toDataURL('image/webp').split(',')[1]});
  await context.route('**/*',r=>['https://www.douyin.com/follow','https://www.douyin.com/?recommend=1'].includes(r.request().url())?r.fulfill({body:fixture,contentType:'text/html;charset=utf-8'}):r.request().url().startsWith(cdn)?r.fulfill({body:Buffer.from(fixtureImage,'base64'),contentType:'image/webp'}):r.abort());
  await page.addInitScript(()=>{
    const attach=Element.prototype.attachShadow;
    // Preserve closed roots. Keep a test-only reference to locate the visual drop zone for Playwright.
    Element.prototype.attachShadow=function(options){
      const shadow=attach.call(this,options);
      if(this.hasAttribute('data-jiancang-collector'))window.testCollector=shadow;
      return shadow;
    };
    window.sent=[];window.events=[];
    for(const kind of ['pointerdown','dragstart','drop','pointerup','dragend']) window.addEventListener(kind,e=>window.events.push(kind+'-'+e.isTrusted),true);
    window.chrome.runtime={id:'offline-spec',onMessage:{addListener(f){window.receive=m=>new Promise(resolve=>f(m,{id:'offline-spec'},resolve));}},
       sendMessage:async message=>{
         if(message.type==='jiancang:auto-drag-status')return {ok:true,enabled:true};
         if(message.type==='jiancang:collector-targets')return {ok:true,libraries:[{libraryId:'qa',targetId:'test',name:'演示库',collections:[]}]};
         if(message.type==='jiancang:collector-image')window.sent.push(structuredClone(message));
         return {ok:true};
       }};
  });
  await page.goto('https://www.douyin.com/follow');
  await page.addScriptTag({content:collector});
  await page.evaluate(()=>Promise.all(Array.from(document.images,img=>img.decode())));
  async function choose(k,native=false) {
    await page.evaluate(({k,native})=>{
      document.querySelectorAll('article').forEach(it=>it.classList.toggle('active',it.id===k));
      const node=document.getElementById(k);
      node.querySelector('.cover').style.display=native?'none':'block';
      node.querySelector('img').style.pointerEvents=native?'auto':'none';
      node.querySelector('img').draggable=native;
      window.events=[];
    },{k,native});
  }
  async function drag(k,native=false,change=false,opened=false,expected) {
    await choose(k,native);
    const which=rows.find(r=>r.k===k);
    const index=await page.evaluate(()=>window.sent.length);
    await page.mouse.move(224,272);
    if(opened)await page.evaluate(()=>window.receive({type:'jiancang:collector-toggle'}));
    await page.mouse.down();
    await page.mouse.move(250,294,{steps:3});
    // The last manual panel can remain painted during its 145 ms exit.
    // Only the live host is a drop target, and it may open in another position.
    await page.waitForFunction(()=>{
      const root=window.testCollector, host=root?.host;
      return host?.isConnected && !host.inert && host.hasAttribute('data-jiancang-collector') &&
        root.querySelector('.well')?.getBoundingClientRect().height;
    });
    if(change)await page.evaluate(()=>document.querySelector('.active [data-e2e=video-desc]').textContent='过渡中的新帖子');
    const point=await page.evaluate(()=>{const r=window.testCollector.querySelector('.well').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]});
    await page.mouse.move(...point,{steps:8});
    await page.mouse.move(point[0]+2,point[1]+1);
    await page.mouse.up();
    await page.waitForFunction(n=>window.sent.length>n,index);
    const {m,events,count}=await page.evaluate(()=>({m:window.sent.at(-1),events:window.events.slice(),count:window.sent.length}));
    assert.equal(count,index+1);
    assert.equal(m.url,resource(which.cover));
    assert(events.includes('pointerdown-true'));
    if(native){assert(events.includes('dragstart-true'));assert(events.includes('drop-true'))}
    else assert(events.includes('pointerup-true'));
    assert.equal(m.name||'',expected ?? which.title);
    assert.equal(m.postIndex,expected === undefined ? 1 : 7);
    assert(!m.sourceLink,'An author or comment link must not become the work URL');
    if (expected !== undefined) assert.equal(m.postNote || '', expected);
    else if(which.title)assert(m.postNote.includes('#海岸'));
  }
  await drag('one');
  await drag('two',true);
  await drag('one',true,false,true);
  await drag('two',false,true,true);
  await drag('empty');
  await page.goto('https://www.douyin.com/?recommend=1');
  await page.addScriptTag({content:collector});
  await page.evaluate(()=>Promise.all(Array.from(document.images,img=>img.decode())));
  const author = '<div><a href="/user/example">@见藏！示例号</a> · 11月25日 <span>图文</span></div>';
  const emoji = '<img alt="🍃"><img aria-label="☀️"><img alt="🐈">';
  for (const [markup, expected, native] of [
    [author + '<div>🍃☀️🐈</div>', '🍃☀️🐈', false],
    [author + '<div>' + emoji + '<button>展开</button></div>', '🍃☀️🐈', true],
    ['<div data-e2e="video-desc">' + emoji + '</div>', '🍃☀️🐈', false],
    ['<div>@见藏！示例号 · 11月25日 图文</div><div>海</div>', '海', true],
    [author + '<div>👩‍🎨</div>', '👩‍🎨', false],
    [author + '<div data-e2e="comment-item">别人的评论</div>', '', true],
    [author + '<div><button>点赞</button><button>看相关</button></div>', '', false],
  ]) {
    await page.evaluate(html => {
      document.querySelector('#one .caption').innerHTML = html;
      document.querySelector('#one .dySwiperSlide').dataset.swiperSlideIndex = '6';
    }, markup);
    await drag('one', native, false, false, expected);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS Douyin feed, native and overlay drag, title and ordinal, switch item, empty post, recommendation #07 emoji, inline images, short captions, comments and actions');
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
