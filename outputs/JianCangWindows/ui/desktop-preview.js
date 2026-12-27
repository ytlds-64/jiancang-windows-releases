'use strict';

(() => {
  const get = id => document.getElementById(id);
  const host = get('stage');
  const origin = location.protocol === 'https:' ? 'https://jiancangmedia.localhost' : 'jiancangmedia://localhost';
  let sequence = 0, pdf, timer, pointerTimer, presented = false, switching = false;
  const command = action => window.__TAURI__.core.invoke('preview_command', { action });
  function notify(message) {
    const box = get('message');
    box.textContent = String(message);
    box.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { box.hidden = true; }, 2500);
  }
  function button(label, icon, style, click) {
    const node = document.createElement('button');
    node.className = style;
    node.textContent = label || (icon === 'chevronLeft' ? '‹' : '›');
    node.onclick = click;
    return node;
  }
  let clock = null;
  function followPlayback(media, path) {
    if (!window.BroadcastChannel) return;
    const channel = clock = new BroadcastChannel('jiancang.playback.v1' + path);
    media.addEventListener('loadedmetadata', () => {
      if (clock === channel) channel.postMessage('ready');
    });
    let blocked = false;
    channel.onmessage = ({data}) => {
      if (clock !== channel || !host.contains(media) || !media.readyState) return;
      if (data?.action === 'release') {
        media.pause();
        media.controls = true;
        return;
      }
      if (data?.action !== 'clock' || !Number.isFinite(data.time) || data.time < 0 ||
          !Number.isFinite(data.rate) || data.rate < 0.0625 || data.rate > 16) return;
      media.muted = true;
      media.controls = blocked;
      media.playbackRate = data.rate;
      if (data.paused) media.pause();
      if (Math.abs(media.currentTime - data.time) > (data.paused || data.seek ? 0.015 : 0.32)) {
        media.currentTime = data.time;
      }
      if (!data.paused && media.paused && !blocked) {
        media.play().catch(error => {
          if (error.name === 'NotAllowedError' && clock === channel) {
            blocked = true;
            media.controls = true;
            notify('请在副屏点击播放，以继续同步。');
          }
        });
      }
    };
  }
  function dispose() {
    clock?.close();
    clock = null;
    pdf?.dispose();
    pdf = null;
    window.disposeJianCangTextPreview(host);
    for (const player of host.querySelectorAll('audio,video')) {
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
    host.replaceChildren();
  }
  async function setPresentation(next) {
    if (switching || presented === next) return;
    switching = true;
    try {
      await command(next ? 'present' : 'restore');
      presented = next;
      document.body.classList.toggle('clean-review', presented);
      get('present').setAttribute('aria-pressed',String(presented));
    } catch (error) { notify(error); }
    finally { switching = false; }
  }
  async function show() {
    const ticket = ++sequence;
    // Leave the current still in place until its successor is decoded.
    if (!host.querySelector(':scope > img')) dispose();
    const item = await command('current');
    if (ticket !== sequence) return;
    if (item.present) void setPresentation(true);
    if (item.kind !== 'image') dispose();
    const caption = () => {
      get('name').textContent = item.name;
      get('ordinal').textContent = item.position > 0 && item.position <= item.total ? item.position + ' / ' + item.total : '';
    };
    if (item.kind !== 'image') caption();
    const url = origin + '/' + item.role + item.path;
    const failed = text => {
      if (ticket !== sequence) return;
      caption();
      host.textContent = text || '暂时无法预览，请检查原件。';
    };
    if (item.kind === 'pdf') {
      pdf = window.mountJianCangPdfPreview(host, { url, asset: { byteCount:item.bytes },
        makeButton:button, onError:failed, initialPage:1, onPage:()=>{} });
      return;
    }
    if (item.kind === 'document') {
      window.mountJianCangTextPreview(host, { url, makeButton:button, notify,
        copy:async () => { await navigator.clipboard.writeText(host.querySelector('textarea').value); return { ok:true }; },
        showError:() => failed() });
      return;
    }
    const image = item.kind === 'image';
    const media = document.createElement(image ? 'img' : item.kind);
    if (image) {
      media.alt = item.name;
      media.decoding = 'async';
      media.src = url;
      try { await media.decode(); }
      catch {
        if (ticket !== sequence) return;
        if (item.role === 'thumbnail') { failed(); return; }
        media.src = origin + '/thumbnail' + item.path;
        try { await media.decode(); } catch { failed(); return; }
      }
      if (ticket !== sequence) return;
      host.replaceChildren(media);
      caption();
      return;
    } else {
      media.controls = true;
      media.preload = 'metadata';
      if (item.kind === 'video') {
        media.poster = origin + '/thumbnail' + item.path;
        followPlayback(media,item.path);
      }
    }
    media.addEventListener('error', () => {
      if (!host.contains(media)) return;
      failed();
    });
    host.replaceChildren(media);
    media.src = url;
  }
  const run = action => void command(action).catch(notify);
  for (const id of ['prev','next','screen']) get(id).onclick = () => run(id);
  get('present').onclick = () => void setPresentation(!presented);
  host.addEventListener('dblclick', event => {
    if (event.target === host || event.target.tagName === 'IMG') void setPresentation(!presented);
  });
  host.addEventListener('pointermove', () => {
    if (!presented) return;
    document.body.classList.add('active-pointer');
    clearTimeout(pointerTimer);
    pointerTimer = setTimeout(() => document.body.classList.remove('active-pointer'), 1200);
  });
  window.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input,textarea')) return;
    if (event.target.matches?.('audio,video') && event.key.startsWith('Arrow')) return;
    if (event.key.toLowerCase() === 'f' || event.key === 'Escape' && presented) {
      event.preventDefault();
      if (!event.repeat) void setPresentation(!presented);
      return;
    }
    const action = { ArrowLeft:'prev', ArrowRight:'next', Escape:'close', m:'screen' }[event.key];
    if (action && !event.repeat) { event.preventDefault(); run(action); }
  });
  window.addEventListener('pagehide', () => { ++sequence; clearTimeout(pointerTimer); dispose(); });
  window.addEventListener('preview-change', () => void show().catch(notify));
  void show().catch(notify);
})();
