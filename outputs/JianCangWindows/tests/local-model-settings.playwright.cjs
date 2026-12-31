// Test only synthetic service responses. No credentials, personal media or network.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addScriptTag({path: require.resolve('../ui/asset-suggestions.js')});
    await page.evaluate(async () => {
      window.calls = [];
      const bridge = {
        suggestionSettings: async () => ({provider:'compatible', profiles:{}}),
        listLocalSuggestionModels: async input => {
          calls.push(input);
          if (input.probe) return {matched:true};
          if (input.endpoint.includes('18082')) return new Promise(resolve => { window.finish = resolve; });
          return [{id:'demo',state:'sleeping',vision:true}];
        },
      };
      await window.createJianCangAssetSuggestions({bridge,glyph:()=>document.createElement('i')}).settings();
    });
    const form = page.locator('#asset-suggestion-settings');
    const url = form.locator('input[type=url]');
    const key = form.locator('input[type=password]');
    const list = form.locator('.ai-model-selection');
    const click = name => form.getByRole('button',{name,exact:true}).click();
    await url.fill('http://127.0.0.1:18081/v1');
    await click('测试连接并读取模型');
    await list.selectOption('demo');
    assert.match(await form.innerText(), /休眠.*支持图片/);
    await click('验证图片输入');
    assert.equal(await page.evaluate(() => calls.length), 1);
    await click('发送测试图');
    assert.match(await form.innerText(), /识别正确/);
    await key.fill('test-only');
    await url.fill('http://localhost:18082/v1');
    assert.equal(await key.inputValue(),'');
    await click('测试连接并读取模型');
    await click('取消检测');
    await page.evaluate(() => window.finish([{id:'stale'}]));
    assert.ok(await list.isHidden());
    assert.deepEqual(errors,[]);
    console.log('PASS model selection, probe consent, credential reset, stale results');
  } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode = 1;});
