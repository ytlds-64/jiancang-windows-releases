// Real renderer and controls, with deterministic snapshots and queue events.
'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true });
  try {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const page = await browser.newPage({viewport:{width:1440,height:900}, reducedMotion});
      page.setDefaultTimeout(3500);
      const errors = [];
      page.on('pageerror',e=>{errors.push(e.message); console.error(e.message);});
      await page.route(/^https?:/,r=>r.abort());
      await page.addInitScript(()=>{
        const photo = i => ({id:String(i).padStart(64,'0'), name:(i<500?'Photo ':'New ')+i, kind:'image',
          extension:'webp', available:true, thumbnailAvailable:false, collectionIds:[],tags:[],
          width:900, height:960+i%3*200,byteCount:2350,createdAt:1710000000000+i});
        const incoming = Array.from({length:150},(_,i)=>photo(i+501));
        const assets = Array.from({length:160},(_,i)=>photo(i+1));
        const other = incoming.slice(0,2); // Identical IDs in another library.
        let revision=1, signal, publish, batchId='batch1', libraryId='one';
        const state=()=>{
          const library={kind:'local',directoryName:'QA',collections:[],assets:assets.slice()};
          return {libraries:[{id:'test',libraryId,name:'A',kind:'local',root:'C:/test',available:true},
            {id:'other',libraryId:'two',name:'B',kind:'local',root:'C:/other',available:true}],
            catalogs:[{libraryId:'test',library,revision},{libraryId:'other',library:{...library,assets:other},revision:1}],library};
        };
        window.retries=[];
        const receipt={ok:true,targetId:'test',batchId,libraryId,total:154,pending:154,duplicates:0,failed:0,added:0};
        window.finishBatch=()=>{
          Object.assign(receipt,{pending:0,duplicates:2,failed:1,failedIds:["failed-31"],added:150,newIds:incoming.map(asset=>asset.id)});
          signal(['test']);
        };
        window.publishBatch=()=>{assets.unshift(...incoming);revision++;publish(state());};
        window.nextBatch=()=>{batchId='batch2';};
        window.replaceLibrary=()=>{libraryId='replacement';revision++;publish(state());};
        window.jiancang=new Proxy({windowsCaption:true,getState:async()=>state(),
          onStateChange:f=>{publish=f;},onImportChange:f=>{signal=f;},
          retryImport:async(id,key)=>{ window.retries.push([id,key]);return {ok:true}; },
          chooseImport:async id=>({ok:id==='test',queued:batchId==='batch1'?154:1,batchId,tasks:[]}),
          importTasks:async(id,o)=>o?.batchReceipt?
            (o.batchReceipt==='batch1'?{...receipt}:{...receipt,batchId:'batch2',total:1,added:0,failed:0,duplicates:1,newIds:[]}):
            {ok:true,tasks:[],summary:{pending:0,failed:0,running:0,done:0}}
        },{get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
      });
      await page.goto(pathToFileURL(path.resolve(process.env.U || path.join(__dirname,'../ui'),'index.html')).href);
      await page.locator('#asset-grid .asset-card').first().waitFor();
      const start=async()=>{
        await page.locator('#local-import-button').evaluate(button=>button.click());
        await page.locator('#local-import-files').click();
        await page.locator('#local-import-dialog').waitFor({state:'hidden'});
      };
      const view=()=>page.evaluate(()=>({search:searchInput.value,filter:assetFilters.kind,
        current:selectedId,top:scrollingGallery.scrollTop,count:visibleAssets.length,section,collectionId}));
      await page.locator('#search-input').fill('Photo');
      await page.waitForFunction(()=>visibleAssets.length===160);
      await page.evaluate(()=>{assetFilters.kind='image';resetGallery();scrollingGallery.scrollTop=1250;});
      await page.waitForTimeout(250);
      await page.evaluate(()=>selectAsset(visibleAssets[31].id));
      const original=await view();
      assert.ok(original.current && original.top>1000);
      await start();
      const receipt=page.locator('.import-receipt');
      const action=receipt.locator('.intake-show');
      await receipt.waitFor();
      assert.match(await receipt.innerText(),/正在导入/);
      assert.deepEqual(await view(),original);
      await page.evaluate(()=>window.finishBatch());
      await action.waitFor();
      assert.equal(await action.isDisabled(),true);
      assert.match(await receipt.innerText(),/新增 150 · 重复 2 · 失败 1 · 取消 1/);
      await page.evaluate(()=>window.publishBatch());
      await page.waitForFunction(()=>!document.querySelector('.intake-show').disabled);
      assert.deepEqual(await view(),original);
      await receipt.locator('.intake-retry').click();
      assert.deepEqual(await page.evaluate(()=>window.retries),[['test','failed-31']]);
      const more=receipt.locator('.intake-more');
      await more.click();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Escape');
      assert.ok(await more.evaluate(el=>el===document.activeElement));
      await more.click();
      await page.getByRole('button',{name:'按导入顺序演示'}).click();
      assert.equal(await page.locator('.show-index').innerText(),'1 / 150');
      await page.keyboard.press('Escape');
      assert.deepEqual(await view(),original);
      for (const how of ['escape','return','back']) {
        await action.click();
        assert.equal(await page.locator('#gallery-title').textContent(),'本次新增');
        assert.equal((await view()).count,150);
        assert.ok(await page.evaluate(()=>visibleAssets.every(a=>a.sourceLibraryId==='test'&&a.name.startsWith('New '))));
        if (how==='escape') await page.keyboard.press('Escape');
        if (how==='return') await action.click();
        if (how==='back') await page.locator('#browse-back').evaluate(button=>button.click());
        await page.waitForTimeout(250);
        assert.deepEqual(await view(),original);
      }
      await page.evaluate(()=>window.nextBatch());
      await start();
      assert.match(await receipt.innerText(),/新增 0 · 重复 1 · 失败 0/);
      assert.equal(await action.isVisible(),false);
      await receipt.locator('.intake-prev').click();
      await action.click();
      await page.evaluate(()=>window.replaceLibrary());
      assert.equal(await receipt.isVisible(),false);
      assert.deepEqual(await view(),original);
      assert.deepEqual(errors,[]);
      console.log('PASS receipt · 154 items, query, filter, selection, scroll, scope, history, replacement · '+reducedMotion);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
