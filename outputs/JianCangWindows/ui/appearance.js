'use strict';

// Run before stylesheets so the first frame uses the appropriate palette.
window.jiancangAppearance = (() => {
  const storageKey = 'jiancang.workspace.v1';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const systemTheme = () => media.matches ? 'dark' : 'light';
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  // An older workspace only stored "theme". Keep it as the manual choice,
  // but opt into Windows appearance until the user explicitly opts out.
  let manual = ['light', 'dark'].includes(saved?.theme) ? saved.theme : null;
  let following = saved?.followSystemTheme !== false || !manual;
  let listeners;
  let nativeUpdate = Promise.resolve();

  function paint() {
    const theme = following ? systemTheme() : manual;
    document.documentElement.dataset.theme = theme;
    listeners?.render(theme, following);
  }

  function apply() {
    paint();
    // Never pass the resolved system color back as a forced window theme.
    // Release the override when following so WebView2 can report changes.
    const override = following ? null : manual === 'dark';
    nativeUpdate = nativeUpdate.then(() => listeners.setNative(override)).catch(() => {});
  }

  function setManual(theme) {
    if (!['light', 'dark'].includes(theme)) return;
    manual = theme;
    following = false;
    apply();
    listeners.save();
  }

  paint();
  return {
    storageKey,
    snapshot: () => ({ theme: manual, followSystemTheme: following }),
    bind(callbacks) {
      listeners = callbacks;
      media.addEventListener('change', () => { if (following) paint(); });
      apply();
    },
    setManual,
    toggle() {
      setManual(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    },
    toggleFollowing() {
      if (following) return setManual(manual ?? systemTheme());
      following = true;
      apply();
      listeners.save();
    },
  };
})();
