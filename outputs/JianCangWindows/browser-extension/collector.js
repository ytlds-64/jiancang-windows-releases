'use strict';

(() => {
  if (globalThis.jiancangCollectorListening) return;
  globalThis.jiancangCollectorListening = true;
  const inputListeners = new AbortController();
  const dragOpenDelay = 105;
  const douyin = /^(?:[a-z0-9-]+\.)*douyin\.com$/i.test(location.hostname);
  const socialHosts = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i;
  const social = socialHosts.test(location.hostname);
  const xiaohongshu = /^(?:www\.|m\.)?xiaohongshu\.com$/i.test(location.hostname);
  const xhsNotePath = /^\/(?:explore|discovery\/item|search_result)\/[a-f\d]{24}\/?$/i;
  const xhsCarouselSelector = '[class*="note-slider"], .swiper, .swiper-container';
  const xhsNoteSelector = '#noteContainer, .note-detail-mask, .note-item';
  const articleSelector = 'article, [role="article"]';
  const minimumSlideSide = 150;
  const batchImageLimit = 40;
  const batchDraftLimit = 80;
  let collector;
  let automatic = false;
  let modeAnnounced = false;
  let imageURL = '';
  let imageDetails;
  function descriptionForImage(image) {
    return [image.alt, image.title, image.getAttribute?.('aria-label'), image.closest?.('figure')?.querySelector?.('figcaption')?.textContent]
      .find(value => value?.trim())?.trim().slice(0, 140);
  }
  // A feed can keep several players mounted. Resolve the actual image's post
  // at the start of the gesture, never the tab title or the first slide on the page.
  const dyPostSelector = '[data-e2e="feed-active-video"],[data-e2e="feed-video"],[data-e2e="note-detail"],.feed-active-video,.sliderVideo,article,[role="article"]';
  const dyExcluded = 'aside,[data-e2e*="comment"],[class*="comment-list"],.detailrelatedVideoCard,.related-list-item-in-small-card';
  function douyinCaption(raw) {
    const text = raw?.replace(/[\u200b\u200e\u200f\ufeff]/g, '').trim().replace(/\s+/g, ' ')
      .replace(/\s*[-_|]\s*抖音(?:\s*[-_|]\s*记录美好生活)?$/, '')
      .replace(/(?:展开|收起)$/, '').trim();
    if (!text || /^(?:图片|图文|视频|抖音|抖音关注|关注|评论|推荐|点赞|收藏|分享|转发|看相关|点击推荐|识别画面|展开|收起|记录美好生活|image|photo|slide)(?:\s*\d+)?$/i.test(text) ||
        /~tplv-|^https?:|^[a-z0-9_-]{24,}(?:\.\w+)?$/i.test(text)) return;
    return text.slice(0, 1800).replace(/[\uD800-\uDBFF]$/, '');
  }

  const dyAuthor = '[data-e2e*="author"],a[href*="/user/"],[class*="author" i]';
  const dyActions = 'button,[role="button"],[hidden],[aria-hidden="true"],script,style,[data-e2e*="action"],[data-e2e*="toolbar"]';
  const dyStamp = /^(?:@[^\n]{1,100}?)?\s*[·•]?\s*(?:\d{1,2}月\d{1,2}日|\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?|\d+\s*(?:分钟|小时|天)前|刚刚|昨天)(?:\s*\d{1,2}:\d{2})?\s*[·•]?\s*图文\s*$/;
  // innerText drops emoji rendered as inline images. Walk only the local
  // description so an avatar's alt or a comment cannot become a title.
  function captionText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (!(node instanceof Element) || node.matches(dyExcluded + ',' + dyActions)) return '';
    if (node.matches('br')) return '\n';
    if (node.matches('img,[role="img"]')) {
      const alt = node.alt || node.getAttribute('aria-label') || node.title || '';
      return /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(alt) ? alt : '';
    }
    if (node.matches('[style]') && node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return '';
    return Array.from(node.childNodes, captionText).join('');
  }

  function nextToAuthor(root, belongs) {
    const candidates = new Set();
    const header = node => dyStamp.test(node.innerText?.trim()) ||
      dyStamp.test(node.innerText?.trim().replace(/^[^·•\n]{1,100}[·•]/, ''));
    // The recommendation feed sometimes uses generated class names and
    // renders only an author/date row followed by an unlabelled caption.
    const anchors = [...root.querySelectorAll(dyAuthor)];
    if (!anchors.length) {
      for (const node of root.querySelectorAll('span,div,p')) {
        if (Array.from(node.childNodes).some(n => n.nodeType === Node.TEXT_NODE && n.nodeValue.includes('图文'))) anchors.push(node);
      }
    }
    for (const anchor of anchors) {
      if (!belongs(anchor) || anchor.closest(dyActions)) continue;
      let row = anchor;
      for (let depth = 0; depth < 5 && row && row !== root; depth++, row = row.parentElement) {
        if (!header(row) || !row.nextElementSibling) continue;
        const next = row.nextElementSibling;
        if (!belongs(next) || next.matches(dyActions) || next.querySelector(dyAuthor + ',video,.dySwiperSlide') ||
            next.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) break;
        const line = douyinCaption(captionText(next));
        if (line && !header(next) && !/^@/.test(line)) candidates.add(line);
        break;
      }
    }
    if (candidates.size === 1) return candidates.values().next().value;
  }

  function douyinPosition(slide) {
    if (!slide) return;
    const ordinal = slide.getAttribute('data-swiper-slide-index');
    const index = ordinal != null && /^\d+$/.test(ordinal) ? Number(ordinal) + 1 : Number(slide.getAttribute('aria-posinset'));
    if (Number.isInteger(index) && index > 0 && index <= 200) return index;
    // Some albums have one foreground and one blurred copy per unnumbered
    // slide. Don't invent a position for virtualized, cloned or incomplete sets.
    const slides = [...slide.parentElement.children].filter(el => el.matches('.dySwiperSlide'));
    if (slides.length < 2 || slides.length > 200) return;
    const seen = new Set();
    for (const item of slides) {
      if (item.matches('[data-swiper-slide-index],[aria-posinset],[class*="duplicate"]')) return;
      const photos = [...item.querySelectorAll('img')].filter(el => !getComputedStyle(el).filter.includes('blur('));
      if (photos.length !== 1) return;
      const url = URL.parse(visibleImageURL(photos[0]));
      if (!url || !/^https?:$/.test(url.protocol) || /\/douyinDefault\./i.test(url.pathname) || seen.has(url.pathname)) return;
      seen.add(url.pathname);
    }
    return slides.indexOf(slide) + 1;
  }

  function douyinPost(image) {
    const slide = image.closest('.dySwiperSlide');
    const direct = location.pathname.match(/^\/(note|video)\/(\d{8,32})\/?$/);
    if (!slide && !/aweme-images/i.test(image.currentSrc)) return;
    if (image.closest(dyExcluded)) return;
    const page = URL.parse(location.href);
    const modal = page?.searchParams.get('modal_id');
    const post = image.closest(dyPostSelector);
    const caption = '[data-e2e="video-desc"],[data-e2e="feed-video-desc"],[data-e2e="video-title"],[data-e2e="note-desc"],[data-e2e="video-description"],[class*="video-desc"],[class*="videoDesc"]';
    // Stop at the first enclosing item, even if this post has no caption.
    let root = post;
    if (!root) {
      for (let el = slide?.parentElement ?? image.parentElement; el && el !== document.body; el = el.parentElement) {
        if (el.matches('main,#root,[data-e2e="feed-list"]')) break;
        if (el.querySelector(caption + ',' + dyAuthor)) { root = el; break; }
      }
    }
    const belongs = node => !node.closest(dyExcluded) && node.closest(dyPostSelector) === post;
    const unique = selector => {
      const found = new Set();
      for (const el of root?.querySelectorAll(selector) ?? []) {
        if (!belongs(el) || el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) continue;
        const value = douyinCaption(captionText(el));
        if (value) found.add(value);
        if (found.size > 1) return;
      }
      if (found.size === 1) return found.values().next().value;
    };
    const permalink = link => {
      const url = link && URL.parse(link.href);
      if (url?.origin !== location.origin) return;
      return url.pathname.match(/^\/(note|video)\/(\d{8,32})\/?$/)?.slice(1);
    };
    let work = permalink(image.closest('a[href]'));
    const item = image.closest('[data-aweme-id],[data-video-id],[data-item-id]');
    const id = item && (item.dataset.awemeId || item.dataset.videoId || item.dataset.itemId);
    if (!work && /^\d{8,32}$/.test(id)) work = ['note', id];
    if (!work && direct && !modal) work = direct.slice(1);
    if (!work && root) {
      const links = [...root.querySelectorAll('a[href*="/note/"],a[href*="/video/"]')].filter(belongs).map(permalink).filter(Boolean);
      if (links.length && links.every(link => link[1] === links[0][1])) work = links[0];
    }
    if (!work && /^\d{8,32}$/.test(modal)) work = ['note', modal];
    let text = unique(caption);
    if (!text && root) text = nextToAuthor(root, belongs);
    // Some players expose the description only next to the hashtag links.
    if (!text && root) {
      const lines = new Set();
      for (const hash of root.querySelectorAll('a[href*="/hashtag/"],a[href*="/topic/"]')) {
        if (!belongs(hash) || !hash.innerText.trim().startsWith('#')) continue;
        for (let el = hash.parentElement; el && el !== root; el = el.parentElement) {
          if (el.querySelector('img,button,a[href*="/user/"],[data-e2e="video-author"]')) break;
          const line = douyinCaption(el.innerText);
          if (line && !line.startsWith('#')) { lines.add(line); break; }
        }
      }
      if (lines.size === 1) text = lines.values().next().value;
    }
    if (!text && direct && direct[2] === work?.[1]) {
      text = douyinCaption(document.title) || douyinCaption(document.querySelector('meta[property="og:title"]')?.content);
    }
    text ||= douyinCaption(descriptionForImage(image));
    const name = text?.replace(/(?:\s*#\s*[^#\s]+)+\s*$/, '').trim() || text;
    return {
      name: name?.slice(0, 140).replace(/[\uD800-\uDBFF]$/, ''), postNote: text,
      sourceLink: work ? location.origin + '/' + work.join('/') : undefined,
      postIndex: douyinPosition(slide)
    };
  }

  function captureDetails(image) {
    return (douyin && douyinPost(image)) || { name: descriptionForImage(image), sourceLink: captureLinkForImage(image) };
  }

  let lastContextImage;
  let openTimer;
  let dismissNotice;
  let dismissReceipt;
  let refreshReceipt;
  // Recent drags stay in this document only. A success never retains its
  // source (which might be a large data URL) or a detached shadow root.
  const recentDrops = [];
  let clearRecentTimer;
  function clearRecent() {
    clearTimeout(clearRecentTimer);
    recentDrops.length = 0;
  }
  let card;
  let lastPointer;
  let lastImagePress;
  let warmCatalog;
  let warming;
  let destinationsVersion = 0;
  let pointerDrag;
  let localBatchDraft = [];

  function contextActive() {
    if (chrome.runtime?.id) return true;
    inputListeners.abort();
    clearRecent();
    cancelOpen();
    collector?.dismiss(true);
    dismissNotice?.();
    dismissReceipt?.();
    card?.remove();
    return false;
  }

  function cancelOpen() {
    clearTimeout(openTimer);
    openTimer = undefined;
  }

  function endImageDrag() {
    cancelOpen();
    pointerDrag = undefined;
    card?.remove();
    card = undefined;
    imageURL = '';
    imageDetails = undefined;
    collector?.endDrag();
  }

  function visibleImageURL(image) {
    const url = image?.currentSrc;
    return image?.complete && image.naturalWidth > 0 && /^(?:https?:|blob:|data:image\/)/i.test(url) ? url : '';
  }

  function xiaohongshuPhotoURL(image) {
    const raw = visibleImageURL(image);
    const url = URL.parse(raw);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password ||
        !/^sns-(?!avatar-)[a-z\d-]+\.xhscdn\.com$/i.test(url.hostname)) return '';
    return raw;
  }

  function xiaohongshuPhotoAt(event) {
    const origin = event.composedPath()[0];
    if (!(origin instanceof Element) || origin.closest('button,input,select,textarea,[contenteditable],[role="button"]')) return null;
    function visibleAtPointer(image) {
      if (!(image instanceof HTMLImageElement) || !xiaohongshuPhotoURL(image) ||
          image.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return false;
      const rect = image.getBoundingClientRect();
      return rect.width >= 60 && rect.height >= 60 && event.clientX >= rect.left && event.clientX < rect.right &&
        event.clientY >= rect.top && event.clientY < rect.bottom;
    }
    const direct = event.composedPath().find(visibleAtPointer);
    if (direct) return direct;
    const scope = origin.closest(xhsCarouselSelector) ?? origin.closest(xhsNoteSelector);
    if (!scope) return null;
    const topmost = document.elementsFromPoint(event.clientX, event.clientY)
      .find(node => scope.contains(node) && visibleAtPointer(node));
    if (topmost) return topmost;
    // Some note covers stop responding to native dragging and draw an overlay over the photo.
    const photos = [...scope.querySelectorAll('img')].filter(visibleAtPointer);
    return photos.length === 1 ? photos[0] : null;
  }

  function findDouyinSlide(event) {
    const origin = event.composedPath()[0];
    if (!(origin instanceof Element)) return null;
    const control = origin.closest('button,input,select,textarea,[contenteditable],[role="button"]');
    const slide = control?.closest('.dySwiperSlide');
    if (control) {
      // The desktop carousel puts an empty, slide-sized button over the photo.
      if (!(control instanceof HTMLButtonElement) || !slide || control.childElementCount ||
          control.textContent.trim() || control.getAttribute('aria-label') || control.title) return null;
      const cover = control.getBoundingClientRect();
      const frame = slide.getBoundingClientRect();
      if (cover.width < frame.width * 0.9 || cover.height < frame.height * 0.9) return null;
    }
    function visibleSlide(image) {
      if (!(image instanceof HTMLImageElement) || !visibleImageURL(image) || /\/douyinDefault\.[^/]+$/i.test(URL.parse(image.currentSrc)?.pathname ?? '') ||
          image.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return false;
      const rect = image.getBoundingClientRect();
      return rect.width >= minimumSlideSide && rect.height >= minimumSlideSide &&
        event.clientX >= rect.left && event.clientX < rect.right && event.clientY >= rect.top && event.clientY < rect.bottom &&
        !getComputedStyle(image).filter.includes('blur(');
    }
    const hit = document.elementsFromPoint(event.clientX, event.clientY).find(image => (!slide || slide.contains(image)) && visibleSlide(image));
    if (hit) return hit;
    // A carousel can put a hit surface over an image that has pointer-events:none.
    let surface = slide ?? origin;
    for (let depth = 0; depth < 5 && surface && surface !== document.body && surface !== document.documentElement; depth++) {
      const images = [...surface.querySelectorAll('img')].filter(visibleSlide);
      if (images.length) return images.every(image => image.currentSrc === images[0].currentSrc) ? images[0] : null;
      if (slide) break;
      surface = surface.parentElement;
    }
    return null;
  }

  // Snapshot only the already decoded frame. Never fetch the image a second
  // time or read its pixels back (a cross-origin canvas can still be drawn).
  function dragCard(image, anchor, native) {
    const host = element('div');
    host.setAttribute('data-jiancang-drag-card', '');
    host.setAttribute('aria-hidden', 'true');
    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      :host { all: initial !important; display: block !important; position: fixed !important;
        top: 0 !important; left: 0 !important; width: 0 !important; height: 0 !important;
        z-index: 2147483647 !important; pointer-events: none !important; }
      canvas { display: block; pointer-events: none; }
      @media (prefers-reduced-motion: no-preference) {
        canvas { animation: lift 170ms cubic-bezier(.2,.85,.2,1) both; }
        @keyframes lift { from { opacity: .45; scale: .85; } to { opacity: .96; scale: 1; } }
      }
    `);
    shadow.adoptedStyleSheets = [sheet];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canvas = element('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const scale = Math.min(94 / image.naturalWidth, 94 / image.naturalHeight);
    const w = Math.max(1, image.naturalWidth * scale);
    const h = Math.max(1, image.naturalHeight * scale);
    ctx.translate(64, 64);
    if (!reduced) ctx.rotate(.114);
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 7);
    ctx.save();
    ctx.shadowColor = '#16121c52';
    ctx.shadowOffsetY = 5;
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
    ctx.clip();
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#ffffffa8';
    ctx.lineWidth = 2;
    ctx.stroke();

    const hotX = anchor.x > innerWidth / 2 ? 14 : 114;
    const hotY = anchor.y < 108 ? 16 : 88;
    const move = ({ x, y }) => {
      canvas.style.transform = 'translate3d(' + (x - hotX) + 'px,' + (y - hotY) + 'px,0)';
    };
    if (native?.dataTransfer) {
      // Use the OS drag surface for native drags so crossing windows keeps
      // working. Leave the page's URI, files and effects untouched.
      canvas.style.animation = 'none';
      const holder = element('div');
      holder.style.transform = 'translateX(-2048px)';
      holder.append(canvas);
      shadow.append(holder);
      document.documentElement.append(host);
      try { native.dataTransfer.setDragImage(canvas, hotX, hotY); }
      finally { setTimeout(() => host.remove(), 0); }
    } else {
      move(anchor);
      shadow.append(canvas);
      document.documentElement.append(host);
    }
    return {
      move: native ? undefined : move,
      remove: () => host.remove(),
      thumbnail() {
        const mini = element('canvas', 'thumb');
        mini.width = mini.height = 72;
        const edge = Math.min(w, h);
        mini.getContext('2d')?.drawImage(canvas, 64 - edge / 2, 64 - edge / 2, edge, edge, 0, 0, 72, 72);
        return mini;
      },
      settle(container, point) {
        if (reduced || !point) return;
        const rect = container.getBoundingClientRect();
        const x = point.x - hotX + 64 - rect.left - 27;
        const y = point.y - hotY + 64 - rect.top - rect.height / 2;
        canvas.className = 'landing';
        canvas.style.removeProperty('transform');
        container.append(canvas);
        const animation = canvas.animate([
          { transform: `translate(${x}px, ${y}px) scale(1)`, opacity: 1 },
          { transform: 'rotate(-6deg) scale(.28)', opacity: .1 }
        ], { duration: 250, easing: 'cubic-bezier(.23,.8,.25,1)', fill: 'both' });
        animation.finished.then(() => canvas.remove(), () => canvas.remove());
      }
    };
  }

  function startImageDrag(image, anchor, native) {
    imageURL = visibleImageURL(image);
    imageDetails = imageURL ? captureDetails(image) : undefined;
    if (!imageURL) return;
    cancelOpen();
    dismissReceipt?.();
    dismissNotice?.();
    card?.remove();
    // Preview rendering is optional. A site can destroy the source mid-drag.
    try { card = dragCard(image, anchor, native); }
    catch { card = undefined; }
    if (collector) collector.startDrag(anchor);
    else if (automatic) {
      openTimer = setTimeout(() => {
        openTimer = undefined;
        if (native?.defaultPrevented && pointerDrag?.native !== native) return endImageDrag();
        if (imageURL && automatic && !collector && contextActive()) {
          collector = mount(true, anchor);
          if (pointerDrag?.point) collector.movePointer(pointerDrag.point);
        }
      }, dragOpenDelay);
    }
  }

  function captureLinkForImage(image) {
    if (!image) return undefined;
    function valid(link) {
      if (!link) return undefined;
      const url = URL.parse(link.href);
      if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
      if (xiaohongshu) return url.origin === location.origin && xhsNotePath.test(url.pathname) ? url.href : undefined;
      if (!social) return url.origin === location.origin && url.pathname !== '/' && url.href !== image.currentSrc ? url.href : undefined;
      return socialHosts.test(url.hostname) && /^\/(?:[a-z\d_]+\/status|i\/web\/status)\/\d+(?:\/|$)/i.test(url.pathname)
        ? url.href : undefined;
    }
    const enclosing = valid(image.closest('a[href]'));
    if (xiaohongshu && !enclosing) {
      const note = image.closest('.note-item');
      const links = new Set(Array.from(note?.querySelectorAll('a[href]') ?? [], valid).filter(Boolean));
      if (links.size === 1) return links.values().next().value;
    }
    if (enclosing || !social) return enclosing;
    const post = image.closest(articleSelector);
    if (!post || image.closest('[role="link"]:not(a)')) return undefined;
    const permalinks = new Set();
    for (const time of post.querySelectorAll('a[href] time')) {
      if (time.closest(articleSelector) !== post) continue;
      const href = valid(time.closest('a[href]'));
      if (href) permalinks.add(href);
      if (permalinks.size > 1) return undefined;
    }
    return permalinks.values().next().value;
  }

  function inViewportArea(node) {
    const rect = node.getBoundingClientRect();
    return Math.max(0, Math.min(innerWidth, rect.right) - Math.max(0, rect.left)) *
      Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top));
  }

  // Compare display variants only. Keep resource IDs, crops and signed URLs
  // intact for download and retain the original album position.
  function variantKey(image) {
    const url = URL.parse(image.url);
    if (!url) return image.url;
    url.hash = '';
    for (const [name, value] of [...url.searchParams]) {
      if (/^(?:w|h|width|height|quality|q|dpr|resize)$/i.test(name) && /^\d{1,6}(?:[x.,]\d{1,6})?$/.test(value) ||
          /^utm_(?:source|medium|campaign|content|term)$/i.test(name)) url.searchParams.delete(name);
    }
    if (url.hostname === 'pbs.twimg.com' && url.pathname.startsWith('/media/')) url.searchParams.delete('name');
    url.searchParams.sort();
    return JSON.stringify([url.href, image.postIndex ?? null, image.sourceLink || image.pageURL]);
  }
  function batchMatch(image, min, shape, format) {
    const {width,height} = image;
    if (Math.min(width,height) < min || shape === 'wide' && width <= height ||
        shape === 'tall' && width >= height || shape === 'square' && width !== height) return false;
    if (!format) return true;
    const url = URL.parse(image.url);
    const ext = (url?.searchParams.get('format') || url?.pathname.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    return (ext === 'jpeg' ? 'jpg' : ext) === format;
  }

  function collectBatchImages(anchor) {
    const nearby = anchor ? document.elementsFromPoint(anchor.x, anchor.y) : [];
    const near = selector => nearby.map(node => node.closest(selector)).find(Boolean);
    let scope = near(articleSelector);
    let candidates, album;
    if (xiaohongshu) {
      const photos = [...document.images].filter(image => xiaohongshuPhotoURL(image) &&
        image.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false);
      const detail = document.querySelector('#noteContainer');
      // A note overlay may coexist with the feed. Keep a batch inside the opened note.
      if (detail && detail.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
          inViewportArea(detail) > 0) {
        const carousel = photos.map(image => ({ node: image.closest(xhsCarouselSelector), area: inViewportArea(image) }))
          .filter(entry => entry.node && detail.contains(entry.node) && entry.area > 0)
          .sort((a, b) => b.area - a.area)[0]?.node;
        scope = carousel ?? detail;
      } else {
        scope = near(xhsCarouselSelector) ?? near(xhsNoteSelector);
      }
      if (scope) {
        candidates = photos.filter(image => scope.contains(image));
      } else {
        const photo = nearby.find(image => photos.includes(image)) ??
          photos.map(image => ({ image, area: inViewportArea(image) })).filter(entry => entry.area > 0)
            .sort((a, b) => b.area - a.area)[0]?.image;
        const post = photo?.closest(xhsCarouselSelector) ?? photo?.closest(xhsNoteSelector);
        candidates = post ? photos.filter(image => post.contains(image)) : photo ? [photo] : [];
      }
    } else if (douyin) {
      const slides = [...document.querySelectorAll('.dySwiperSlide')];
      const slide = near('.dySwiperSlide') || slides.map(node => ({ node, area: inViewportArea(node) }))
        .filter(entry => entry.area > 0).sort((a, b) => b.area - a.area)[0]?.node;
      if (slide) album = douyinPost(slide.querySelector('img') ?? slide);
      if (slide) candidates = [...slide.parentElement.querySelectorAll('.dySwiperSlide img')]
        .filter(image => image.closest('.dySwiperSlide').parentElement === slide.parentElement);
      else return { images: [], truncated: false };
    } else if (social) {
      const media = [...document.images].filter(image => {
        const url = URL.parse(visibleImageURL(image));
        return url?.hostname === 'pbs.twimg.com' && url.pathname.startsWith('/media/');
      });
      // On a status page, use the main post even if the pointer has moved to a reply.
      const statusId = href => URL.parse(href ?? '')?.pathname.match(/\/status\/(\d+)/)?.[1];
      const pageStatus = statusId(location.href);
      if (pageStatus) scope = media.find(image => statusId(captureLinkForImage(image)) === pageStatus)?.closest(articleSelector);
      if (!scope && !pageStatus) {
        const visible = media.map(image => ({ post: image.closest(articleSelector), area: inViewportArea(image) }));
        scope = visible.filter(entry => entry.post && entry.area > 0).sort((a, b) => b.area - a.area)[0]?.post;
      }
      candidates = scope ? media.filter(image => image.closest(articleSelector) === scope &&
        (!pageStatus || statusId(captureLinkForImage(image)) === pageStatus)) : [];
    } else {
      const articles = document.querySelectorAll(articleSelector);
      scope ??= articles.length === 1 ? articles[0] : undefined;
      candidates = scope?.querySelectorAll('img') ?? document.images;
    }
    const seen = new Set();
    const images = [];
    const usedOrdinals = new Set();
    for (const image of candidates) {
      const url = visibleImageURL(image);
      const side = douyin ? minimumSlideSide : 60;
      if (!url || seen.has(url) || image.naturalWidth < side || image.naturalHeight < side ||
          image.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) continue;
      const rect = image.getBoundingClientRect();
      if (rect.width < side / 2 || rect.height < side / 2 || (douyin && (
          /\/douyinDefault\.[^/]+$/i.test(URL.parse(url)?.pathname ?? '') || getComputedStyle(image).filter.includes('blur(')))) continue;
      if (images.length === batchImageLimit) return { images, truncated: true };
      seen.add(url);
      // The first visible slide may be a cloned last slide. Never renumber a filtered batch.
      let postIndex, postNote;
      if (xiaohongshu || douyin) {
        const slide = image.closest('[data-swiper-slide-index], [aria-posinset]');
        const explicit = slide?.getAttribute('data-swiper-slide-index');
        const index = explicit != null ? Number(explicit) + 1 : Number(slide?.getAttribute('aria-posinset'));
        if (Number.isInteger(index) && index > 0 && index <= 200) {
          if (usedOrdinals.has(index)) continue;
          usedOrdinals.add(index);
          postIndex = index;
        }
        if (douyin) postNote = album?.postNote;
        else if (xhsNotePath.test(location.pathname)) {
          const fields = ['og:title', 'og:description', 'article:published_time'].map(property =>
            document.querySelector('meta[property="' + property + '"]')?.content?.trim()).filter(Boolean);
          postNote = [...new Set(fields)].join('\n').slice(0, 1800);
        }
      }
      images.push({ url, postIndex, postNote, pageURL: location.href, sourceLink: album?.sourceLink ?? captureLinkForImage(image), name: album?.name ?? descriptionForImage(image),
        width: image.naturalWidth, height: image.naturalHeight });
    }
    if ((xiaohongshu || douyin) && images.length > 1 && !usedOrdinals.size &&
        (xiaohongshu && xhsNotePath.test(location.pathname) || douyin && /^\/(?:note|video)\/\d+/.test(location.pathname))) {
      images.forEach((image, index) => { image.postIndex = index + 1; });
    }
    return { images, truncated: false };
  }

  async function send(action, params) {
    const result = await chrome.runtime.sendMessage({ type: 'jiancang:collector-' + action, ...params });
    if (!result?.ok) throw Object.assign(new Error(result?.message || '无法完成采集，请重新打开面板。'), { status: result?.status });
    if (action === 'image' || action === 'page') {
      destinationsVersion++;
      warmCatalog = undefined;
    }
    return result;
  }

  function warmDestinations() {
    if (!automatic || document.visibilityState === 'hidden' || warming || warmCatalog?.expires > Date.now()) return;
    const version = destinationsVersion;
    warming = send('targets', { connect: false, allowCache: true }).then(data => {
      if (automatic && version === destinationsVersion) warmCatalog = { data, expires: Date.now() + 12_000 };
    }).catch(() => {}).finally(() => { warming = undefined; });
  }

  function setAutomatic(enabled) {
    automatic = enabled === true;
    if (!automatic) {
      warmCatalog = undefined;
      if (!collector || collector.fromDrag) endImageDrag();
    }
    collector?.updateEnableButton();
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'jiancang:context-image-source') {
      const exactClick = lastContextImage && lastContextImage.url === message.url && performance.now() - lastContextImage.time < 30_000;
      respond(exactClick ? lastContextImage.details : {});
      return;
    }
    if (message?.type === 'jiancang:reload-ready') {
      respond({ ready: !collector && !imageURL });
      return;
    }
    if (message?.type === 'jiancang:auto-drag-mode') {
      modeAnnounced = true;
      setAutomatic(message.enabled);
      respond({ ok: true });
      return;
    }
    if (message?.type !== 'jiancang:collector-toggle') return;
    cancelOpen();
    if (collector) {
      collector.dismiss();
      respond({ opened: false });
    } else {
      const recentImage = lastImagePress && performance.now() - lastImagePress.time < 5000;
      collector = mount(false, recentImage ? lastImagePress : lastPointer);
      respond({ opened: true });
    }
  });

  chrome.runtime.sendMessage({ type: 'jiancang:auto-drag-status' }).then(result => {
    if (result?.ok && !modeAnnounced) setAutomatic(result.enabled);
  }).catch(() => {});
  window.addEventListener('pointermove', event => {
    if (!event.isTrusted || !contextActive()) return;
    lastPointer = { x: event.clientX, y: event.clientY };
    const drag = pointerDrag;
    if (!drag || drag.id !== event.pointerId || (drag.native && !drag.native.defaultPrevented)) return;
    if ((event.buttons & 1) === 0) return endImageDrag();
    drag.point = lastPointer;
    if (!drag.started && Math.hypot(event.clientX - drag.anchor.x, event.clientY - drag.anchor.y) >= 10) {
      drag.started = true;
      startImageDrag(drag.image, drag.anchor);
    }
    if (drag.started) {
      card?.move?.(drag.point);
      collector?.movePointer(drag.point);
    }
  }, { capture: true, passive: true, signal: inputListeners.signal });
  window.addEventListener('pointerdown', event => {
    if (!event.isTrusted || !contextActive()) return;
    lastPointer = { x: event.clientX, y: event.clientY };
    if (event.button !== 0 || !event.isPrimary || event.composedPath().includes(collector?.host)
        || event.target instanceof Element && event.target.hasAttribute('data-jiancang-receipt')) return;
    if (pointerDrag) endImageDrag();
    let slide;
    if (event.pointerType === 'mouse' && (automatic || collector)) {
      if (xiaohongshu) slide = xiaohongshuPhotoAt(event);
      else if (douyin) slide = findDouyinSlide(event);
    }
    if (slide) pointerDrag = { id: event.pointerId, image: slide, anchor: lastPointer };
    if (!slide && !event.composedPath().some(node => node instanceof HTMLImageElement)) return;
    lastImagePress = { ...lastPointer, time: performance.now() };
    if (automatic) warmDestinations();
  }, { capture: true, passive: true, signal: inputListeners.signal });
  window.addEventListener('contextmenu', event => {
    if (!event.isTrusted || !contextActive()) return;
    const image = event.composedPath().find(node => node instanceof HTMLImageElement);
    lastContextImage = image ? { details: captureDetails(image), url: image.currentSrc, time: performance.now() } : undefined;
  }, { capture: true, passive: true, signal: inputListeners.signal });

  window.addEventListener('pointerup', event => {
    const drag = pointerDrag;
    if (!event.isTrusted || !drag || drag.id !== event.pointerId || event.button !== 0 || !contextActive()) return;
    if (drag.native && !drag.native.defaultPrevented) {
      pointerDrag = undefined;
      return;
    }
    if (drag.started) collector?.dropPointer({ x: event.clientX, y: event.clientY });
    endImageDrag();
  }, { capture: true, passive: true, signal: inputListeners.signal });
  window.addEventListener('pointercancel', event => {
    const drag = pointerDrag;
    if (!event.isTrusted || !drag || drag.id !== event.pointerId) return;
    if (drag.native && !drag.native.defaultPrevented) pointerDrag = undefined;
    else endImageDrag();
  }, { capture: true, passive: true, signal: inputListeners.signal });
  window.addEventListener('keydown', event => {
    if (event.isTrusted && event.key === 'Escape' && (pointerDrag || imageURL)) endImageDrag();
  }, { capture: true, signal: inputListeners.signal });
  window.addEventListener('blur', () => { if (pointerDrag) endImageDrag(); }, { signal: inputListeners.signal });

  window.addEventListener('dragstart', event => {
    if (!contextActive() || !event.isTrusted || (!automatic && !collector) || event.composedPath().includes(collector?.host)) return;
    const underPointer = document.elementFromPoint(event.clientX, event.clientY);
    const image = event.composedPath().find(node => node instanceof HTMLImageElement) ||
      (event.target instanceof HTMLAnchorElement && event.target.contains(underPointer) && underPointer instanceof HTMLImageElement ?
        underPointer : null);
    if (pointerDrag && !visibleImageURL(image)) {
      // Draggable links around a slide must not replace the visible image gesture.
      event.preventDefault();
      if (!pointerDrag.started) {
        pointerDrag.started = true;
        startImageDrag(pointerDrag.image, pointerDrag.anchor);
      }
      return;
    }
    if (pointerDrag) Object.assign(pointerDrag, { native: event, started: true });
    startImageDrag(image, { x: event.clientX, y: event.clientY }, event);
  }, { capture: true, signal: inputListeners.signal });
  window.addEventListener('drop', event => {
    if (!event.isTrusted || !contextActive()) return;
    cancelOpen();
    if (!collector || !event.composedPath().includes(collector.host)) endImageDrag();
  }, { capture: true, signal: inputListeners.signal });
  window.addEventListener('dragend', event => {
    if (!contextActive() || !event.isTrusted) return;
    endImageDrag();
  }, { capture: true, signal: inputListeners.signal });
  window.addEventListener('pagehide', () => { clearRecent(); endImageDrag(); dismissReceipt?.(); dismissNotice?.(); }, { signal: inputListeners.signal });

  const css = `
    :host {
      all: initial !important; position: fixed !important; z-index: 2147483647 !important;
      inset: var(--jiancang-top) auto auto var(--jiancang-left) !important; display: block !important;
      width: var(--jiancang-width) !important; color-scheme: light dark !important;
    }
    *, *::before { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .panel {
      --surface: light-dark(#fff, #262629); --field: light-dark(#f4f4f5, #333336);
      --ink: light-dark(#252429, #f5f5f6); --muted: light-dark(#716f77, #bbb9c1);
      --line: light-dark(#19141d1c, #ffffff21); --accent: light-dark(#bc4024, #ff9d83);
      --hot: light-dark(#fff0ea, #4b332e); --error: light-dark(#b12c2c, #ff9a9a);
      display: flex; flex-direction: column; max-height: var(--jiancang-panel-height);
      overflow: auto; border: 1px solid var(--line); border-radius: 14px;
      color: var(--ink); background: var(--surface);
      box-shadow: 0 2px 5px #1815240d, 0 12px 36px #18152426; font: 15px/1.45 system-ui, "Microsoft YaHei", sans-serif;
    }
    header, footer { display: flex; flex: none; gap: 10px; align-items: center; padding: 12px 15px; }
    header { border-bottom: 1px solid var(--line); }
    header strong { flex: 1; font-size: 16px; }
    .mark { display: grid; place-items: center; width: 25px; height: 25px; border-radius: 6px;
      background: #ee5635; color: #fff6e8; font-size: 13px; font-weight: 700; }
    .body { display: flex; flex-direction: column; min-height: 0; overflow: auto; gap: 10px; padding: 13px 15px; }
    .body > :not(.destinations) { flex: none; }
    .well {
      align-content: center; display: grid; gap: 3px; min-height: 66px; border: 1px dashed var(--accent);
      border-radius: 9px; color: var(--accent); background: var(--field); padding: 9px 11px;
    }
    .well span { color: var(--muted); overflow-wrap: anywhere; font-size: 12px; }
    button, input, select {
      min-width: 0; border: 1px solid var(--line); border-radius: 6px; background: var(--field);
      color: inherit; padding: 6px 8px; font: inherit;
    }
    button { cursor: pointer; }
    button:disabled { cursor: default; opacity: .55; }
    button:hover:not(:disabled), .row[aria-pressed="true"] { background: var(--hot); }
    button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .capture-settings { font-size: 13px; }
    .close { width: 30px; height: 30px; padding: 0; border-color: transparent; background: none; font-size: 19px; }
    .fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 7px; }
    .destinations { display: grid; align-content: start; gap: 3px; min-height: 0; max-height: min(42vh, 360px); overflow: auto; padding: 2px; }
    .row {
      display: flex; gap: 8px; align-items: center; padding: 6px 8px; border: 1px solid transparent;
      background: transparent; text-align: left; min-height: 31px;
    }
    .row[aria-pressed="true"] { border-color: var(--line); }
    .row span { overflow-wrap: anywhere; }
    .folder {
      position: relative; width: 14px; height: 10px; flex: 0 0 14px;
      border: 1px solid currentColor; border-radius: 2px; color: var(--accent);
    }
    .folder::before {
      content: ""; position: absolute; top: -4px; left: -1px; width: 7px; height: 3px;
      border: 1px solid currentColor; border-bottom: 0; border-radius: 2px 2px 0 0;
    }
    .well[data-over], .row[data-over] { background: var(--hot); border-color: var(--accent); }
    footer { flex-wrap: wrap; border-top: 1px solid var(--line); padding-top: 9px; }
    footer button { font-size: 13px; }
    .save, .create-submit { margin-left: auto; color: var(--accent); }
    .enable, .retry-save { color: var(--accent); }
    .batch-panel { display: grid; gap: 7px; padding-block: 7px; border-top: 1px solid var(--line); }
    .batch-toolbar, .batch-actions { display: flex; align-items: center; justify-content: space-between; gap: 7px; flex-wrap: wrap; }
    .batch-toolbar select { font-size: 13px; }
    .batch-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(95px, 1fr)); gap: 6px;
      max-height: min(37vh, 250px); overflow: auto; padding: 2px; }
    .batch-item { display: grid; grid-template-columns: auto minmax(0, 1fr); align-content: start; align-items: start;
      gap: 4px; min-width: 0; padding: 5px; border: 1px solid var(--line); border-radius: 7px; cursor: pointer; }
    .batch-item:has(:checked) { border-color: var(--accent); background: var(--hot); }
    .batch-item input { width: 15px; height: 15px; padding: 0; margin: 2px 0; accent-color: var(--accent); }
    .batch-item img { width: 100%; height: 63px; object-fit: contain; border-radius: 4px; background: var(--field); }
    .batch-item span { grid-column: 1 / -1; overflow-wrap: anywhere; font-size: 11px; }
    .batch-item [data-error] { color: var(--error); }
    .batch-item:has(:disabled) { cursor: default; }
    .body:has(.batch-panel:not([hidden])) .destinations { max-height: min(19vh, 140px); }
    .status, .empty { margin: 0; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
    .status[data-error], .well [data-error] { color: var(--error); }
    .create-form { display: flex; gap: 7px; }
    .create-form input { flex: 1; }
    /* Keep drag targets fixed throughout the gesture. Only their contents
       move, so a drop never lands on a neighbour during a transition. */
    .quick {
      background: color-mix(in srgb, var(--surface) 95%, transparent);
      backdrop-filter: blur(18px); border-radius: 17px; font-size: 14px;
      overflow: hidden; transform-origin: var(--entry, left) 24px;
    }
    .quick .body { padding: 6px; gap: 4px; overflow: hidden; }
    .quick .well {
      grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto;
      column-gap: 10px; row-gap: 1px; padding: 7px 9px; min-height: 54px;
      border: 0; border-radius: 11px; color: inherit; background: transparent;
    }
    .quick .well > :first-child { grid-row: 1 / 3; align-self: center; }
    .thumb { width: 34px; height: 34px; border-radius: 8px; object-fit: cover; display: block; }
    .quick .well strong { font-size: 14px; font-weight: 600; }
    .quick .well strong, .quick .well > span, .quick .row span, .receipt span {
      white-space: nowrap; text-overflow: ellipsis; overflow: hidden; min-width: 0;
    }
    .quick .well[data-over] strong { color: var(--accent); }
    .quick .destinations {
      padding: 5px 0 0; gap: 1px; max-height: min(45vh, 274px);
      border-top: 1px solid var(--line); overscroll-behavior: contain;
      scrollbar-width: thin; scrollbar-color: var(--line) transparent;
    }
    .quick .row { height: 37px; gap: 11px; padding-inline: 11px; border: 0; border-radius: 9px; }
    .quick .row[aria-pressed="true"] { background: var(--field); }
    .quick .row .folder { color: var(--muted); }
    .quick .row[data-over], .quick .well[data-over] { background: var(--hot); color: var(--accent); }
    .quick .row[data-over] .folder { color: var(--accent); }
    .quick .row::after {
      content: '松手保存'; margin-left: auto; flex: none; font-size: 11px;
      color: var(--accent); opacity: 0;
    }
    .quick .row[data-over]::after { opacity: 1; }
    .quick .status { padding: 3px 10px 6px; max-height: 5em; overflow: auto; }
    .receipt {
      position: absolute; left: 0; right: 0; gap: 10px; padding: 8px 10px;
      display: flex; flex-direction: row; align-items: center; overflow: visible;
      border-radius: 15px; height: 52px; font-size: 13px;
    }
    .receipt span { display: grid; gap: 1px; flex: 1; min-width: 0; }
    .receipt[data-locatable] { pointer-events: auto; }
    .receipt button { border: 0; font: inherit; background: transparent; cursor: pointer;
      text-align: start; color: inherit; padding: 0; min-width: 0; border-radius: 6px; }
    .receipt .locate { flex: 1; }
    .receipt .recent-count {
      flex: none; font-size: 12px; font-weight: 600; padding: 5px 7px;
      color: var(--accent); background: var(--hot); font-variant-numeric: tabular-nums;
    }
    .receipt .recent-count[data-errors], .receipt-list .retry-save, .receipt .retry-save { color: var(--error); }
    .receipt .recent-count::after { content: ' ▾'; }
    .receipt .recent-count[aria-expanded="true"]::after { content: ' ▴'; }
    .receipt .retry-save { padding: 5px; flex: none; }
    .receipt-list {
      position: absolute; left: 0; right: 0; border-radius: 12px; padding: 5px;
      pointer-events: auto; overscroll-behavior: contain; font-size: 12px;
    }
    .receipt-list > div { display: flex; align-items: center; padding: 5px; gap: 6px; }
    .receipt-list > div + div { border-top: 1px solid var(--line); }
    .receipt-list span, .receipt-list .locate { min-width: 0; display: grid; flex: 1; text-align: start; }
    .receipt-list strong, .receipt-list small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .receipt-list small { font-size: 11px; color: var(--muted); }
    .receipt-list button { background: transparent; border: 0; padding: 3px; }
    .receipt-list button:hover { background: var(--hot); }
    .receipt-list .rename, .receipt-list .retry-save { flex: none; }
    .receipt-list .rename { color: var(--accent); }
    .receipt button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .receipt button:hover strong { color: var(--accent); }
    .receipt .rename { padding: 6px; font-size: 12px; color: var(--accent); flex-shrink: 0; }
    .receipt .rename:hover { background: color-mix(in srgb, var(--accent) 9%, transparent); }
    .receipt .thumb, .receipt i { flex: none; }
    .receipt strong, .receipt small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .receipt small { font-size: 12px; color: var(--muted); }
    .receipt i { width: 15px; height: 15px; margin-right: 5px;
      border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; }
    .receipt[data-done] i {
      width: 13px; height: 7px; border: 2px solid var(--accent); border-radius: 1px;
      border-top: 0; border-right: 0; transform: translateY(-2px) rotate(-45deg);
    }
    .receipt .landing { position: absolute; top: -38px; left: -37px; pointer-events: none; }
    @media (prefers-reduced-motion: no-preference) {
      .panel:not(.quick), .notice { animation: enter 180ms cubic-bezier(.21,.76,.23,1); }
      .panel:not(.quick) { transform-origin:var(--entry, center) top; }
      .panel :is(button, input, select) {
        transition: background-color 145ms cubic-bezier(.2,.74,.23,1), border-color 140ms cubic-bezier(.2,.74,.23,1), scale 115ms cubic-bezier(.32,.05,.2,1);
      }
      .panel button:enabled:active { scale:.97; }
      @supports (interpolate-size:allow-keywords) {
        .panel :is(.create-form,.batch-panel) {
          interpolate-size: allow-keywords;
          transition: height 215ms cubic-bezier(.21,.76,.23,1), opacity 155ms cubic-bezier(.2,.74,.23,1), display 215ms allow-discrete;
        }
        .panel :is(.create-form,.batch-panel)[hidden] { height:0; overflow:clip; opacity:0; pointer-events:none; }
        @starting-style {
          .panel :is(.create-form,.batch-panel):not([hidden]) { height:0; opacity:0; }
        }
      }
      .quick { animation: enter 180ms cubic-bezier(.18,.8,.28,1) both; }
      @keyframes enter { from { opacity: .1; transform: translateY(4px) scale(.97); } to { opacity: 1; transform: none; } }
      .quick .row, .quick .well { transition: background-color 115ms, color 115ms; }
      .quick .row > *, .quick .row::after { transition: transform 145ms cubic-bezier(.2,.78,.26,1), opacity 120ms; }
      .quick .row[data-over] > * { transform: translateX(4px); }
      .quick .row:not([data-over])::after { transform: translateX(4px); }
      .receipt-list { animation: enter 145ms ease-out; }
      .receipt:not([data-done]) i { animation: spin .86s cubic-bezier(.4,.18,.6,.82) infinite; }
      @keyframes spin { to { transform: rotate(360deg); } }
      .receipt[data-done] i { animation: check 200ms ease-out; }
      .receipt[data-done] strong, .receipt[data-done] small { animation: enter 165ms ease-out both; transform-origin: left; }
      .receipt[data-done] small { animation-delay: 35ms; }
      .receipt button { transition: scale 95ms ease-out, background-color 115ms; }
      .receipt button:active { scale: .97; }
      @keyframes check { from { scale: .4; opacity: 0; } 75% { scale: 1.1; } }
    }
    @media (max-height: 430px) { .body { padding-block: 7px; gap: 5px; } .well { min-height: 52px; } }
  `;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(className, text) {
    return Object.assign(element('button', className, text), { type: 'button' });
  }

  function savedNotice(result) {
    if (result.waiting || result.pending) return result.message || '等待保存';
    const title = typeof result.title === 'string' ? result.title.trim() : '';
    const prefix = result.existing ? '已在库中' : '已保存';
    if (title) return prefix + ' · ' + (title.length > 38 ? title.slice(0, 37) + '…' : title) +
      (result.destination ? ' → ' + result.destination : '');
    return result.existing ? '已在库中' : result.destination ? '已保存到「' + result.destination + '」。' : result.message || '已保存到见藏。';
  }

  function showCaptureNotice(message, retry) {
    if (!contextActive()) return;
    dismissNotice?.();
    const host = element('div');
    host.setAttribute('data-jiancang-capture-notice', '');
    host.setAttribute('lang', 'zh-CN');
    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      :host {
        all: initial !important; position: fixed !important; z-index: 2147483647 !important;
        inset: auto auto 20px 50% !important; transform: translateX(-50%) !important;
        display: block !important; max-width: calc(100vw - 32px) !important; color-scheme: light dark !important;
      }
      .notice {
        display: flex; align-items: center; gap: 10px; padding: 9px 12px;
        border: 1px solid light-dark(#e2d7c8, #51483b); border-radius: 10px;
        color: light-dark(#2c251d, #faf1e3); background: light-dark(#fffaf2, #23211e);
        box-shadow: 0 6px 22px #160e0840; font: 14px/1.4 system-ui, "Microsoft YaHei", sans-serif;
      }
      .notice span { overflow-wrap: anywhere; }
      button {
        padding: 3px 6px; white-space: nowrap; border: 0; border-radius: 5px; background: transparent;
        color: light-dark(#995129, #f0b480); font: inherit; cursor: pointer;
      }
      button:hover { background: light-dark(#f5e0c8, #49352a); }
    `);
    shadow.adoptedStyleSheets = [sheet];
    const notice = element('div', 'notice');
    const text = element('span', '', message);
    text.setAttribute('role', retry ? 'alert' : 'status');
    notice.append(text);
    if (retry) {
      const retryButton = button('retry-save', '重试保存');
      retryButton.addEventListener('click', event => {
        if (!event.isTrusted) return;
        dismiss();
        retry();
      });
      notice.append(retryButton);
    }
    const close = button('close', '×');
    close.setAttribute('aria-label', '关闭采集提示');
    close.addEventListener('click', event => { if (event.isTrusted) dismiss(); });
    notice.append(close);
    shadow.append(notice);
    document.documentElement.append(host);
    const timer = retry ? undefined : setTimeout(dismiss, 2500);
    dismissNotice = dismiss;

    function dismiss() {
      clearTimeout(timer);
      dismissSurface(host, notice);
      if (dismissNotice === dismiss) dismissNotice = undefined;
    }
  }

  // Release hit testing and the active-collector identity synchronously.
  // The short exit belongs only to this host; reopening cannot remove its successor.
  function dismissSurface(host, surface) {
    const remove = () => host.remove();
    if (host.inert || !host.isConnected || !surface.animate ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return remove();
    host.removeAttribute('data-jiancang-collector');
    host.inert = true;
    try {
      surface.animate([{ opacity:0, translate:'0 5px', scale:.98 }], {
        duration:145, easing:'cubic-bezier(.38,.04,.38,1)', fill:'forwards'
      }).finished.then(remove, remove);
    } catch { remove(); }
  }

  function retryDrop(entry) {
    if (!entry.failed) return;
    const { payload } = entry.failed;
    entry.failed = undefined;
    refreshReceipt?.(entry);
    void saveDroppedImage(payload, true, entry);
  }

  async function saveDroppedImage(payload, retry = false, entry) {
    let result;
    try {
      result = await send('image', { ...payload, retry });
    } catch (error) {
      if (!entry) return showCaptureNotice(error.message, () => void saveDroppedImage(payload, true));
      if (!recentDrops.includes(entry)) return;
      entry.failed = { message: error.message, payload };
      // Active receipts own their retry button. An older failure must never
      // replace the latest title or open an unrelated second notification.
      if (refreshReceipt) refreshReceipt(entry);
      else if (!collector && entry === recentDrops[0]) showCaptureNotice(error.message, () => retryDrop(entry));
      return;
    }
    if (!entry) return showCaptureNotice(savedNotice(result));
    entry.result = result;
    refreshReceipt?.(entry);
  }

  function requestId() {
    // crypto.randomUUID is unavailable on plain HTTP pages, unlike getRandomValues.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  function positionCollector(host, anchor, compact) {
    const viewport = window.visualViewport;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportTop = viewport?.offsetTop ?? 0;
    const margin = Math.min(16, width / 4, height / 4);
    const leftEdge = viewportLeft + margin;
    const rightEdge = viewportLeft + width - margin;
    const topEdge = viewportTop + margin;
    const bottomEdge = viewportTop + height - margin;
    const panelWidth = Math.min(compact ? 284 : 470, rightEdge - leftEdge);
    const reservedHeight = Math.min(compact ? 372 : 460, bottomEdge - topEdge);
    const gap = compact ? 58 : 22;
    let left = (leftEdge + rightEdge - panelWidth) / 2;
    let top = (topEdge + bottomEdge - reservedHeight) / 2;
    if (anchor) {
      const roomRight = rightEdge - anchor.x;
      const roomLeft = anchor.x - leftEdge;
      const openRight = roomRight >= panelWidth + gap || roomRight >= roomLeft;
      left = openRight ? anchor.x + gap : anchor.x - panelWidth - gap;
      top = anchor.y - (compact ? 33 : 46);
      host.style.setProperty('--entry', openRight ? 'left' : 'right');
    }
    left = Math.max(leftEdge, Math.min(left, rightEdge - panelWidth));
    top = Math.max(topEdge, Math.min(top, bottomEdge - reservedHeight));
    host.style.setProperty('--jiancang-left', `${left}px`);
    host.style.setProperty('--jiancang-top', `${top}px`);
    host.style.setProperty('--jiancang-width', `${panelWidth}px`);
    host.style.setProperty('--jiancang-panel-height', `${bottomEdge - top}px`);
  }

  function mount(fromDrag, anchor) {
    const host = element('div');
    const viewportListeners = new AbortController();
    const resize = () => positionCollector(host, anchor, fromDrag);
    host.setAttribute('data-jiancang-collector', '');
    host.setAttribute('lang', 'zh-CN');
    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    shadow.adoptedStyleSheets = [sheet];

    const panel = element('section', fromDrag ? 'panel quick' : 'panel');
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '见藏采集面板');
    const head = element('header');
    const mark = element('span', 'mark', '见');
    mark.setAttribute('aria-hidden', 'true');
    const close = button('close', '×');
    close.setAttribute('aria-label', '关闭采集面板');
    const captureSettings = button('capture-settings', '采集记录');
    captureSettings.hidden = fromDrag;
    captureSettings.addEventListener('click', event => {
      if (event.isTrusted) void send('options').catch(error => report(error.message, true));
    });
    head.append(mark, element('strong', '', '见藏采集'), captureSettings, close);
    const body = element('div', 'body');
    const well = element('div', 'well');
    const currentLabel = element('span');
    if (fromDrag) well.append(card?.thumbnail() || mark);
    const heading = element('strong', '', fromDrag ? '见藏' : '拖入网页图片');
    well.append(heading, currentLabel);
    const fields = element('div', 'fields');
    const library = element('select');
    library.setAttribute('aria-label', '素材库');
    const filter = element('input');
    filter.type = 'search';
    filter.setAttribute('aria-label', '找集合');
    filter.placeholder = '找集合';
    fields.append(library, filter);
    const destinations = element('div', 'destinations');
    const createForm = element('form', 'create-form');
    const name = element('input');
    name.required = true;
    name.maxLength = 255;
    name.setAttribute('aria-label', '新集合名称');
    const createSubmit = button('create-submit', '创建');
    createSubmit.type = 'submit';
    createForm.append(name, createSubmit);
    const status = element('p', 'status');
    status.setAttribute('role', 'status');
    const useRules = button('route-reset', '恢复自动归档');
    const batchPanel = element('section', 'batch-panel');
    batchPanel.setAttribute('aria-label', '待采集图片');
    const batchToolbar = element('div', 'batch-toolbar');
    const batchTitle = element('strong');
    const batchSelectAll = button('batch-all', '全选');
    const batchRescan = button('batch-rescan', '重扫图片');
    const batchSize = element('select', 'batch-size');
    batchSize.setAttribute('aria-label', '最小图片尺寸');
    for (const [value, label] of [['0', '全部尺寸'], ['600', '短边 ≥ 600 px'], ['1080', '高清 · 短边 ≥ 1080 px']]) {
      const option = element('option', '', label);
      option.value = value;
      batchSize.append(option);
    }
    batchToolbar.append(batchTitle, batchSize, batchSelectAll, batchRescan);
    const batchFilters = element('div', 'batch-toolbar');
    function batchSelect(title, options) {
      const control = element('select');
      control.setAttribute('aria-label',title);
      for (const [value,label] of options) control.add(new Option(label,value));
      control.addEventListener('change', event => { if (event.isTrusted && !busy) updateBatch(); });
      batchFilters.append(control);
      return control;
    }
    const shape = batchSelect('图片方向',[['','全部方向'],['tall','竖图'],['wide','横图'],['square','方图']]);
    const format = batchSelect('图片格式',[['','全部格式'],['jpg','JPEG'],['png','PNG'],['webp','WebP'],['gif','GIF'],['avif','AVIF']]);
    const variants = batchSelect('同图去重',[['best','同址保留大图'],['all','显示各尺寸']]);
    const archive = button('batch-archive','按页面建集合');
    archive.addEventListener('click', event => {
      if (!event.isTrusted || busy || !currentLibrary()) return;
      createForm.hidden = false;
      name.placeholder = chosenId ? '在所选集合下新建' : '新集合名称';
      name.value = (document.title.trim() || location.hostname).replace(/[\\/:*?"<>|]/g,' ').trim().slice(0,120);
      name.select();
      name.focus();
    });
    batchFilters.append(archive);
    const batchGrid = element('div', 'batch-grid');
    const batchSummary = element('p', 'status batch-status');
    batchSummary.setAttribute('role', 'status');
    const batchActions = element('div', 'batch-actions');
    const batchRetry = button('batch-retry retry-save', '重试失败图片');
    const batchSave = button('batch-save save', '保存所选图片');
    batchActions.append(batchRetry, batchSave);
    batchPanel.append(batchToolbar, batchFilters, batchGrid, batchSummary, batchActions);
    body.append(well, fields, destinations, useRules, createForm, batchPanel, status);
    const foot = element('footer');
    const retry = button('', '重新连接');
    const create = button('create', '新建集合');
    const save = button('save', '保存当前网页');
    const retrySave = button('retry-save', '重试保存');
    const enable = button('enable', '启用拖图采集');
    const batchToggle = button('batch-toggle', '批量采集图片');
    batchToggle.setAttribute('aria-expanded', 'false');
    batchToggle.hidden = fromDrag;
    foot.append(retry, create, batchToggle, save, retrySave, enable);
    // Only drop zones belong to the transient panel. Search, batch, library
    // switching and creation remain on the manually opened panel.
    if (fromDrag) panel.append(body);
    else panel.append(head, body, foot);
    shadow.append(panel);
    resize();
    document.documentElement.append(host);
    const resizeOptions = { passive: true, signal: viewportListeners.signal };
    window.addEventListener('resize', resize, resizeOptions);
    window.visualViewport?.addEventListener('resize', resize, resizeOptions);
    window.visualViewport?.addEventListener('scroll', resize, resizeOptions);

    let catalog;
    let chosenId = null;
    let loaded = false;
    let busy = false;
    let interrupted = null;
    let manualTarget = false;
    let batchRunning = false;
    let batchEntries = null;
    let batchTruncated = false;
    let batchDraftReady = false;
    let route;
    let routeVersion = 0;
    let collectionsById = new Map();
    const dropTargets = new WeakMap();
    let pointerOver;
    let defaultLabel = '';

    function describeDrop() {
      if (fromDrag && pointerOver && pointerOver !== well) {
        currentLabel.textContent = pointerOver.textContent;
        currentLabel.removeAttribute('data-error');
      } else {
        currentLabel.textContent = defaultLabel;
        currentLabel.toggleAttribute('data-error', loaded && usesRules() && Boolean(route?.error));
      }
    }

    function report(text, error = false) {
      status.textContent = text;
      status.hidden = !text;
      status.toggleAttribute('data-error', error);
    }

    function currentLibrary() {
      return catalog?.libraries.find(row => row.targetId === library.value);
    }

    function target(collectionId = chosenId) {
      const row = currentLibrary();
      if (!row) return undefined;
      return { targetId: row.targetId, libraryId: row.libraryId, collectionId };
    }

    function usesRules() {
      return catalog?.canRouteCapture === true && !manualTarget;
    }

    function captureTarget(collectionId = chosenId, explicit = false) {
      return usesRules() && !explicit ? undefined : target(collectionId);
    }

    async function refreshRoute() {
      const version = ++routeVersion;
      route = undefined;
      if (!loaded || !usesRules()) return;
      try {
        const result = await send('route', { kind: imageURL ? 'image' : 'page', url: imageURL || location.href, sourceLink: imageDetails?.sourceLink });
        if (version === routeVersion) route = result;
      } catch (error) {
        if (version === routeVersion && error.status === 409) route = { error: error.message };
      }
      if (version === routeVersion && host.isConnected) setInteractive(Boolean(currentLibrary()) && loaded);
    }

    function collectionName(collectionId) {
      const names = [];
      const traversed = new Set();
      for (let row = collectionsById.get(collectionId); row && !traversed.has(row.id); row = collectionsById.get(row.parentId)) {
        names.unshift(row.name);
        traversed.add(row.id);
      }
      return names.join(' / ') || '库根目录';
    }

    function setInteractive(enabled) {
      if (fromDrag) heading.textContent = enabled ? '见藏 · ' + currentLibrary().name : '见藏';
      fields.hidden = fromDrag || !enabled;
      destinations.hidden = !enabled || (fromDrag && !destinations.childElementCount);
      create.hidden = !enabled || catalog?.canCreate !== true;
      useRules.hidden = !enabled || catalog?.canRouteCapture !== true || !manualTarget;
      useRules.disabled = busy;
      save.disabled = !enabled || busy;
      defaultLabel = enabled ? (usesRules() ? (route?.error ||
        (route?.destination ? (route.ruleName ? `${route.ruleName} · ` : '') + route.destination : '按采集规则归档')) :
        collectionName(chosenId)) : fromDrag ? '见藏默认接收位置' : '连接见藏后可选择集合';
      describeDrop();
      if (!enabled) createForm.hidden = true;
      library.disabled = busy;
      filter.disabled = busy;
      create.disabled = busy;
      createSubmit.disabled = busy;
      batchToggle.disabled = busy;
      close.disabled = batchRunning;
      updateBatch();
    }

    function updateEnableButton() {
      enable.hidden = fromDrag || automatic;
    }

    function renderRows() {
      const row = currentLibrary();
      collectionsById = new Map(row?.collections.map(entry => [entry.id, entry]));
      const term = filter.value.trim().toLocaleLowerCase('zh-CN');
      const entries = row ? [{ id: null }, ...row.collections] : [];
      // The header accepts a drop at the default destination. Don't repeat
      // it as a row unless a routing rule may choose a different target.
      const choices = fromDrag && !usesRules() ? entries.filter(entry => entry.id !== chosenId) : entries;
      const matches = choices.map(entry => ({ id: entry.id, path: collectionName(entry.id) }))
        .filter(entry => entry.path.toLocaleLowerCase('zh-CN').includes(term));
      destinations.replaceChildren();
      for (const entry of matches.slice(0, 180)) {
        const choice = button('row', '');
        choice.title = entry.path;
        choice.setAttribute('aria-pressed', String(entry.id === chosenId && !usesRules()));
        choice.append(element('i', 'folder'), element('span', '', entry.path));
        choice.addEventListener('click', event => {
          if (!event.isTrusted || busy) return;
          chosenId = entry.id;
          manualTarget = true;
          createForm.hidden = true;
          destinations.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
          choice.setAttribute('aria-pressed', 'true');
          setInteractive(true);
        });
        dropArea(choice, () => entry.id);
        destinations.append(choice);
      }
      if (!matches.length && !fromDrag) destinations.append(element('p', 'empty', '没有匹配的集合'));
      if (matches.length > 180) destinations.append(element('p', 'empty', '显示前 180 项，可输入名称缩小范围。'));
      setInteractive(Boolean(row) && loaded);
    }

    async function load(connect, preferred = manualTarget ? target() : undefined, readyCatalog) {
      loaded = false;
      retry.hidden = true;
      setInteractive(false);
      if (!busy) report(connect ? '正在连接见藏…' : '正在读取采集位置…');
      try {
        catalog = readyCatalog || await send('targets', { connect, allowCache: fromDrag });
        if (!host.isConnected) return;
        const wanted = preferred || catalog.target;
        const selected = catalog.libraries.find(row => row.targetId === wanted?.targetId && row.libraryId === wanted.libraryId);
        library.replaceChildren(...catalog.libraries.map(row => new Option(row.name, row.targetId)));
        library.value = selected?.targetId || catalog.libraries[0]?.targetId || '';
        chosenId = selected?.collections.some(row => row.id === wanted.collectionId) ? wanted.collectionId : null;
        loaded = true;
        renderRows();
        void refreshRoute();
        if (busy || interrupted) return;
        if (!catalog.libraries.length) report('见藏没有可接收的素材库。请先在见藏中选择一个可写库。', true);
        else if ((!chosenId && wanted?.collectionId) || (!selected && wanted?.targetId)) {
          report('原采集位置暂不可用，请选择当前集合。', true);
        }
        else report(catalog.offline ? '见藏暂未连接。所选素材将保存在待保存列表。' : '');
      } catch (error) {
        if (!busy && !interrupted) {
          retry.hidden = false;
          if (fromDrag && !connect && error.status === 401) report('首次保存时，请在见藏中同意连接。');
          else report(error.message, true);
        }
      }
    }

    async function submitPage(payload, retrying = false) {
      if (busy || !loaded || !currentLibrary()) return;
      busy = true;
      interrupted = null;
      retrySave.hidden = true;
      retry.hidden = true;
      const saving = { ...payload, requestId: payload.requestId || requestId() };
      setInteractive(Boolean(currentLibrary()) && loaded);
      report('正在保存到见藏…');
      try {
        const result = await send('page', { ...saving, retry: retrying });
        report(savedNotice(result));
      } catch (error) {
        interrupted = saving;
        retrySave.hidden = false;
        retry.hidden = error.status !== 401;
        report(error.message, true);
      } finally {
        busy = false;
        setInteractive(Boolean(currentLibrary()) && loaded);
      }
    }

    function matchesBatchSize(entry) {
      return !entry.duplicate && batchMatch(entry.image, Number(batchSize.value), shape.value, format.value);
    }

    function saveBatchDraft() {
      localBatchDraft = batchEntries.filter(entry => entry.state === 'new' && entry.checkbox.checked).map(entry => entry.image);
      void send('batch-draft', { images: localBatchDraft }).catch(() => {});
    }

    function updateBatch() {
      if (batchEntries === null) return;
      const winners = new Map();
      let duplicates = 0;
      for (const entry of batchEntries) {
        entry.duplicate = false;
        if (variants.value !== 'best' || !batchMatch(entry.image, Number(batchSize.value),shape.value,format.value)) continue;
        const best = winners.get(entry.variant);
        if (!best) { winners.set(entry.variant,entry); continue; }
        // Prefer a saved or in-flight variant, otherwise the largest.
        if (best.state !== 'new' || entry.state === 'new' && entry.area <= best.area) entry.duplicate = true;
        else { best.duplicate = true; winners.set(entry.variant,entry); }
        duplicates++;
      }
      const available = batchEntries.filter(entry => entry.state === 'new' && matchesBatchSize(entry));
      const selected = available.filter(entry => entry.checkbox.checked).length;
      const hidden = batchEntries.filter(entry => entry.state === 'new' && entry.checkbox.checked && !matchesBatchSize(entry)).length;
      const saved = batchEntries.filter(entry => entry.state === 'saved').length;
      const failed = batchEntries.filter(entry => entry.state === 'failed').length;
      const pending = batchEntries.filter(entry => entry.state === 'pending').length;
      for (const entry of batchEntries) {
        entry.card.hidden = entry.state === 'new' && !matchesBatchSize(entry);
        entry.checkbox.disabled = busy || entry.state !== 'new';
        entry.detail.textContent = entry.message || `${entry.image.width} × ${entry.image.height}`;
        entry.detail.toggleAttribute('data-error', entry.state === 'failed');
      }
      const visible = batchEntries.filter(entry => !entry.card.hidden).length;
      batchTitle.textContent = `图片 · ${visible} / ${batchEntries.length}`;
      batchSelectAll.textContent = available.length && selected === available.length ? '取消全选' : '全选';
      batchSelectAll.disabled = busy || !batchDraftReady || !available.length;
      batchRescan.disabled = busy || !batchDraftReady;
      for (const control of [batchSize,shape,format,variants,archive]) control.disabled = busy || !batchDraftReady;
      archive.hidden = catalog?.canCreate !== true;
      archive.disabled ||= !loaded || !currentLibrary();
      batchSave.textContent = selected ? `保存 ${selected} 张图片` : '保存所选图片';
      batchSave.disabled = busy || !batchDraftReady || !loaded || !selected || !currentLibrary();
      batchRetry.hidden = !failed;
      batchRetry.disabled = busy || !loaded;
      const destination = usesRules() ? '按采集规则分别归档' : collectionName(chosenId);
      const counts = [saved && `已保存 ${saved} 张`, failed && `失败 ${failed} 张`, pending && `处理中 ${pending} 张`].filter(Boolean);
      if (duplicates) counts.push(duplicates+' 个同址尺寸已隐藏');
      if (hidden) counts.push(`${hidden} 张已勾选但被筛选隐藏`);
      if (batchTruncated) counts.push('可滚动或翻页后重扫');
      if (!batchEntries.length) counts.push('暂未发现已加载的图片。翻到需要的图片后可重扫。');
      else if (!visible) counts.push('没有符合筛选条件的图片。');
      else if (!saved && !failed && !pending) counts.unshift(
        usesRules() ? destination : `保存到「${destination}」`);
      batchSummary.textContent = counts.join(' · ');
    }

    function newBatchEntry(image, index, checked = false) {
      const card = element('label', 'batch-item');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked;
      checkbox.setAttribute('aria-label', image.name || `图片 ${index + 1}`);
      checkbox.addEventListener('change', event => {
        if (!event.isTrusted) return;
        saveBatchDraft();
        updateBatch();
      });
      const thumbnail = element('img');
      thumbnail.alt = '';
      thumbnail.decoding = 'async';
      thumbnail.loading = 'lazy';
      thumbnail.src = image.url;
      thumbnail.draggable = false;
      const detail = element('span');
      card.append(checkbox, thumbnail, detail);
      return { card, checkbox, detail, image, variant: variantKey(image), area: image.width * image.height, state: 'new' };
    }

    function rescanBatch(fromCurrentPage = true) {
      const { images, truncated } = collectBatchImages(fromCurrentPage ? undefined : anchor);
      // Keep picks and save results, and replace unchecked results with the current scan.
      const previous = new Map(batchEntries.map(entry => [entry.image.url, entry]));
      const rows = new Map(batchEntries.filter(entry => entry.checkbox.checked || entry.state !== 'new')
        .map(entry => [entry.image.url, entry]));
      const gridTop = batchGrid.scrollTop;
      for (const image of images) {
        if (rows.size >= batchDraftLimit) break;
        if (!rows.has(image.url)) rows.set(image.url, previous.get(image.url) || newBatchEntry(image, rows.size));
      }
      batchTruncated = truncated || rows.size >= batchDraftLimit;
      batchEntries = [...rows.values()];
      batchGrid.replaceChildren(...batchEntries.map(entry => entry.card));
      batchGrid.scrollTop = gridTop;
      updateBatch();
    }

    async function openBatch() {
      batchEntries = [];
      rescanBatch(false);
      const previous = await send('batch-draft').catch(() => ({ images: [] }));
      if (!host.isConnected) return;
      const remote = new Map(previous.images.map(image => [image.url, image]));
      for (const image of localBatchDraft) remote.set(image.url, image);
      const rows = new Map(batchEntries.map(entry => [entry.image.url, entry]));
      const selected = [];
      for (const image of [...remote.values()].slice(0, batchDraftLimit)) {
        const entry = rows.get(image.url) ?? newBatchEntry(image, selected.length);
        entry.checkbox.checked = true;
        selected.push(entry);
        rows.delete(image.url);
      }
      batchEntries = [...selected, ...rows.values()].slice(0, batchDraftLimit);
      batchGrid.replaceChildren(...batchEntries.map(entry => entry.card));
      batchDraftReady = true;
      updateBatch();
    }

    async function submitBatch(retrying) {
      if (busy || !loaded || !currentLibrary()) return;
      const entries = batchEntries.filter(entry => retrying ? entry.state === 'failed' :
        entry.state === 'new' && entry.checkbox.checked && matchesBatchSize(entry));
      if (!entries.length) return;
      busy = batchRunning = true;
      const destination = captureTarget();
      for (const [index, entry] of entries.entries()) {
        entry.payload ??= { batchIndex: entries.length > 1 ? index + 1 : undefined, url: entry.image.url, pageURL: entry.image.pageURL, sourceLink: entry.image.sourceLink,
          name: entry.image.name, postIndex: entry.image.postIndex, postNote: entry.image.postNote, target: destination, requestId: requestId() };
        entry.state = 'pending';
        entry.message = '等待保存';
      }
      setInteractive(true);
      let next = 0;
      async function saveImages() {
        while (next < entries.length) {
          const entry = entries[next++];
          entry.message = '正在保存';
          updateBatch();
          try {
            const result = await send('image', { ...entry.payload, batch: true, retry: retrying });
            entry.state = result.waiting ? 'pending' : 'saved';
            entry.message = result.waiting || result.existing ? result.message : result.destination ? `已保存 · ${result.destination}` : '已保存';
            entry.checkbox.checked = false;
          } catch (error) {
            entry.state = 'failed';
            entry.message = error.message;
          }
          updateBatch();
        }
      }
      try {
        await Promise.all([saveImages(), saveImages()]);
        const confirmed = entries.find(entry => entry.state === 'saved');
        if (confirmed) void send('batch-tone', { requestId: confirmed.payload.requestId }).catch(() => {});
      } finally {
        busy = batchRunning = false;
        saveBatchDraft();
        setInteractive(Boolean(currentLibrary()) && loaded);
      }
    }

    function canDrop(node) {
      return dropTargets.has(node) && !!imageURL && !busy && (loaded || (fromDrag && node === well));
    }

    function beginReceipt(node, point, payload) {
      const bounds = panel.getBoundingClientRect();
      const row = node.getBoundingClientRect();
      const top = Math.max(0, Math.min(bounds.height - 52, row.top - bounds.top + (row.height - 52) / 2));
      const receipt = element('div', 'panel receipt');
      const label = element('strong', '', '正在保存');
      const description = element('small', '', node === well ? currentLabel.textContent : node.textContent);
      const text = element('span');
      text.append(label, description);
      const icon = element('i');
      icon.setAttribute('aria-hidden', 'true');
      receipt.setAttribute('role', 'status');
      receipt.style.top = top + 'px';
      receipt.append(card?.thumbnail() || element('b', 'mark', '见'), text, icon);
      dismissReceipt?.();
      viewportListeners.abort();
      host.removeAttribute('data-jiancang-collector');
      host.setAttribute('data-jiancang-receipt', '');
      host.style.setProperty('pointer-events', 'none', 'important');
      panel.inert = true;
      shadow.append(receipt);
      collector = undefined;
      const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (animate) {
        panel.animate([
          { clipPath: 'inset(0 round 17px)', opacity: 1 },
          { clipPath: `inset(${top}px 0 ${Math.max(0, bounds.height - 52 - top)}px round 15px)`, opacity: 0 }
        ], { duration: 230, easing: 'cubic-bezier(.21,.76,.22,1)', fill: 'both' })
          .finished.then(() => panel.remove(), () => panel.remove());
        receipt.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 135, delay: 70, easing: 'cubic-bezier(.2,.74,.23,1)', fill: 'both' });
        card?.settle(receipt, point);
      } else panel.remove();
      const current = { requestId: payload.requestId, name: payload.name, where: description.textContent };
      clearTimeout(clearRecentTimer);
      recentDrops.unshift(current);
      if (recentDrops.length > 10) recentDrops.pop();
      clearRecentTimer = setTimeout(() => { remove(); clearRecent(); }, 120000);
      const count = button('recent-count', '');
      count.setAttribute('aria-expanded', 'false');
      count.setAttribute('aria-controls', 'recent-receipts');
      const list = element('div', 'panel receipt-list');
      list.id = 'recent-receipts';
      list.hidden = true;
      list.setAttribute('role', 'list');
      list.setAttribute('aria-label', '最近拖入');
      shadow.append(list);
      receipt.append(count);
      const rows = new Map();
      let timer;
      let closing;
      let locating = false;
      const lifetime = new AbortController();
      dismissReceipt = remove;
      refreshReceipt = refresh;
      function remove() {
        clearTimeout(timer);
        lifetime.abort();
        host.remove();
        if (dismissReceipt === remove) {
          dismissReceipt = refreshReceipt = undefined;
          clearTimeout(clearRecentTimer);
          clearRecentTimer = setTimeout(clearRecent, 30000);
        }
      }
      function hold() {
        clearTimeout(timer);
        closing?.cancel();
      }
      function release(delay) {
        hold();
        timer = setTimeout(() => {
          if (!list.hidden || shadow.activeElement || receipt.matches(':hover')) return;
          if (!animate) return remove();
          closing = receipt.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }],
            { duration: 150, easing: 'cubic-bezier(.38,.04,.38,1)', fill: 'both' });
          closing.finished.then(remove, () => {});
        }, delay);
      }
      function locate(entry, editTitle) {
        const open = button(editTitle ? 'rename' : 'locate', editTitle ? '补标题' : '');
        open.addEventListener('click', async event => {
          event.stopPropagation();
          if (!event.isTrusted || locating) return;
          locating = true;
          hold();
          try {
            await send('locate', { requestId: entry.requestId, editTitle });
            remove();
          } catch (error) {
            if (host.isConnected) { remove(); showCaptureNotice(error.message); }
          } finally { locating = false; }
        });
        return open;
      }
      function render(entry, row) {
        const result = entry.result;
        const waiting = result?.waiting || result?.pending;
        const status = result?.existing ? '已在库中' : '已保存';
        const name = result?.title?.trim();
        const where = result?.destination || entry.where;
        const done = result && !waiting;
        const caption = entry.failed ? '保存失败' : !result ? '正在保存' : waiting ? '等待保存' : name || status;
        const detail = entry.failed ? entry.failed.message : waiting ? result.message || '稍后请查看采集记录'
          : [name && status, where].filter(Boolean).join(' · ');
        const canLocate = done && result.assetId;
        const body = canLocate ? locate(entry, false) : element('span');
        const retry = entry.failed && button('retry-save', '重试');
        if (retry) retry.addEventListener('click', e => { if (e.isTrusted) retryDrop(entry); });
        body.title = [canLocate && '在见藏中查看', name || entry.name, where, entry.failed?.message].filter(Boolean).join(' · ');
        if (row) {
          body.append(element('strong', '', name || entry.name || caption),
            element('small', '', [entry.failed?.message || (done ? status : caption), where].filter(Boolean).join(' · ')));
          row.replaceChildren(body);
          if (retry) row.append(retry);
          else if (canLocate && result.canEditTitle) row.append(locate(entry, true));
          return;
        }
        label.textContent = caption;
        description.textContent = detail;
        if (entry.failed) description.setAttribute('role', 'alert');
        else description.removeAttribute('role');
        receipt.toggleAttribute('data-done', !!done);
        receipt.toggleAttribute('data-locatable', !!canLocate || recentDrops.length > 1 || !!retry);
        // Leave the thumbnail, count and any in-flight landing animation intact.
        receipt.querySelector('.locate, .info')?.remove();
        receipt.querySelector('.rename, .retry-save, i')?.remove();
        text.remove();
        body.classList.add('info');
        body.append(text);
        const trailing = retry || (canLocate && result.canEditTitle ? locate(entry, true) : icon);
        receipt.insertBefore(body, count);
        receipt.insertBefore(trailing, count);
      }
      function refresh(changed) {
        if (!host.isConnected || !recentDrops.includes(changed)) return;
        if (changed === current) render(current);
        if (rows.has(changed)) render(changed, rows.get(changed));
        const failed = recentDrops.filter(e => e.failed).length;
        count.hidden = recentDrops.length < 2;
        count.textContent = failed ? failed + ' 失败' : recentDrops.length + ' 项';
        count.toggleAttribute('data-errors', !!failed);
        count.title = '最近拖入 ' + recentDrops.length + ' 项' + (failed ? '，' + failed + ' 项失败' : '');
        count.setAttribute('aria-label', count.title);
        if (recentDrops.some(e => !e.result && !e.failed)) {
          hold();
          timer = setTimeout(remove, 30000);
        } else release(failed ? 15000 : current.result?.canEditTitle ? 6000 : 3600);
      }
      function expand(open) {
        count.setAttribute('aria-expanded', String(open));
        list.hidden = !open;
        if (!open) return release(1500);
        hold();
        if (!rows.size) for (const entry of recentDrops.slice(1)) {
          const row = element('div');
          row.setAttribute('role', 'listitem');
          rows.set(entry, row);
          render(entry, row);
          list.append(row);
        }
        const r = receipt.getBoundingClientRect();
        const viewport = window.visualViewport;
        const above = r.top - (viewport?.offsetTop || 0);
        const below = (viewport?.height || innerHeight) - above - r.height;
        list.style.maxHeight = Math.max(0, Math.min(280, Math.max(above, below) - 16)) + 'px';
        list.style.bottom = above > below ? (6 - top) + 'px' : 'auto';
        list.style.top = above > below ? 'auto' : (top + 58) + 'px';
      }
      count.addEventListener('click', e => { if (e.isTrusted) expand(list.hidden); });
      const reposition = () => {
        resize();
        if (!list.hidden) expand(true);
      };
      window.addEventListener('resize', reposition, { signal: lifetime.signal });
      window.visualViewport?.addEventListener('resize', reposition, { signal: lifetime.signal });
      for (const item of [receipt, list]) {
        item.addEventListener('pointerenter', hold);
        item.addEventListener('pointerleave', () => release(1500));
        item.addEventListener('focusin', hold);
        item.addEventListener('focusout', () => release(1500));
      }
      document.addEventListener('keydown', e => {
        if (!e.isTrusted || e.key !== 'Escape') return;
        if (list.hidden) remove();
        else { expand(false); count.focus(); }
      }, { signal: lifetime.signal, capture: true });
      document.addEventListener('pointerdown', e => {
        if (!e.composedPath().includes(host)) {
          if (!list.hidden) expand(false);
          else if (current.result || current.failed) remove();
        }
      }, { signal: lifetime.signal, capture: true });
      refresh(current);
      return current;
    }

    function commitDrop(node, point) {
      const payload = { ...imageDetails, url: imageURL, pageURL: location.href, originalTitle: document.title.slice(0, 180), target: captureTarget(dropTargets.get(node)(), node !== well), requestId: requestId() };
      let receipt;
      if (fromDrag) {
        try { receipt = beginReceipt(node, point, payload); }
        catch { dismiss(); } // Unsupported animations cannot block a capture.
      }
      endImageDrag();
      if (!fromDrag) dismiss();
      void saveDroppedImage(payload, false, receipt);
    }

    function pointerTarget({ x, y }) {
      if (document.elementFromPoint(x, y) !== host) return null;
      const node = shadow.elementFromPoint(x, y)?.closest('.well, .row');
      return canDrop(node) ? node : null;
    }

    function movePointer(point) {
      setOver(pointerTarget(point));
    }

    function setOver(node) {
      if (node === pointerOver) return;
      pointerOver?.removeAttribute('data-over');
      node?.setAttribute('data-over', '');
      pointerOver = node;
      describeDrop();
    }

    function dropPointer(point) {
      const node = pointerTarget(point);
      if (node) commitDrop(node, point);
    }

    function dropArea(node, collection) {
      dropTargets.set(node, collection);
      node.addEventListener('dragover', event => {
        if (!event.isTrusted || !canDrop(node)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        setOver(node);
      });
      node.addEventListener('dragleave', event => {
        if (pointerOver === node && (!(event.relatedTarget instanceof Node) || !node.contains(event.relatedTarget))) setOver(null);
      });
      node.addEventListener('drop', event => {
        if (!event.isTrusted || !canDrop(node)) return;
        setOver(node);
        event.preventDefault();
        event.stopImmediatePropagation();
        commitDrop(node, { x: event.clientX, y: event.clientY });
      });
    }

    createForm.hidden = true;
    retry.hidden = true;
    retrySave.hidden = true;
    batchPanel.hidden = true;
    batchRetry.hidden = true;
    updateEnableButton();
    dropArea(well, () => chosenId);
    for (const phase of ['dragover', 'drop']) {
      panel.addEventListener(phase, event => {
        if (event.isTrusted && imageURL) { event.preventDefault(); event.stopPropagation(); }
      });
    }
    function endDrag() {
      pointerOver = undefined;
      shadow.querySelectorAll('[data-over]').forEach(node => node.removeAttribute('data-over'));
      if (fromDrag) dismiss();
      else void refreshRoute();
    }
    function dismiss(force = false) {
      if (batchRunning && !force) return;
      viewportListeners.abort();
      if (collector?.host === host) collector = undefined;
      if (force) host.remove();
      else dismissSurface(host, panel);
    }
    close.addEventListener('click', event => { if (event.isTrusted) dismiss(); });
    panel.addEventListener('keydown', event => { if (event.isTrusted && event.key === 'Escape') dismiss(); });
    filter.addEventListener('input', renderRows);
    library.addEventListener('change', () => {
      chosenId = null;
      manualTarget = true;
      createForm.hidden = true;
      renderRows();
    });
    useRules.addEventListener('click', event => {
      if (!event.isTrusted || busy) return;
      manualTarget = false;
      void load(false, undefined, catalog);
    });
    batchToggle.addEventListener('click', event => {
      if (!event.isTrusted || busy) return;
      batchPanel.hidden = !batchPanel.hidden;
      batchToggle.textContent = batchPanel.hidden ? '批量采集图片' : '收起图片';
      batchToggle.setAttribute('aria-expanded', String(!batchPanel.hidden));
      if (!batchPanel.hidden && batchEntries === null) void openBatch();
      else if (!batchPanel.hidden && batchDraftReady) rescanBatch();
    });
    batchSelectAll.addEventListener('click', event => {
      if (!event.isTrusted || busy || !batchDraftReady) return;
      const available = batchEntries.filter(entry => entry.state === 'new' && matchesBatchSize(entry));
      const check = available.some(entry => !entry.checkbox.checked);
      for (const entry of available) entry.checkbox.checked = check;
      saveBatchDraft();
      updateBatch();
    });
    batchSize.addEventListener('change', event => { if (event.isTrusted) updateBatch(); });
    batchRescan.addEventListener('click', event => { if (event.isTrusted && !busy && batchDraftReady) rescanBatch(); });
    batchSave.addEventListener('click', event => { if (event.isTrusted) void submitBatch(false); });
    batchRetry.addEventListener('click', event => { if (event.isTrusted) void submitBatch(true); });
    retry.addEventListener('click', event => { if (event.isTrusted && !busy) void load(true); });
    retrySave.addEventListener('click', event => {
      if (event.isTrusted && !busy && interrupted) void submitPage(interrupted, true);
    });
    enable.addEventListener('click', event => {
      if (event.isTrusted) void send('options').catch(error => report(error.message, true));
    });
    save.addEventListener('click', event => {
      if (event.isTrusted) void submitPage({ title: document.title, target: captureTarget() });
    });
    create.addEventListener('click', event => {
      if (!event.isTrusted) return;
      createForm.hidden = !createForm.hidden;
      if (!createForm.hidden) {
        name.placeholder = chosenId ? '在所选集合下新建' : '新集合名称';
        name.focus();
      }
    });
    createForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (!event.isTrusted || busy || !name.value.trim()) return;
      const parent = target();
      if (!parent) return;
      busy = true;
      setInteractive(true);
      try {
        const { collection } = await send('collection', { name: name.value.trim(), target: parent });
        createForm.hidden = true;
        name.value = '';
        filter.value = '';
        manualTarget = true;
        await load(false, { ...parent, collectionId: collection.id });
        if (chosenId === collection.id) report('已创建集合。');
      } catch (error) {
        report(error.message, true);
      } finally {
        busy = false;
        setInteractive(Boolean(currentLibrary()) && loaded);
      }
    });
    const cached = fromDrag && warmCatalog?.expires > Date.now() ? warmCatalog.data : null;
    void load(!fromDrag, undefined, cached);
    return { host, fromDrag, dismiss, endDrag, updateEnableButton, movePointer, dropPointer, startDrag(point) {
      if (!busy) {
        anchor = point;
        resize();
        void refreshRoute();
      }
    } };
  }
})();
