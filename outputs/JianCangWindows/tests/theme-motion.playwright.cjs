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
      const page = await browser.newPage({viewport:{width:1250,height:800},colorScheme:"light",reducedMotion});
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
        window.transitions = [];
        const start = document.startViewTransition.bind(document);
        document.startViewTransition = update => {
          const transition = start(update);
          window.transitions.push(transition);
          return transition;
        };
      });
      await page.goto(pathToFileURL(path.resolve(__dirname,'../ui/index.html')).href);
      const input=page.locator('#search-input');
      await input.fill('海面');
      await input.press('Enter');
      await page.locator('[data-app-menu-trigger]:visible').first().click();
      const command=page.locator('[data-app-command="theme-button"]');
      const rect=await command.boundingBox();
      await command.click();
      const settle=async()=>page.evaluate(async()=>{
        await Promise.all(window.transitions.map(t=>t.finished));
        const root=document.documentElement;
        return [root.dataset.theme,root.dataset.themeReveal || '',root.style.getPropertyValue('--reveal-radius')];
      });
      if(reducedMotion==='no-preference') {
        const actual=await page.evaluate(async()=>{
          await window.transitions[0].ready;
          const root=document.documentElement;
          const animation=root.getAnimations({subtree:true}).find(a=>a.animationName==='shelf-reveal');
          const sidebar = document.querySelector('.sidebar');
          return [animation?.effect.getTiming().duration,parseFloat(root.style.getPropertyValue('--reveal-x')),
            getComputedStyle(sidebar).backgroundColor, document.querySelector('#app-menu').getClientRects().length];
        });
        assert.equal(actual[0],380);
        assert.equal(actual[3],0);
        await settle();
        assert.equal(actual[2],await page.locator('.sidebar').evaluate(el=>getComputedStyle(el).backgroundColor));
        assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-theme-painting')),false);
        assert.ok(Math.abs(actual[1]-(rect.x+rect.width/2))<2);
      } else assert.equal(await page.evaluate(()=>window.transitions.length),0);
      assert.deepEqual(await settle(),['dark','','']);
      assert.equal(await input.inputValue(),'海面');
      await input.focus();
      await page.evaluate(()=>{
        const origin=document.querySelector('#search-input').getBoundingClientRect();
        window.jiancangAppearance.toggle(origin);
        window.jiancangAppearance.toggle(origin);
        window.jiancangAppearance.toggle(origin);
      });
      assert.deepEqual(await settle(),['light','','']);
      assert.equal(await input.evaluate(e=>e===document.activeElement),true);
      await page.emulateMedia({colorScheme:'dark'});
      await page.reload();
      await input.waitFor({state:'visible'});
      assert.deepEqual(await settle(),['light','','']);
      await page.evaluate(()=>window.jiancangAppearance.toggleFollowing());
      assert.deepEqual(await settle(),['dark','','']);
      await page.emulateMedia({colorScheme:'light'});
      await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
      assert.equal(await page.evaluate(()=>window.transitions.length),0);
      await page.evaluate(()=>{
        document.startViewTransition=undefined;
        window.jiancangAppearance.toggle(document.querySelector('#search-input').getBoundingClientRect());
      });
      assert.deepEqual(await settle(),['dark','','']);
      assert.deepEqual(errors,[]);
      console.log('PASS appearance reveal, interruption, keyboard focus, persistence, system & fallback:',reducedMotion);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
