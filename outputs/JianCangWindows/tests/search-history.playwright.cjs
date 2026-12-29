'use strict';
// Use a temporary user profile and the full gallery, including its global Escape handler.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  try {
    for (const reducedMotion of ['reduce','no-preference']) {
      const page = await browser.newPage({viewport:{width:1250,height:800},reducedMotion});
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route(/^https?:/,route=>route.abort());
      await page.addInitScript(()=>{
        const assets=['日落','海面','日落 海面'].map((name,i)=>({
          id:String(i+1).padStart(64,'0'), name, kind:'image', extension:'webp',available:true,
          thumbnailAvailable:false,collectionIds:[],tags:[],width:900,height:1200,byteCount:2350
        }));
        const library={kind:'local',directoryName:'QA',collections:[],assets};
        const state={libraries:[{id:'test',kind:'local',root:'C:/test',available:true}],
          catalogs:[{libraryId:'test',library,revision:1}],library};
        window.jiancang=new Proxy({windowsCaption:true,getState:async()=>state},
          {get:(o,k)=>k in o?o[k]:async()=>({ok:false})});
      });
      await page.goto(pathToFileURL(path.resolve(__dirname,'../ui/index.html')).href);
      const input=page.locator('#search-input');
      const menu=page.locator('#search-options');
      await input.waitFor({state:'visible'});
      for(const query of ['海面','日落','日落 海面']) {await input.fill(query);await input.press('Enter');}
      const height=()=>page.locator('#gallery-scroll').evaluate(el=>el.getBoundingClientRect().top);
      const before=await height();
      await input.press('ArrowUp');
      await menu.waitFor({state:'visible'});
      const focused=()=>page.evaluate(()=>document.activeElement.title);
      assert.equal(await focused(),'日落 海面');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(),'日落');
      await page.keyboard.press('Delete');
      assert.equal(await focused(),'海面');
      assert.equal(await menu.locator('.recent-search-option').count(),2);
      await page.keyboard.press('Escape');
      await menu.waitFor({state:'hidden'});
      assert.equal(await input.inputValue(),'日落 海面');
      assert(await input.evaluate(el=>el===document.activeElement));
      await input.press('ArrowUp');
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      assert.equal(await input.inputValue(),'海面');
      await input.press('ArrowUp');
      await menu.locator('.recent-search-remove').first().click();
      assert.equal(await menu.locator('.recent-search-option').count(),1);
      await page.keyboard.press('Delete');
      await menu.waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('jiancang.asset-search.v1'))),[]);
      assert.equal(await input.inputValue(),'海面');
      assert.equal(await height(),before);
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('PASS recent queries, restore, individual deletion and gallery position · '+reducedMotion);
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
