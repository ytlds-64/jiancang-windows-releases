// Exercise the Tauri bridge and UI in a browser. Never open real folders.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

function isolated(empty) {
  const library = { kind: 'local', directoryName: '示例', assets: [], collections: [] };
  const state = empty ? { libraries: [], catalogs: [], library: null } : {
    libraries: [{ id: 'qa', kind: 'local', root: 'C:/QA', status: 'available' }],
    catalogs: [{ libraryId: 'qa', library, revision: 1 }], library,
  };
  window.jiancang = new Proxy({ windowsCaption: true, getState: async () => state,
    importTasks: async () => ({ ok: true, summary: {} }), pendingExports: async () => ({ jobs: [] }) },
    { get: (o, k) => k in o ? o[k] : async () => ({ ok: false }) });
  const calls = window.requests = [];
  const routes = window.routes = [];
  window.addEventListener('jiancang-nas-archive-plan', event => routes.push(event.detail));
  const plan = window.testPlan = { source: '', target: '', enabled: false, release: false, running: false };
  const start = () => Object.assign(plan, { phase: '正在归档', running: true, done: 7, added: 6, skipped: 1, total: 20, error: '', pending: 0 });
  window.__TAURI__ = { core: { invoke: async (command, { name, args }) => {
    if (name === 'library:state') return { ...state, libraryRevision: 1 };
    if (name === 'desktop:status') return { libraryRevision: 1, nasArchive: plan.phase ? { ...plan } : null };
    if (!name?.startsWith('nas-archive:')) return {};
    calls.push({ command, name, args });
    if (window.failNext) {
      const reason = window.failNext;
      window.failNext = '';
      throw reason;
    }
    if (window.cancelNext) {
      window.cancelNext = false;
      return { cancelled: true };
    }
    switch (name) {
      case 'nas-archive:source': plan.source = 'C:\\iCloudDrive\\见藏'; plan.sourceId = 'icloud'; plan.release = false; break;
      case 'nas-archive:target': plan.target = '\\\\NAS\\工作室\\见藏'; plan.targetId = 'nas'; plan.release = false; break;
      case 'nas-archive:configure': Object.assign(plan, args[0]); if (args[0].enabled) start(); break;
      case 'nas-archive:run': start(); break;
      case 'nas-archive:cancel': window.stopping = true; break;
      case 'nas-archive:issues': {
        const offset = args[0].offset;
        const counts = { sourceMissing:24, targetCheck:1 };
        if (args[0].reason === 'targetCheck') return {generation:'test-round', counts, total:1,
          rows:[{id:'0', name:'素材 0', reason:'targetCheck', hasFile:true}]};
        return { generation:'test-round', counts, total:25, rows:Array.from({length:Math.min(24,25-offset)},(_,index)=>({
          id:String(index + offset), name:'素材 ' + (index + offset), reason:index+offset ? 'sourceMissing' : 'targetCheck',
          lastConfirmed:index+offset ? null : Date.now(), hasFile:!(index+offset),
        })) };
      }
      case 'nas-archive:location': return {ok:true};
      case 'nas-archive:status':
        if (window.stopping) {
          window.stopping = false;
          Object.assign(plan, { running: false, phase: '已取消', lastRun: Date.now() });
        }
        break;
      default: throw new Error('Unexpected command ' + name);
    }
    return { ...plan };
  } } };
}

(async () => {
  const app = pathToFileURL(path.join(__dirname, '../ui/index.html')).href;
  const bridge = fs.readFileSync(path.join(__dirname, '../tauri/frontend/tauri-platform.js'), 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  try {
    const errors = [];
    for (const empty of [true, false]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 },
        colorScheme: empty ? 'light' : 'dark', reducedMotion: empty ? 'no-preference' : 'reduce' });
      page.setDefaultTimeout(6000);
      page.on('pageerror', error => errors.push(error.stack));
      await page.route(/^https?:/, route => route.abort());
      await page.addInitScript({ content: '(' + isolated + ')(' + empty + ');\n' + bridge });
      await page.goto(app);
      await page.evaluate(() => window.jiancangTauriPlatform.ipcRenderer.invoke('library:state'));
      const field = id => page.locator('#nas-archive-' + id);
      const click = async id => {
        const before = await page.evaluate(() => window.requests.length);
        await field(id).click();
        if (id === 'accept') await page.waitForFunction(n => window.requests.length > n, before);
      };
      const confirm = async id => { await click(id); await click('accept'); };
      const last = () => page.evaluate(() => requests.at(-1));
      const proof = async (name, node = field('dialog')) => {
        if (process.env.NAS_PROOF) await node.screenshot({ path: path.join(process.env.NAS_PROOF, 'nas-' + name + '.png') });
      };
      const open = async () => {
        if (empty) await page.locator('#connect-nas-archive').click();
        else { await page.locator('#manage-libraries-button').click(); await click('button'); }
      };
      if (!empty) {
        await page.locator('#manage-libraries-button').click();
        await proof('manager', page.locator('#libraries-dialog'));
        await click('button');
      } else await open();
      assert.deepEqual(await last(), { command: 'library_command', name: 'nas-archive:status', args: [] });
      assert.ok(await field('target').isDisabled() && await field('run').isDisabled());
      assert.ok(await field('metadata').isDisabled() && !await field('metadata').isChecked());
      assert.ok(!await field('enabled').isChecked() && !await field('release').isChecked());
      if (empty) {
        await proof('setup');
        await click('close');
        await page.close();
        continue;
      }
      assert.equal(await field('dialog').evaluate(e => getComputedStyle(e).animationName), 'none');
      await page.evaluate(() => window.cancelNext = true);
      await click('source');
      assert.ok(await field('target').isDisabled());
      await click('source');
      await click('target');
      assert.match(await field('notice').textContent(), /立即.*新建/);
      await page.keyboard.press('Escape');
      assert.equal((await last()).name, 'nas-archive:source');
      await confirm('target');
      assert.ok(await field('run').isEnabled());
      assert.deepEqual(await page.evaluate(() => routes.at(-1)), {
        source: 'C:\\iCloudDrive\\见藏', target: '\\\\NAS\\工作室\\见藏', sourceId: 'icloud', targetId: 'nas',
      });
      const routeCount = await page.evaluate(() => routes.length);
      await click('metadata');
      assert.match(await field('notice').textContent(), /首次运行.*不覆盖/);
      await click('back');
      assert.ok(!await field('metadata').isChecked());
      assert.equal((await last()).name, 'nas-archive:target');
      await confirm('metadata');
      assert.deepEqual((await last()).args, [{ syncMetadata: true }]);
      assert.match(await field('source-title').textContent(), /可写入/);
      await click('release');
      assert.match(await field('notice').textContent(), /本次成功归档的新增原件.*重新下载/);
      await click('back');
      assert.ok(!await field('release').isChecked());
      assert.deepEqual((await last()).args, [{ syncMetadata: true }]);
      await confirm('release');
      assert.deepEqual((await last()).args, [{ release: true }]);
      await click('enabled');
      assert.match(await field('notice').textContent(), /iCloudDrive[\s\S]*NAS[\s\S]*释放/);
      await click('accept');
      assert.deepEqual((await last()).args, [{ enabled: true }]);
      assert.equal(await field('progress').evaluate(p => p.value), 7);
      for (const id of ['source', 'target', 'enabled', 'release', 'metadata']) assert.ok(await field(id).isDisabled());
      await proof('running');
      await page.evaluate(() => Object.assign(testPlan, {
        phase: '正在核验', done: 55, total: 1092, existing: 48, added: 7, pending: 1037, skipped: 0, stageDone: 7, stageTotal: 7,
      }));
      await field('status').filter({hasText:'已确认 55 / 1,092 份 · 5.0%'}).waitFor();
      assert.match(await field('counts').textContent(), /已有 48.*新增 7.*待处理 1,037/);
      assert.equal(await field('progress').evaluate(p => p.max), 1092);
      await page.evaluate(() => Object.assign(testPlan, {existing:0,stageDone:0,stageTotal:0}));
      await confirm('run');
      assert.equal((await last()).name, 'nas-archive:cancel');
      assert.equal(await field('run').textContent(), '正在停止…');
      await field('status').filter({ hasText: '已取消' }).waitFor();
      assert.equal(await page.evaluate(() => routes.length), routeCount);
      assert.ok(await field('source').isDisabled() && await field('enabled').isChecked());
      await click('enabled');
      assert.deepEqual((await last()).args, [{ enabled: false }]);
      await click('release');
      assert.deepEqual((await last()).args, [{ release: false }]);
      await page.evaluate(() => window.failNext = '请先暂停源库的双向同步。');
      await confirm('run');
      assert.match(await field('error').textContent(), /暂停源库/);
      await confirm('run');
      await page.evaluate(() => Object.assign(testPlan, {
        phase: '等待重试', running: false, pending: 2, lastRun: Date.now(), error: 'NAS 已断开',
      }));
      await field('error').filter({ hasText: 'NAS 已断开' }).waitFor();
      assert.equal(await field('run').textContent(), '重试归档');
      await proof('error');
      await page.evaluate(() => Object.assign(testPlan, {generation:'test-round', pending:25, needsAttention:false, error:'', total:80, done:55, existing:48, added:7, skipped:0, phase:'等待重试'}));
      await click('close');
      await open();
      await field('issue-summary').waitFor();
      assert.equal(await page.evaluate(() => requests.some(item => item.name === 'nas-archive:issues')), false);
      await click('issue-summary');
      await field('issue-list').locator('li').first().waitFor();
      assert.equal(await field('issue-list').locator('li').count(),24);
      assert.match(await field('issue-list').innerText(), /NAS 副本读取或校验未通过/);
      await field('issue-list').locator('button').first().click();
      assert.deepEqual((await last()).args,[{id:'0',generation:'test-round'}]);
      await proof(empty ? 'issues-light' : 'issues-dark');
      await field('reason').selectOption('targetCheck');
      await field('issue-note').filter({hasText:'1–1 / 1'}).waitFor();
      assert.equal(await field('issue-list').locator('li').count(),1);
      await field('reason').selectOption('');
      await field('issue-note').filter({hasText:'1–24 / 25'}).waitFor();
      await click('next');
      await field('issue-list').getByText('素材 24',{exact:true}).waitFor();
      assert.ok(await field('next').isDisabled());
      await click('previous');
      await field('issue-list').getByText('素材 0',{exact:true}).waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await field('issues').evaluate(node => node.open),false);
      assert.ok(await field('dialog').isVisible());
      await page.evaluate(() => Object.assign(testPlan,{generation:'',needsAttention:false}));
      await confirm('run');
      await page.evaluate(() => Object.assign(testPlan, { phase: '归档完成', running: false,
        target: 'D:/' + '路径很长'.repeat(19), added: 12, skipped: 8, retained: 2, metadataToSource: 3, metadataToTarget: 1, conflicts: 2, lastRun: Date.now() }));
      await field('status').filter({ hasText: '归档完成' }).waitFor();
      assert.match(await field('counts').textContent(), /新增 12.*跳过 8.*保留本机副本 2/);
      assert.match(await field('sync').textContent(), /写入 iCloud 3 项.*写入 NAS 1 项.*2 处冲突/);
      await page.setViewportSize({ width: 405, height: 485 });
      assert.ok(await field('dialog').evaluate(d => [d, d.querySelector('.nas-archive-body'), d.querySelector('footer')]
        .every(n => n.scrollWidth <= n.clientWidth && n.getBoundingClientRect().bottom <= innerHeight)));
      await proof('compact');
      await click('metadata');
      assert.deepEqual((await last()).args, [{ syncMetadata: false }]);
      assert.match(await field('source-title').textContent(), /只读/);
      await click('close');
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate(() => window.failNext = '读取失败');
      await open();
      assert.equal(await field('run').textContent(), '重新读取');
      await click('run');
      assert.ok(await field('source').isEnabled());
      await confirm('run');
      await click('close');
      const requests = await page.evaluate(() => window.requests.length);
      await page.waitForTimeout(900);
      assert.equal(await page.evaluate(() => window.requests.length), requests);
      await page.locator('#background-tasks-button').click();
      await page.locator('#background-archive-status').filter({ hasText: '正在归档 · 已确认 7 / 20' }).waitFor();
      await page.evaluate(() => Object.assign(testPlan, { running: false, phase: '等待重试', error: '网络不可用' }));
      await page.locator('#background-archive-status').filter({ hasText: '网络不可用' }).waitFor();
      assert.equal(await page.locator('#background-tasks-button').getAttribute('data-failures'), 'true');
      await proof('background', page.locator('#background-tasks-dialog'));
      await page.locator('#background-open-archive').click();
      assert.equal(await field('error').textContent(), '网络不可用');
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('PASS NAS archive UI and Tauri IPC mock: setup, consent, cancellation, polling, retries, locks, route changes, reduced motion, narrow viewport, background tasks.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
