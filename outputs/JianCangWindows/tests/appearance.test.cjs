'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { setImmediate } = require('node:timers/promises');

const source = readFileSync(join(__dirname, '../ui/appearance.js'), 'utf8');

function launch(system, profile = null) {
  const document = { documentElement: { dataset: {} } };
  const media = new EventTarget();
  media.matches = system === 'dark';
  const window = { matchMedia(query) {
    assert.equal(query, '(prefers-color-scheme: dark)');
    return media;
  } };
  const localStorage = { getItem(key) {
    assert.equal(key, 'jiancang.workspace.v1');
    return profile;
  } };
  runInNewContext(source, { window, document, localStorage });
  const first = document.documentElement.dataset.theme;
  const native = [], writes = [];
  const ui = window.jiancangAppearance;
  const state = { first, native, writes, ui, change(theme) {
    media.matches = theme === 'dark';
    media.dispatchEvent(new Event('change'));
  } };
  ui.bind({
    render(theme, following) {
      assert.equal(document.documentElement.dataset.theme, theme);
      Object.assign(state, { theme, following });
    },
    save() { writes.push(JSON.stringify(ui.snapshot())); },
    setNative(value) { native.push(value); },
  });
  return state;
}

test('new and malformed profiles use the current Windows color from first paint', async () => {
  for (const saved of [null, '{', '{}', '{"theme":"unknown","followSystemTheme":false}']) {
    const app = launch('dark', saved);
    assert.equal(app.first, 'dark');
    assert.equal(app.following, true);
    app.change('light');
    assert.equal(app.theme, 'light');
    app.change('dark');
    assert.equal(app.theme, 'dark');
    assert.equal(app.writes.length, 0);
    await setImmediate();
    assert.deepEqual(app.native, [null]);
    app.ui.toggleFollowing();
    app.change('light');
    assert.equal(app.theme, 'dark');
    assert.equal(app.following, false);
  }
});

test('upgrades follow Windows and preserve the old manual theme across workspace saves', () => {
  for (const [manual, system] of [['dark', 'light'], ['light', 'dark']]) {
    const app = launch(system, JSON.stringify({ theme: manual }));
    assert.equal(app.first, system);
    const next = launch(system, JSON.stringify(app.ui.snapshot()));
    next.ui.toggleFollowing();
    assert.equal(next.theme, manual);
    assert.equal(next.following, false);
    const restart = launch(system, next.writes.at(-1));
    assert.equal(restart.first, manual);
    assert.equal(restart.following, false);
  }
});

test('theme shortcut leaves auto mode and the switch releases native overrides in order', async () => {
  const app = launch('light');
  app.ui.toggle();
  assert.equal(app.theme, 'dark');
  assert.equal(app.following, false);
  app.change('dark');
  app.change('light');
  assert.equal(app.theme, 'dark');
  assert.equal(app.writes.length, 1);
  app.ui.setManual('light');
  app.ui.toggleFollowing();
  app.change('dark');
  assert.equal(app.theme, 'dark');
  assert.equal(app.following, true);
  await setImmediate();
  assert.deepEqual(app.native, [null, true, false, null]);
  const restart = launch('dark', app.writes.at(-1));
  assert.equal(restart.following, true);
  restart.ui.toggleFollowing();
  assert.equal(restart.theme, 'light');
});
