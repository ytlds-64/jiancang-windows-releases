// Optional offline UI regression. Install Playwright and Chromium, then run
// node tests/histogram.playwright.cjs (or set CHROMIUM_PATH to a local browser).
const {chromium} = require('playwright');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../ui', file),'utf8');
const channels = ['red','green','blue'];
function pass(message) { console.log('PASS',message); }
function extract(source,start,end) {
  const a=source.indexOf('function '+start+'('), b=source.indexOf('function '+end+'(',a);
  assert.ok(a!==-1 && b>a, '找不到函数 '+start);
  return source.slice(a,b);
}
async function render(container,width=308) {
  const css = Array.from(read('index.html').matchAll(/<link rel="stylesheet" href="\.\/([\w.-]+\.css)"/g), m=>read(m[1])).join('\n');
  await container.addStyleTag({content:css+'\nbody{display:block;background:var(--rail)}'});
  const source=read('renderer.js');
  await container.addScriptTag({content:read('inspector-color-motion.js')});
  await container.addScriptTag({content:extract(source,'node','glyph')+extract(source,'makePhoto','cardImage')+
    'function assetURL(t,url){return url;}\n'+extract(source,'inspectorHistogram','inspectorPalette')});
  await container.evaluate(w=>{
    const host=node('div','inspector-editor');
    host.id='probe';
    host.style.cssText='margin:0 auto;width:'+w+'px';
    document.body.append(host);
  },width);
}
function gray(...tones){return tones.map(t=>[t,t,t,255]);}
function uniform(n,rgba){return Array(n).fill(rgba);}
function sample() {
  let seed=726;
  const rand=()=>{ seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
  return Array.from({length:160*100},(_,i)=>{
    const tier=i<4000?0:i<12000?1:2;
    const base=[37,128,221][tier]+(rand()+rand()+rand()-1.5)*[13,34,13][tier];
    const d=[-9,20,11][tier];
    return [base+d+(rand()-.5)*17,base+(rand()-.5)*8,base-d+(rand()-.5)*22,255].map(n=>Math.round(Math.max(0,Math.min(255,n))));
  });
}
const portrait=sample();
const separated=uniform(4,[32,128,224,255]);
const overlap=[...uniform(10,[80,80,80,255]),...uniform(20,[80,80,140,255]),
  ...uniform(30,[80,140,200,255]), ...uniform(40,[220,220,220,255])]; // bin 20: R 60, G 30, B 10
async function show(root, data, width=Math.min(160,data.length),transparent=false) {
  assert.equal(data.length%width,0);
  await root.evaluate(({data,width})=>{
    const c=node('canvas'); c.width=width;c.height=data.length/4/width;
    c.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(data),width,c.height),0,0);
    document.querySelector('#probe').replaceChildren(inspectorHistogram(c.toDataURL()));
  },{data:data.flat(),width});
  const panel=root.locator('.tone-histogram');
  if(transparent) await panel.getByText('图片完全透明').waitFor();
  else await panel.locator('canvas').waitFor();
  return panel;
}
const stats=async p=>p.locator('[role=status] span').allTextContents();
const fmt=(avg,dark,bright)=>['平均亮度 '+avg,'暗部 '+dark+'%','高光 '+bright+'%'];
const mode=async p=>p.locator('select').inputValue();
const dot=(p,c)=>p.locator('button[data-channel='+c+']');
async function plotClick(p,bin,fraction) {
  const el=p.locator('canvas'), box=await el.boundingBox();
  await el.click({position:{x:(bin+.5)*box.width/64,y:box.height*fraction}});
}
async function pixels(p,bins=[8,32,56],y=.7) {
  return p.locator('canvas').evaluate((c,{bins,y})=> bins.map(b=>Array.from(c.getContext('2d').getImageData(Math.floor(c.width*(b+.5)/64),Math.floor(c.height*y),1,1).data)),{bins,y});
}
async function checkMode(panel,wanted) {
  assert.equal(await mode(panel),wanted);
  assert.deepEqual(await panel.locator('button[data-channel]').evaluateAll(bs=>bs.map(b=>b.getAttribute('aria-pressed'))),channels.map(c=>String(c===wanted)));
  const vals=await pixels(panel);
  for(const [index,c] of channels.entries()) {
    const [r,g,b,a]=vals[index];
    assert.equal(!!a,wanted==='rgb'||wanted===c, wanted+': '+c+' 像素 '+vals[index].join(','));
    if(a) assert.equal([r,g,b][index],Math.max(r,g,b));
  }
}
async function verifyStatistics(page) {
  const boundary=await show(page,gray(63,64,191,192));
  assert.deepEqual(await stats(boundary),fmt(128,'25.0','25.0'));
  pass('灰阶 63、64、191、192 分界清晰。首尾各占 25.0%。');
  for(const [px,d,l,avg] of [
    [[66,63,63,255],'0.0','0.0',64], // 63.6378
    [[65,63,63,255],'100.0','0.0',63], // 63.4252
    [[194,191,191,255],'0.0','100.0',192],
    [[193,191,191,255],'0.0','0.0',191]
  ]) assert.deepEqual(await stats(await show(page,[px])),fmt(avg,d,l));
  pass('彩色临界值按明度四舍五入后分区。');
  const weighted=await show(page,[[0,0,0,255],[255,255,255,128],[255,255,255,0]]);
  assert.deepEqual(await stats(weighted),fmt(85,'66.6','33.4'));
  assert.deepEqual((await pixels(weighted,[0,63],.30)).map(v=>!!v[3]),[true,false]);
  assert.deepEqual((await pixels(weighted,[0,63],.76)).map(v=>!!v[3]),[true,true]);
  pass('全透明像素忽略，半透明按不透明度计权。黑 255 和白 128 对应 66.6% 与 33.4%，峰高同步。');
  const empty=await show(page,[[0,0,0,0]],1,true);
  assert.equal(await empty.locator('canvas,select,button').count(),0);
  pass('完全透明样本有专门提示，无误导性的 0% 及空图。');
  const tiny=await show(page,[...gray(0,255),...uniform(9998,[128,128,128,255])],100);
  const labels=(await stats(tiny)).map(t=>t.replace(/\s/g,''));
  assert.deepEqual(labels,['平均亮度128','暗部<0.1%','高光<0.1%']);
  pass('各 1 / 10000 的极少暗部与高光标为 <0.1%。');
  const mono=await show(page,gray(128));
  assert.deepEqual(await stats(mono),fmt(128,'0.0','0.0'));
  for(const ch of channels){
    await dot(mono,ch).click();
    assert.equal(await mode(mono),ch);
  }
  pass('全灰样本保留真实零占比，三通道完全重合时均可通过色点切换。');
}
async function verifySelection(page) {
  const p=await show(page,separated);
  await checkMode(p,'rgb');
  const original=await stats(p);
  await plotClick(p,20,.55);
  await checkMode(p,'rgb');
  for(const [i,c] of channels.entries()){
    const bin=[8,32,56][i];
    await plotClick(p,bin,.6); await checkMode(p,c);
    await plotClick(p,bin,.6); await checkMode(p,'rgb');
  }
  pass('RGB 图中点击空白不误选，逐一点击红绿蓝区域呈现对应通道，复点恢复。像素与选择器一致。');
  for(const c of ['red','green','blue','blue']) {
    const next=(await mode(p))===c?'rgb':c;
    await dot(p,c).click();
    await checkMode(p,next);
  }
  pass('色点可直接独显、跨通道切换、再次点击恢复 RGB。');
  await dot(p,'red').focus();
  await page.keyboard.press('Enter'); await checkMode(p,'red');
  await page.keyboard.press('Tab'); await page.keyboard.press('Space'); await checkMode(p,'green');
  await page.keyboard.press('Space'); await checkMode(p,'rgb');
  pass('键盘 Enter、Tab、空格可独显、切换、复原，色点 aria-pressed 状态匹配。');
  for(const c of ['red','green','blue','luma','rgb']){
    await p.locator('select').selectOption(c);
    if(c==='luma'){
      assert.equal(await mode(p),'luma');
      const y=(32*2126+128*7152+224*722)/10000;
      const vals=await pixels(p,[8,32,56,Math.round(y)>>2]);
      assert.deepEqual(vals.map(v=>!!v[3]),[false,false,false,true]);
    } else await checkMode(p,c);
    assert.deepEqual(await stats(p),original);
  }
  pass('下拉选择五种模式均正常，亮度图显示实际亮度位置，各模式保留原图统计。');
  const q=await show(page,overlap);
  for(const [c,y] of [['red',.28],['green',.68],['blue',.94]]){
    await plotClick(q,20,y); assert.equal(await mode(q),c);
    await plotClick(q,20,.50); assert.equal(await mode(q),'rgb');
  }
  pass('同一位置 60、30、10 个样本形成三层重叠峰，分三次点击不同高度，均按包含点击点且上沿最近的通道选择。');
}
async function verifyLayout(page) {
  const p=await show(page,portrait);
  assert.deepEqual((await stats(p)).slice(1),['暗部 25.0%','高光 25.0%']);
  pass('合成样本 '+(await stats(p)).join(' · '));
  assert.equal(await p.locator('canvas').evaluate(e=>getComputedStyle(e).animationName),'none');
  await p.locator('summary').click({position:{x:28,y:14}});
  await p.locator('canvas').waitFor({state:'hidden'});
  await page.waitForFunction(()=>localStorage.getItem('jc.histogram')==='closed');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await p.locator('summary').click({position:{x:28,y:14}});
  await p.locator('canvas').waitFor();
  await page.waitForFunction(()=>localStorage.getItem('jc.histogram')==='open');
  assert.equal(await p.locator('canvas').count(),1);
  assert.equal(await p.locator('canvas').evaluate(e=>getComputedStyle(e).animationName),'tone-reveal');
  pass('折叠与展开状态分别写入，重新展开仅有一幅图。减少动态效果偏好生效。');
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const w of [308,248,200]){
    await page.locator('#probe').evaluate((el,w)=>el.style.width=w+'px',w);
    const issues=await p.evaluate(el=>{
      const rect=e=>e.getBoundingClientRect(), parent=rect(el);
      const widgets=Array.from(el.querySelectorAll('button,select,canvas,[role=status] span'));
      const errors=[];
      const label=document.createRange();
      label.selectNodeContents(el.querySelector('summary'));
      if(label.getBoundingClientRect().right > rect(widgets[0]).left) errors.push('控件遮挡标题');

      for(const [i,w] of widgets.entries()){
        const a=rect(w);
        if(!a.width || a.left<parent.left-1 || a.right>parent.right+1) errors.push(w.outerHTML);
        for(const other of widgets.slice(i+1)){
          const b=rect(other);
          if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)
            errors.push(w.tagName+' overlaps '+other.tagName);
        }
      }
      return errors;
    });
    assert.deepEqual(issues,[],'直方图宽度 '+w+' px 存在遮挡 '+issues);
    for(const c of channels){await dot(p,c).click(); assert.equal(await mode(p),c);}
    await dot(p,'blue').click(); assert.equal(await mode(p),'rgb');
  }
  await page.evaluate(()=>document.documentElement.dataset.theme='light');
  await plotClick(p,37,.35);
  assert.equal(await mode(p),'red');
  await plotClick(p,37,.35);
  assert.equal(await mode(p),'rgb');
  await page.evaluate(()=>document.documentElement.dataset.theme='dark');
  pass('浅色模式 200 px 窄面板内按图点选与复原正常。');
  pass('308、248、200 px 宽度下无越界或控件互相覆盖，三色点均可点击。');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  try {
    const errors=[];
    const context=await browser.newContext({viewport:{width:400,height:360},reducedMotion:'reduce',deviceScaleFactor:1.5});
    await context.route('**/*',r=>r.request().url()==='https://test.invalid/'?r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh" data-theme="dark"><body></body></html>'}):r.abort());
    async function blank(){
      const p=await context.newPage(); p.on('pageerror',e=>errors.push(e.message)); p.setDefaultTimeout(4000);
      await p.goto('https://test.invalid/');
      return p;
    }
    const page=await blank();
    await render(page);
    await verifyStatistics(page);
    await verifySelection(page);
    await verifyLayout(page);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
