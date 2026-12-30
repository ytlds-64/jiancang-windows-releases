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

  let activeReveal;
  function clearReveal() {
    activeReveal = undefined;
    const root = document.documentElement;
    delete root.dataset.themePainting;
    delete root.dataset.themeReveal;
    for (const name of ['x', 'y', 'radius']) root.style.removeProperty('--reveal-' + name);
  }

  function reveal(origin) {
    if (activeReveal) {
      activeReveal.skipTransition();
      clearReveal();
    }
    const root = document.documentElement;
    const target = following ? systemTheme() : manual;
    if (!origin || root.dataset.theme === target || !document.startViewTransition ||
        document.hidden || window.matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) {
      paint();
      return;
    }
    const x = Math.max(0, Math.min(innerWidth, origin.left + origin.width / 2));
    const y = Math.max(0, Math.min(innerHeight, origin.top + origin.height / 2));
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 2;
    root.style.setProperty('--reveal-x', x + 'px');
    root.style.setProperty('--reveal-y', y + 'px');
    root.style.setProperty('--reveal-radius', radius + 'px');
    root.dataset.themeReveal = target;
    root.dataset.themePainting = '';
    // A skipped transition may still invoke its update. Only the latest request owns the DOM.
    let transition;
    try {
      transition = document.startViewTransition(() => {
        if (activeReveal === transition) paint();
      });
    } catch {
      clearReveal();
      paint();
      return;
    }
    activeReveal = transition;
    const resumeMotion = () => {
      if (activeReveal === transition) delete root.dataset.themePainting;
    };
    transition.ready.then(resumeMotion, resumeMotion);
    const finish = () => {
      if (activeReveal !== transition) return;
      if (root.dataset.theme !== target) paint();
      clearReveal();
    };
    transition.finished.then(finish, finish);
  }

  function apply(origin) {
    reveal(origin);
    // Never pass the resolved system color back as a forced window theme.
    // Release the override when following so WebView2 can report changes.
    const override = following ? null : manual === 'dark';
    nativeUpdate = nativeUpdate.then(() => listeners.setNative(override)).catch(() => {});
  }

  function setManual(theme, origin) {
    if (!['light', 'dark'].includes(theme)) return;
    manual = theme;
    following = false;
    apply(origin);
    listeners.save();
  }

  paint();
  return {
    storageKey,
    snapshot: () => ({ theme: manual, followSystemTheme: following }),
    bind(callbacks) {
      listeners = callbacks;
      media.addEventListener('change', () => { if (following) reveal(); });
      apply();
    },
    setManual,
    toggle(origin) {
      const current = following ? systemTheme() : manual;
      setManual(current === 'dark' ? 'light' : 'dark', origin);
    },
    toggleFollowing(origin) {
      if (following) return setManual(manual ?? systemTheme(), origin);
      following = true;
      apply(origin);
      listeners.save();
    },
  };
})();
