'use strict';

const byId = id => document.getElementById(id);
const bridge = window.jiancang;
const labels = Object.freeze({ image: '图片', video: '视频', audio: '音频', pdf: 'PDF', document: '文件', link: '链接' });
const directlyPreviewableVideo = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv']);
const originalImageFormats = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'ico']);
const icons = Object.freeze({
  sparkle: 'M10 3c.5 5.8 2.8 8.2 8 9-5.2.8-7.5 3.2-8 9-.6-5.8-2.8-8.2-8-9 5.2-.8 7.4-3.2 8-9ZM19 2v6m-3-3h6m-3 11v5m-2.5-2.5h5',
  tileGrid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  tag: 'M3 4h9l9 9-8 8-10-10ZM8 8h.01',
  listRows: 'M4 5h1m0 7H4m0 7h1M9 5h11M9 12h11M9 19h11',
  textScan: 'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M7 9h10m-5 0v7m-2 0h4',
  palette: 'M12 3a9 9 0 1 0 0 18c2.5 0 3.5-1.5 2.5-3.5-1.3-2.6.4-3.5 2.5-3.5 2.8 0 4-1.4 4-4C21 6.5 16.7 3 12 3ZM7 12h.5m1-4h.5m3-1.5h.5M16 8h.5',
  leftRail: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16',
  heart: 'M12 21 3.6 12.4C-1 7 6 0 12 6.5 18 0 25 7 20.4 12.4Z',
  adjust: 'M3 6h9m5 0h4M3 12h4m5 0h9M3 18h9m5 0h4M12 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M7 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M12 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  film: 'M3 5h18v14H3zM9 5v14m6-14v14M3 9h6m6 0h6M3 15h6m6 0h6',
  all: 'M4 6h16v13H4zM8 3h8M7 15l3-3 3 3 2-2 2 2',
  star: 'm12 3 2.8 5.6 6.2.9-4.5 4.4 1.1 6.1-5.6-2.9-5.6 2.9 1.1-6.1-4.5-4.4 6.2-.9z',
  tray: 'M4 5h16l2 10v4H2v-4zM2 14h6l2 2h4l2-2h6',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h.1M7 17h.1',
  trash: 'M4 6h16M9 6V4h6v2m3 0-1 14H7L6 6m4 4v6m4-6v6',
  folder: 'M3 7h7l2 2h9v11H3z',
  folderOpen: 'M3 19V6h7l2 2h8v4M3 19l3-8h16l-3 8z',
  search: 'M16.6 16.6 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0z',
  refresh: 'M20.5 9A8.5 8.5 0 0 0 6 5.2L3.5 8M3.5 8V3M3.5 8H9m-5.5 7A8.5 8.5 0 0 0 18 18.8l2.5-2.8m0 0v5m0-5H15',
  close: 'm6 6 12 12M18 6 6 18',
  chevronLeft: 'm15 5-7 7 7 7',
  chevronRight: 'm9 5 7 7-7 7',
  chevronDown: 'm5 9 7 7 7-7',
  external: 'M13 4h7v7m0-7-9 9m0-8H5v14h14v-6',
  export: 'M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  image: 'M3 5h18v14H3zM3 16l5-5 5 5 3-3 5 4M15 9h.1',
  video: 'M3 6h13v12H3zm13 4 5-3v10l-5-3',
  livePhoto: 'M12 3v.1m6.4 2.5.1.1M21 12h.1m-2.7 6.4.1.1M12 21v.1m-6.4-2.7-.1.1M3 12h.1m2.5-6.4.1-.1M17.5 12a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0Zm-3.5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  audio: 'M9 18V6l11-2v12m-11 2a3 2 0 1 1-6 0 3 2 0 1 1 6 0zm11-2a3 2 0 1 1-6 0 3 2 0 1 1 6 0z',
  link: 'm9 15 6-6m-4 9-2 2a3.6 3.6 0 0 1-5-5l4-4a3.6 3.6 0 0 1 5 0m0-5 2-2a3.6 3.6 0 0 1 5 5l-4 4a3.6 3.6 0 0 1-5 0',
  document: 'M5 3h9l5 5v13H5zm9 0v6h5M8 13h8m-8 4h8',
  cloud: 'M7 18h11a4 4 0 0 0 0-8h-.5a6 6 0 0 0-11.6 1 3.5 3.5 0 0 0 1.1 7z',
  cloudDownload: 'M18 17a4 4 0 0 0 0-8h-.5a6 6 0 0 0-11.5 1.2A3.5 3.5 0 0 0 6 17m6-4v9m-3-3 3 3 3-3',
  plus: 'M12 5v14M5 12h14',
  back: 'M20 12H4m7-7-7 7 7 7',
  inspector: 'M3 5h18v14H3zM15 5v14',
  layout: 'M3 4h7v10H3zM14 4h7v6h-7zM3 17h7v3H3zM14 13h7v7h-7z',
  captions: 'M4 5h16v10H4zM8 19h8',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  grip: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
  eagle: 'M3 7h18v12H3zM6 7V4h12v3M8 13h8m-6 3h4',
  warning: 'M12 3 2 20h20L12 3zm0 6v5m0 3h.01',
  slidePlay: 'M6 4v16l13-8z',
  display: 'M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v4M8 21h8',
  moon: 'M20.4 15.1A8.7 8.7 0 0 1 8.9 3.6a8.8 8.8 0 1 0 11.5 11.5Z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4',
  libraries: 'M3 5h18v14H3zM8 5v14m5-10h5m-5 4h5',
  check: 'm5 12 4 4 10-10',
  multiselect: 'M5 4h14v16H5zM8 12l3 3 5-6',
  compare: 'M3 5h18v14H3zM12 5v14m-7-4 2-3 2 3m6 0 2-3 2 3',
  untagged: 'M3 4h8l9 9-7 7-9-9V4Zm4 3h.01M4 21 20 5',
  history: 'M3 5v6h6M3.8 10.4A8.5 8.5 0 1 1 5 17m7-9v4l3 2',
  pin: 'm9 4 9 9m-8-8 6-2 5 5-2 6m-9-9L8 9l-4 1 10 10 1-4 4-2M9 15l-6 6',
  drag: 'M4 4h10v10H4zm10 3h6v13H7v-6m7 0 6 6',
  copy: 'M8 8h12v12H8zM16 5V4H4v12h1',
  undo: 'M8 4 3 9l5 5M3 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M16 4l5 5-5 5m5-5H10a5 5 0 0 0 0 10h3',
  edit: 'M13 7l4 4M4 20l4.5-1L20 7l-4-4L4.5 15z',
  trim: 'M7 4H4v16h3m10-16h3v16h-3M9 12h6',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9.5 9a2.5 2.5 0 1 1 4 2c-1.1.8-1.5 1.3-1.5 2.5m0 3h.01',
});

const sections = [
  { id: 'all', title: '全部素材', icon: 'all' },
  { id: 'favorites', title: '收藏', icon: 'heart' },
  { id: 'stash', title: '暂存选片', icon: 'multiselect' },
  { id: 'unfiled', title: '未分类', icon: 'tray' },
  { id: 'copies', title: '多库存放', icon: 'copy' },
  { id: 'untagged', title: '未标注', icon: 'untagged' },
  { id: 'recent', title: '最近查看', icon: 'history' },
  { id: 'trash', title: '回收站', icon: 'trash' },
];
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });
const listDateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
const syncDateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' });
const counts = new Intl.NumberFormat('zh-CN');
const searchInput = byId('search-input');
const gallery = byId('asset-grid');
const scrollingGallery = byId('gallery-scroll');
const workspace = byId('workspace');
const startupPage = byId('workspace-startup');
const startupMessage = byId('workspace-startup-message');
const retryStartup = byId('retry-workspace-startup');
const preview = byId('preview-panel');
const browser = byId('browser');
const viewerElement = byId('viewer');
const viewerToolbar = viewerElement.querySelector('.viewer-toolbar');
const windowsCaption = window.jiancang.windowsCaption === true;
document.body.toggleAttribute('data-windows-caption', windowsCaption);
// A2 keeps the preview toolbar inside the center pane.
const viewerViewport = byId('viewer-viewport');
const viewerMedia = byId('viewer-media');
const librariesDialog = byId('libraries-dialog');
const warningsDialog = byId('warnings-dialog');
const exportDialog = byId('export-results-dialog');
const compareDialog = byId('compare-dialog');
const shortcutDialog = byId('shortcut-dialog');
const appMenu = byId('app-menu');
let comparison;
const directories = new Map();
const children = new Map();
const totals = new Map();
const openedCollections = new Set();
const assetById = new Map();
const favoriteWrites = new Map();
const trashWrites = new Map();
let trashPreviewScheduled = false;
const collectionDragType = 'application/x-jiancang-collection-asset';
let collectionDrag = null;
let collectionDropRow = null;

let state = { library: null, libraries: [], catalogs: [], activeLibraryId: null, message: null };
let browseCatalog = null;
let libraryCopies = null;
let archivePlan;
window.jianCangArchiveThumbnail = (id, libraryId) => {
  const library = state?.libraries?.find(row => row.libraryId === libraryId && row.status !== 'unavailable');
  const asset = library && assetById.get(collectionKey(library.id, id));
  return asset ? assetURL('thumbnail', asset) : null;
};
const visibleCopyIds = new Map();
window.addEventListener('jiancang-nas-archive-plan', event => receiveArchivePlan(event.detail));
window.jiancangTauriPlatform?.nasArchive?.status().then(plan => {
  if (!archivePlan) receiveArchivePlan(plan);
}).catch(() => {}); // Offline: rank by verified/local availability alone.
let lastCatalogKey;
let libraryRowsKey;
let navigationShapeKey;
let section = 'all';
let collectionId = null;
let selectedId = null;
let selectionKey = '';
let restoreFocus = null;
let busy = false;
let toastTimer;
let visibleAssets = [];
const visiblePositions = new Map();
const syncedCovers = window.createSyncedPostCovers({
  bridge, libraries: () => state.libraries, changed: () => renderGallery({ preserveViewport: true }), warn: showToast
});
const photoStacks = window.createJianCangPhotoStacks(localStorage, showToast, syncedCovers);
const stackOption = document.getElementById('post-stack-enabled');
stackOption.checked = photoStacks.enabled;
stackOption.addEventListener('change', () => {
  photoStacks.setEnabled(stackOption.checked);
  renderGallery({ animateStacks: true, preserveViewport: true });
});
function changeStack(id, type) {
  if (type === 'stack-gaps') {
    const gaps = photoStacks.menuStatus(id)?.gaps;
    if (gaps?.length) {
      void navigator.clipboard.writeText('当前范围未见序号 ' + gaps.join('、'))
        .then(() => showToast('已复制本组缺号清单。'), () => showToast('无法复制，请检查剪贴板权限。'));
    }
    return;
  }
  if (type === 'stack-select') {
    const ids = photoStacks.selectGroup(id);
    if (ids.length > 1) {
      renderGallery({ animateStacks: true, preserveViewport: true });
      batchAnchor = id;
      applyAssetSelection(new Set(ids), id);
    }
    return;
  }
  if (photoStacks.action(id, type)) {
    const toggle = type === 'stack-toggle';
    renderGallery({ animate: toggle, animateStacks: toggle, preserveViewport: true, stackAnchor:id });
  }
}
let visibleImports = [];
let importPreviewFrame = 0;
let previewableAssets = [];
const previewIndices = new Map();
let viewer = null;
let viewerRemoval = null;
let viewerMotion;
let zoomFrame = 0;
let batchMode = false;
let batchWorking = false;
let crossLibraryWrite = false;
let keyboardRatingPending = false;
let deferredLibraryState = null;
let batchAnchor;
const batchIds = new Set();
let marqueeSelection = null;
let batchInspectorDraft;
const catalogProjection = new Map();
const mediaLoads = new WeakMap();
const livePhotoPlayers = new WeakMap();
const livePhotoLoops = new Set();
const pdfPreviews = new WeakMap();
const pdfPages = new Map();
const retryKeys = new Map();
const preparedDragCopies = new Map();
const dragPreparations = new Map();
const collectionDropTargets = new WeakMap();
let waitingDrag, nativeDrag;
let syncPanelId = null;
let syncAffectedLimit = 40;
let syncBackfillTimer;
let syncBackfillJob;
let syncBackfillBusy = false;
let syncPanelBusy = false;
let syncPanelError = null;
let beforeSmart = null;
const navigationHistory = { back: [], forward: [] };
const navigationHistoryLimit = 80;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const catalogEdits = window.createJianCangCatalogEdits((write, accepted, message) => {
  write.finishPlacement?.(accepted);
  if (message) showToast(message);
});
const collectionOrder = window.createJianCangCollectionOrder({ tree: byId('collection-tree'), reduceMotion,
  getItem: id => directories.get(id),
  getSiblings: item => children.get(directories.has(item.parentId) ? item.parentId : null) || [],
  canMove: canMoveCollection, moveParent: moveCollectionParent,
  render: renderCollectionOrdering, announce: showToast });
const collectionFinder = window.createJianCangCollectionFinder({ dialog: byId('collection-finder'),
  getLibraries: () => catalogEntries().map(entry => {
    const { libraryId: registrationId, library } = entry;
    return { registrationId, id: library.libraryId, kind: library.kind, name: library.directoryName,
      collections: library.collections, revision: catalogKey(entry) };
  }), onPick: openFoundCollection });
const listHeader = byId('asset-list-header');
const sortSelect = byId('sort-select');
const cardVideoPosters = new WeakMap();
const queuedCardPosters = new Set();
const maximumActiveCardPosters = 6;
let desktopWorkspace;
let activeCardPosters = 0;
let cardPosterPumpScheduled = false;
const continuous = window.createContinuousGallery({ gallery, scroller: scrollingGallery, listHeader, makeCard, cardKey, updateCard,
  setCardVisible(element, visible) {
    window.jcInteractions.cardVisible(element, visible);
    cardVideoPosters.get(element)?.setVisible(visible);
  },
  disposeCard: element => {
    desktopWorkspace?.stopHover(element);
    window.jcInteractions.cardVisible(element, false);
    cardVideoPosters.get(element)?.dispose();
  },
});
const audioCardPreview = window.createJianCangAudioCardPreview({ gallery, scroller: scrollingGallery,
  enabled: () => !viewer && !batchMode && !document.querySelector('dialog[open]') });
const cancelMarquee = continuous.selectMarquee({
  getSelection: currentSelectionIds,
  onPreview(ids) {
    marqueeSelection = ids;
    if (!preview.hidden) renderBatchInspector();
  },
  onCancel() {
    marqueeSelection = null;
    renderInspector();
  },
  onSelect(ids) {
    marqueeSelection = null;
    applyAssetSelection(ids, null);
    batchAnchor = selectedId;
  },
});
const assetFilters = window.createJianCangFilters({ kind: byId('kind-filter'), onChange: resetGallery });
const boards = window.createJianCangProjectBoards({
  present:assets => presentReadOnly(assets.map(asset => ({asset}))),
  getAssets: () => visibleAssets, getAsset: boardAsset,
  getImage: asset => assetURL('board-image', asset), exportBoard: bridge.exportBoard,
  getLibraries: () => state.libraries, importProject: bridge.importBoardProject, bridge,
  exportOriginals: board => exportTools.openBoard(board), notify: showToast });
const browseHandoff = window.createBrowseHandoff({
  openBatch: (source, id) => pickingShortlists.open([], { source, id }),
  bridge, view: captureView, notify: showToast, resume: resumeHandoff,
  getLibraries: () => state.libraries.filter(entry => entry.kind === 'jiancang' && entry.status === 'available' && entry.format === 6 && entry.libraryId),
  getAsset: (registrationId, id) => boardAsset({ registrationId, id }),
});
const pickingShortlists = window.createJianCangPickingShortlists({
  handoff: browseHandoff,
  bridge,
  libraries: () => state.libraries.filter(entry => entry.kind === 'jiancang' && entry.status === 'available' && entry.format === 6),
  getAsset: (registrationId, id) => boardAsset({ registrationId, id }),
  onExport: assets => exportTools.open(assets),
  onRate: async (asset, value) => {
    const result = await organizer.setRating(asset, value);
    return result?.ok === true && !(result.pending > 0);
  },
});
const backgroundTasks = window.createJianCangBackgroundTasks({ bridge,
  getLibraries: () => state.libraries.filter(entry => entry.kind === 'local' || entry.kind === 'jiancang').map(entry => ({
    id: entry.id, name: libraryName(entry), writable: entry.status === 'available' && isWritable(entry),
  })),
  openImport: options => void intake.open(options),
  openSuggestions: options => void suggestionTools.open(undefined, options),
  openCapture: () => void browserCaptureTools.open({ showHistory: true }),
  manageLibraries: openLibraryManager,
});
const suggestionTools = window.createJianCangAssetSuggestions({ bridge, notify: showToast, onTaskSummary: backgroundTasks.updateSuggestions,
  glyph,
  thumbnailURL(registrationId, id) {
    const key = collectionKey(registrationId, id);
    return assetURL('thumbnail', assetById.get(key) ?? { id: key, sourceLibraryId: registrationId, sourceAssetId: id });
  },
  openEagleWrite: id => configureEagleWrite(id, true),
  openSyncStatus(id) {
    openSyncPanel(id);
    const panel = byId('sync-write-dialog');
    if (!panel.open) throw new Error('此同步库已断开，请重新连接后检查。');
    return new Promise(resolve => panel.addEventListener('close', resolve, { once: true }));
  },
  copyAsset({ registrationId, id }) {
    const catalog = catalogEntries().find(entry => entry.libraryId === registrationId);
    const asset = catalog && projectedCatalog(catalog).assets.find(item => item.sourceAssetId === id);
    if (!asset || asset.trashed) { showToast('此素材已不可用。'); return; }
    void intake.open({ assets: [asset] });
  },
});
const readingDiagnostics = window.createJianCangLibraryDiagnostics({ dialog: warningsDialog, notify: showToast,
  refresh: id => requestState('refresh', id),
  relocate: id => requestState('relocateLibrary', id),
  reveal: id => bridge.revealLibrary(id),
  revealItem: (id, revision, index) => bridge.revealReadingItem(id, revision, index),
  retrieve: (id, ids) => cloudTools.open(id, ids ? { ids } : undefined),
  locate: locateReadingAsset,
});
// Only offer the dedicated undo while the last change in this library is our batch.
const curationBatches = new Map();
function canUndoCuration(id) {
  const batch = curationBatches.get(id);
  const target = state.libraries.find(entry => entry.id === id);
  if (!batch || !isWritable(target) || trashWriteInProgress(id)) return false;
  const history = target.kind === 'jiancang' ? target.writeStatus : catalogEntries().find(entry => entry.libraryId === id)?.library;
  return Boolean(history?.canUndo && batch.revision === String(target.kind === 'jiancang' ? history.undoRevision : history.revision));
}

async function undoCuration(id) {
  if (!canUndoCuration(id)) throw new Error('素材库已有新变化，无法直接撤销这批整理。');
  const { revision, count } = curationBatches.get(id);
  const result = await mutateLocal(id, { action: 'undo', revision });
  if (!result?.ok) throw new Error(result?.message || '撤销失败，请刷新后重试。');
  curationBatches.delete(id);
  if (result.state) setState(result.state);
  return { count };
}

async function applyCuration(rows) {
  const id = rows[0]?.asset.sourceLibraryId;
  if (!id || !browseCatalog || trashWriteInProgress(id)) throw new Error('当前素材库暂不可用，请稍后重试。');
  const prefix = id + ':';
  const entries = rows.map(({ asset, collection, tags }) => {
    const current = assetById.get(asset.id);
    const existing = collection && !collection.create;
    const target = existing && directories.get(collection.id);
    if (!current || current.trashed || !writableAsset(current) || asset.sourceLibraryId !== id ||
        current.sourceLibraryId !== id || current.sourceAssetId !== asset.sourceAssetId ||
        assetContentRevision(current) !== assetContentRevision(asset) ||
        (existing && (!collection.id.startsWith(prefix) || target?.name !== collection.name || target.parentId !== collection.parentId)) ||
        asset.collectionIds.some(folder => !folder.startsWith(prefix)) ||
        (!collection && !tags.length) ||
        (asset.collectionIds.length && (!asset.collectionIds.includes(collection?.id) || !tags.length))) {
      throw new Error('素材或集合已变化，请重新打开智能整理。');
    }
    // The writer validates the original preview snapshot before making any changes.
    return { id: asset.sourceAssetId, expected: { name: asset.name, note: asset.note, tags: asset.tags,
      fileVersion: asset.fileVersion ?? null,
      collectionIds: asset.collectionIds.map(folder => folder.slice(prefix.length)) },
      collection: !collection ? null : collection.create ? { create: true, name: collection.name } :
        { id: collection.id.slice(prefix.length), name: collection.name,
          parentId: collection.parentId?.startsWith(prefix) ? collection.parentId.slice(prefix.length) : null }, addTags: tags };
  });
  const result = await mutateLocal(id, { action: 'applyCuration', entries });
  if (!result?.ok) throw new Error(result?.message || '应用整理建议失败，请重试。');
  if (result.undoRevision) curationBatches.set(id, { revision: result.undoRevision, count: result.count });
  if (result.state) setState(result.state);
  return { count: result.count, batchId: result.journalID || result.undoRevision };
}

let pendingIndexFrame = 0;
function scheduleIndexRefresh() {
  if (pendingIndexFrame) return;
  pendingIndexFrame = requestAnimationFrame(() => {
    pendingIndexFrame = 0;
    renderGallery({ animate:false, preserveViewport:true });
  });
}
let similarityOrigin = null;
function snapshotSearchRound() {
  if (!browseCatalog || batchMode) return null;
  return { view: captureView(), selectedId, bookmark: continuous.bookmark(), smartId: smart.active?.id };
}
function restoreSearchRound(saved) {
  if (!saved || batchMode) return false;
  const { view, bookmark } = saved;
  if (view.scopeId !== scopeId || view.section !== section || view.collectionId !== collectionId ||
      saved.smartId !== smart.active?.id) return false;
  closeViewer({ restore: false });
  useFilterValues(view, { keepComparison: true });
  selectedId = saved.selectedId;
  renderGallery({ animate: false });
  continuous.restoreBookmark(bookmark);
  window.jcInteractions.results(scrollingGallery);
  return true;
}
let searchOrigin = null;
// Index and OCR updates can paint before the 65 ms text debounce expires.
// Snapshot the unfiltered selection before *any* filtered paint can clear it.
function captureSearchOrigin() {
  const active = !!searchInput.value.trim() || visual.active;
  const context = JSON.stringify([scopeId, section, collectionId, smart.active?.id]);
  if (searchOrigin?.context !== context || batchMode) searchOrigin = null;
  if (active && !searchOrigin && !batchMode && browseCatalog)
    searchOrigin = {context, selectedId, bookmark:continuous.bookmark()};
  return active;
}
function resetSearchGallery() {
  leaveImportedBatch();
  const active = captureSearchOrigin();
  const restore = active ? null : searchOrigin;
  if (!active) searchOrigin = null;
  if (restore) selectedId = restore.selectedId;
  resetGallery();
  if (restore) continuous.restoreBookmark(restore.bookmark);
  window.jcInteractions.results(scrollingGallery);
}
const visual = window.createJianCangVisualTools({ bridge, glyph, getAssets: visualScopeAssets, getTagManager: () => tags,
  getAllAssets: () => browseCatalog?.assets || [], refFor: visualReference, notify: showToast,
  groupKey: photoStacks.matchKey,
  searchQuery: () => searchInput.value.trim(),
  openCombined: filter => naturalSearch.combine(filter),
  consumeQuery(value) { if (value && value === searchInput.value.trim()) assetSearch.restore(''); },
  getCollections: () => browseCatalog?.collections || [], canFile: writableAsset,
  thumbnailURL: asset => assetURL('thumbnail', asset),
  libraryLabel: asset => libraryName(state.libraries.find(entry => entry.id === asset.sourceLibraryId)),
  collectionFullPath, applyCuration, canUndoCuration, undoCuration, openAISettings: suggestionTools.settings,
  async organizationHistory(id, command) {
    if (!isWritable(state.libraries.find(entry => entry.id === id)) || trashWriteInProgress(id)) {
      throw new Error('素材库暂不可用，请稍后重试。');
    }
    const result = await bridge.mutateLocalLibrary(id, command);
    if (!result?.ok) throw new Error(result?.message || '整理记录已变化，请重试。');
    if (command.action === 'undoOrganization') {
      curationBatches.delete(id);
      if (result.state) setState(result.state);
    }
    return result;
  },
  captureRound: snapshotSearchRound,
  onChange({ refresh = false, partial = false, startSimilarity = false, endSimilarity = false, previousRound } = {}) {
    if (startSimilarity && !similarityOrigin) similarityOrigin = snapshotSearchRound();
    const origin = endSimilarity ? similarityOrigin : null;
    if (!visual.comparison) similarityOrigin = null;
    if (startSimilarity && viewer) closeViewer({ restore: false });
    selectionKey = '';
    if (restoreSearchRound(previousRound)) return;
    if (!refresh) {
      resetSearchGallery();
      // Clearing only the reference keeps any text or color edited during search.
      if (origin && !batchMode && (visual.active || searchInput.value.trim())) {
        if (visiblePositions.has(origin.selectedId)) {
          selectedId = origin.selectedId;
          renderGallery({ animate: false });
        }
        continuous.restoreBookmark(origin.bookmark);
      }
    }
    else if (partial) scheduleIndexRefresh();
    else if (visual.active || searchInput.value.trim()) renderGallery({ animate: false, preserveViewport: true });
    else renderInspector();
  },
});
const naturalSearch = window.createJianCangNaturalImageSearch({ bridge, refFor: visualReference, visual,
  trimScene: (asset, scene, matches) => videoTrim.open(asset, { startAt: scene.start, endAt: scene.end, notes: window.readJianCangVideoNotes(asset.id), scenes: matches }),
  scope() {
    const selection = currentSelectionIds();
    // A sentence in the search box is a draft, not a prerequisite for visual matching.
    const scope = browseCatalog ? browseAssets({ withoutSearch: true }) : [];
    const current = scope.filter(asset => !asset.trashed && (asset.kind === 'image' || asset.extension === 'livp'));
    const selected = current.filter(asset => selection.has(asset.id));
    const videos = scope.filter(asset => !asset.trashed && (asset.kind === 'video' || asset.extension === 'livp'));
    return { current, videos, contextKey: JSON.stringify([typeof scopeId === 'string' ? scopeId : null, section, collectionId]),
      folderName: section === 'collection' ? directories.get(collectionId)?.name : '',
      queryText: searchInput.value.trim(), ...(selected.length > 0 && { selected }) };
  },
  getAsset: naturalSearchAsset,
  getImage: asset => assetURL(asset.kind === 'video' ? 'thumbnail' : 'board-image', asset),
  openAsset(reference, dialog, seconds) {
    const asset = naturalSearchAsset(reference);
    if (!asset || !canPreview(asset) || !browseCatalog) return false;
    if (!visibleAssets.some(item => item.id === asset.id)) {
      if (!browseAssets({ withoutSearch: true }).some(item => item.id === asset.id)) return false;
      if (searchInput.value || visual.active) {
        assetSearch.restore('');
        visual.restore({}, false);
        renderGallery({ animate: false });
      }
      if (photoStacks.action(asset.id, 'stack-reveal')) renderGallery({ animate: false });
      if (!visibleAssets.some(item => item.id === asset.id)) return false;
    }
    dialog.close();
    if (batchMode) selectAsset(asset.id);
    if (asset.extension === 'livp' && Number.isFinite(seconds)) pendingLiveMatch = {id:asset.id,seconds};
    else if (asset.kind === 'video' && Number.isFinite(seconds)) window.seekJianCangVideoMatch(asset.id, seconds);
    openViewer(asset, continuous.renderedCard(asset.id));
    return true;
  },
  async openSettings() {
    await suggestionTools.settings();
    const settings = byId('asset-suggestion-settings');
    if (settings?.open) await new Promise(resolve => settings.addEventListener('close', resolve, { once: true }));
  },
});
const pdfTextIndex = window.createJianCangPdfTextIndex({
  revisionFor: assetContentRevision,
  urlFor: asset => assetURL('pdf-original', asset),
  onChange: scheduleIndexRefresh,
});
const assetSearch = window.createJianCangAssetSearch({ input: searchInput, shell: byId('search-shell'),
  onChange: resetSearchGallery, visualRecord: visual.record, recognizedText: asset => visual.record(asset)?.text, pdfMatch: asset => pdfTextIndex.match(asset) });
const smart = window.createJianCangSmartCollections({ list: byId('smart-collection-list'),
  capture: captureView, apply: applySmartCollection, describe: describeSmartCollection,
  onChange: () => { renderNavigation(); renderGallery({ animate: false }); },
  notify: showToast, bridge, getLibraries: () => state.libraries,
  recognizedText: asset => visual.record(asset)?.text,
  getCountScope: smartCollectionCountScope,
  favorite: asset => favoriteWrites.get(asset.id)?.listed ?? asset.favorite,
  makeRow(item, selected, onSelect, onMenu) {
    const { row, button } = makeNavRow(item.name, item.record ? 'cloud' : 'search', 0, selected, onSelect);
    if (item.record) button.title = `${item.name} · ${item.library.name}同步库`;
    button.querySelector('.navigation-number').remove();
    row.classList.add('collection-row');
    row.dataset.smartCollectionId = item.id;
    const more = makeButton('', 'more', 'icon-button collection-menu-button', onMenu);
    more.setAttribute('aria-label', `管理智能集合 ${item.name}`);
    row.append(more);
    row.addEventListener('contextmenu', event => { event.preventDefault(); onMenu(); });
    return row;
  },
});
const organizer = window.createJianCangLocalOrganizer({ mutate: mutateLocal, notify: showToast, visualRecord: asset => visual.record(asset),
  onBatchWrite: setCrossLibraryWrite, onImmediateWrite: renderLocalControls });
const tags = window.createJianCangTagManager({
  bridge, openAISettings: suggestionTools.settings,
  async writeTags(id, command) {
    const result = await mutateLocal(id, command);
    if (command.action !== 'planTagMerges' && result?.ok && result.state) setState(result.state);
    return result;
  },
  getLibraries: () => state.libraries.filter(entry => catalogEntries().some(loaded => loaded.libraryId === entry.id))
    .map(entry => ({ id: entry.id, name: libraryName(entry), writable: isWritable(entry) })),
  getAssets: id => catalogEntries().find(entry => entry.libraryId === id)?.library.assets || [],
  getCurrentLibraryId: () => scopeId || directories.get(collectionId)?.sourceLibraryId || collectionId?.split(':')[0] || null,
  mutate: mutateLocal, onFilter: filterByManagedTag, notify: showToast,
});
const duplicates = window.createJianCangDuplicateReview({ bridge,
  getScope: () => ({ title: byId('gallery-title').textContent, assets: visibleAssets }),
  getAsset: boardAsset, getImage: asset => assetURL('board-image', asset),
  canTrash: asset => asset.available && !asset.trashed && writableAsset(asset),
  canMerge: asset => !!asset?.available && !asset.trashed && state.libraries.some(entry =>
    entry.id === asset.sourceLibraryId && entry.kind === 'local' && entry.status !== 'unavailable'),
  compare: openImageComparison, notify: showToast,
});
const inboxTools = window.createJianCangFolderInbox({ bridge, getCollections: localCollections, notify: showToast,
  getLibraries: () => state.libraries.filter(entry => entry.status === 'available' &&
    (entry.kind === 'local' || entry.kind === 'jiancang' && isWritable(entry) && !entry.syncLogIncomplete)),
});
const browserCaptureTools = window.createJianCangBrowserCapture({ bridge, getCollections: localCollections,
  getDefaultTarget: localTarget, notify: showToast,
  getLibraries: () => state.libraries.filter(entry => entry.status === 'available' && isWritable(entry) && !entry.syncLogIncomplete),
});
bridge.onBrowserCaptureLocate?.(({ libraryId, assetId, collectionId, editTitle }) => {
  const result = locateReadingAsset(libraryId, assetId, collectionId);
  if (!result.ok) return showToast(result.message);
  if (editTitle !== true) return;
  const asset = assetById.get(collectionKey(libraryId, assetId));
  if (asset && !asset.trashed && writableAsset(asset)) organizer.renameAssets(asset.sourceLibraryId, [asset]);
  else showToast('当前素材不可改名');
});
const offlineReader = window.createJianCangOfflineWeb({ bridge, notify: showToast });
const exportTools = window.createJianCangStructuredExport({ bridge, notify: showToast });
const imageConversion = window.createJianCangImageConversion({ bridge });
const imageTools = window.createJianCangImageTools({ bridge, getImage: asset => assetURL('edit-image', asset),
  getContentRevision: assetContentRevision,
  convertLargeImage: asset => imageConversion.open([asset]),
  canReplace: asset => asset.sourceKind === 'local' && Boolean(asset.mediaRevision) && writableAsset(asset),
  getSyncLibraryId: asset => state.libraries.find(entry => entry.id === asset.sourceLibraryId && entry.kind === 'jiancang' && isWritable(entry))?.libraryId,
  notify: showToast });
const videoTrim = window.createJianCangVideoTrim({ bridge,
  getVideo: asset => directlyPreviewableVideo.has(asset.extension) ? assetURL('video', asset) : '',
  getPoster: asset => asset.thumbnailAvailable ? assetURL('thumbnail', asset) : '', notify: showToast });
const backupTools = window.createJianCangLocalBackup({ bridge, notify: showToast,
  getLibraries: () => state.libraries.filter(entry => entry.kind === 'local'),
  onRestored: async result => {
    if (result.state) setState(result.state);
    if (result.registrationId) selectScope(result.registrationId);
    if (result.message) showToast(result.message);
  } });
const cloudTools = window.createJianCangCloudOriginals({ bridge, getLibraries: cloudLibraries, notify: showToast });
const storageTools = window.createJianCangStorageManagement({ bridge, notify: showToast });
const syncConflicts = window.createJianCangSyncConflicts({ bridge, notify: showToast });
let importFocus = null;
const importReceipts = window.createImportReceipts({
  browser, bridge, button: makeIconAction,
  getLibrary: id => state.libraries.find(entry => entry.id === id),
  inScope: id => scopeId === null || scopeId === id,
  countReady: b => b.result.newIds?.some(id => {
    const asset = assetById.get(collectionKey(b.id, id));
    return asset && !asset.trashed;
  }),
  lookup:(reg,id) => pickableAsset(collectionKey(reg,id)), notify:showToast,
  thumbnail:(img,a) => loadThumbnail(img,a,false,{failed:()=>img.remove()}),
  stageBatch:rows => updateSelectionStash(rows,'add'),
  presentBatch:rows => presentReadOnly(rows.map(asset => ({asset}))),
  destinations:pickDestinations,
  collectBatch:(dest,rows) => addAssetsToCollection(dest.registrationId,dest.item,
    rows.map(a => a.sourceAssetId), {fromTray:true}),
  showBatch: showImportedBatch,
  leaveBatch: () => leaveImportedBatch(true),
  openQueue: (libraryId, showFailures) => void intake.open({ libraryId, showFailures }),
});
const intake = window.createJianCangLocalIntake({ bridge, receipts: importReceipts, getLibraries: writableLibraries, getCopyLibraries: copyDestinations, getCollections: localCollections,
  getTarget: localTarget, getDropTarget: currentLibraryTarget, getPreviewScope: importPreviewScope,
  hasImportedAsset: hasImportPreviewResult, onPreviewChange: scheduleImportPreviews,
  collectionDragType, onCreated(next, id) {
    if (librariesDialog.open) librariesDialog.close();
    state = next;
    void selectScope(id);
    showToast('已新建本地素材库。');
  }, notify: showToast });
const preferredSize = byId('thumbnail-size');
const layoutSelect = byId('layout-select');
const layoutRail = byId('layout-rail');
const layoutChoices = Array.from(layoutRail.children);
layoutRail.addEventListener('click', event => {
  const mode = event.target.closest('button[data-mode]')?.dataset.mode;
  if (mode && mode !== layoutSelect.value) applyGalleryLayout({ layout: mode });
});
layoutRail.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const i = layoutChoices.indexOf(event.target), n = layoutChoices.length;
  const next = {ArrowLeft:i-1, ArrowRight:i+1, ArrowUp:i-1, ArrowDown:i+1, Home:0, End:n-1}[event.key];
  if (i < 0 || !Number.isInteger(next)) return;
  event.preventDefault();
  event.stopPropagation();
  const choice = layoutChoices[(next+n)%n];
  choice.focus({preventScroll:true});
  choice.click();
});
const inspectorHandle = byId('inspector-resize');
const sidebarHandle = byId('sidebar-resize');
const librarySidebar = byId('library-sidebar');
const preferencesKey = window.jiancangAppearance.storageKey;
const preferences = loadPreferences();
const selectionStashKey = 'jiancang.selection-stash.v1';
const selectionStash = readSelectionStash();
const pickSheet = window.jcPickSheet;
// Gallery rows and library writes always use real IDs. A reel can contain
// several stills from the same original without duplicating catalog rows.
let stashOriginals = new Set([...selectionStash].map(pickSheet.original));
const savedWorkspaces = window.createJianCangBrowseWorkspace(localStorage);
const collectionLayouts = window.createJianCangCollectionLayouts(localStorage);
let scopeId = preferences.scopeId;
let workspaceRestorePending = true;
let workspaceSaveTimer, sessionSaveTimer;
const lastSession = window.createBrowseSession(localStorage);
let startupSession = lastSession.read();
let reverseSort = false;
const recentlyViewed = new Map(preferences.recent);
let lastViewTime = Math.max(0, ...recentlyViewed.values());

function loadPreferences() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(preferencesKey) || '{}') || {}; }
  catch { /* Workspace preferences are optional. */ }
  const recent = Array.isArray(saved.recent) ? saved.recent.filter(entry => Array.isArray(entry) &&
    typeof entry[0] === 'string' && Number.isFinite(entry[1])).slice(-200) : [];
  return {
    gap: clamp(Number(saved.gap) || 7, 2, 20),
    layout: ['rows', 'list', 'grid'].includes(saved.layout) ? saved.layout : 'masonry',
    tileSize: clamp(Number(saved.tileSize) || 162, 108, 310),
    captions: saved.captions === true,
    compact: saved.compact === true,
    filmstrip: saved.filmstrip !== false,
    railHidden: saved.railHidden === true,
    inspector: saved.inspector !== false,
    inspectorWidth: clamp(Number(saved.inspectorWidth) || 344, 228, 520),
    sidebarWidth: Number.isFinite(saved.sidebarWidth) ? clamp(saved.sidebarWidth, 152, 420) : null,
    autoAdvanceRating: saved.autoAdvanceRating === true,
    scopeId: typeof saved.scopeId === 'string' ? saved.scopeId : null,
    recent,
  };
}

function savePreferences() {
  try { localStorage.setItem(preferencesKey, JSON.stringify({ ...preferences, ...window.jiancangAppearance.snapshot() })); }
  catch { /* A read-only profile can still use the current settings. */ }
}

function collectionLayoutKey() {
  if (section !== 'collection') return null;
  const collection = directories.get(collectionId);
  // Real collection IDs are prefixed by their registered library ID. The
  // synthetic library-root rows share the default gallery appearance.
  return collection && !collection.sourceLibraryId ? collection.id : null;
}

function galleryLayout() {
  return {...collectionLayouts.read(collectionLayoutKey(), preferences),compact:preferences.compact && !searchInput.value.trim()};
}

// Search matches include an extra line of context even in immersive mode.
// Use one projection for initial render, slider input and layout resets.
function projectedLayout(layout) {
  return { ...layout, captions: layout.captions || Boolean(searchInput.value.trim()) };
}

const tilePresets = document.querySelectorAll('#thumbnail-controls [data-tile-size]');
for (const button of tilePresets) {
  button.addEventListener('click', () => applyGalleryLayout({tileSize: Number(button.dataset.tileSize)}));
}

function syncThumbnailSize(layout, key) {
  if (preferredSize.valueAsNumber !== layout.tileSize) preferredSize.value = layout.tileSize;
  for (const button of tilePresets) {
    const pressed = String(Number(button.dataset.tileSize) === layout.tileSize);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
  }
  const reset = byId('gallery-use-default');
  const hidden = !collectionLayouts.has(key);
  if (reset.hidden !== hidden) reset.hidden = hidden;
}

function syncGalleryLayout(layout = galleryLayout()) {
  const key = collectionLayoutKey();
  layoutSelect.value = layout.layout;
  if (layoutRail.dataset.mode !== layout.layout) {
    layoutRail.dataset.mode = layout.layout;
    layoutChoices.forEach((choice, i) => {
      const current = choice.dataset.mode === layout.layout;
      choice.tabIndex = current ? 0 : -1;
      choice.setAttribute('aria-checked', String(current));
      if (current) layoutRail.style.setProperty('--layout-index', i);
    });
  }
  byId('thumbnail-controls').hidden = layout.layout === 'list';
  byId('tile-gap').value = layout.gap;
  byId('gap-value').value = layout.gap;
  byId('spacing-row').hidden = layout.layout === 'list';
  byId('card-density').value=!layout.captions?'none':preferences.compact?'compact':'detail';
  byId('toggle-captions').setAttribute('aria-pressed', String(layout.captions));
  syncThumbnailSize(layout, key);
  layoutSelect.title = key ? '当前集合的显示设置' : '默认图库显示设置';
}

function applyGalleryLayout(patch, persist = true) {
  const key = collectionLayoutKey();
  if (key) collectionLayouts.update(key, patch);
  else Object.assign(preferences, patch);
  const layout = galleryLayout();
  // Input events can arrive faster than the screen refresh rate. Scrubbing
  // the thumbnail slider shouldn't rewrite menu controls like the gap output.
  if (patch.tileSize !== undefined && Object.keys(patch).length === 1) syncThumbnailSize(layout, key);
  else syncGalleryLayout(layout);
  continuous.relayout({ ...projectedLayout(layout), animate: true });
  if (persist) {
    if (key) collectionLayouts.save();
    else savePreferences();
  }
}

function readSelectionStash() {
  try {
    const saved = JSON.parse(localStorage.getItem(selectionStashKey) || '[]');
    if (Array.isArray(saved)) return new Set(saved.filter(id => typeof id === 'string' && id));
  } catch { /* A malformed local record is treated as an empty list. */ }
  return new Set();
}

function updateSelectionStash(assets, action, order) {
  const previous = [...selectionStash];
  const sorting = action === 'reorder';
  const restoring = action === 'restore';
  const replacing = action === 'replaceFrame';
  const next = new Set(sorting || restoring || replacing ? order : action === 'clear' ? [] : previous);
  if (replacing) {
    // Only one key may change, at its original index, on the same video.
    const stored = [...readSelectionStash()];
    if (next.size !== previous.length || order.length !== previous.length || stored.length !== previous.length ||
        previous.some((key,i) => stored[i] !== key)) return false;
    const changed = order.filter((key,i) => previous[i] !== key);
    if (changed.length !== 1) return false;
    const before = resolvePick(previous[order.indexOf(changed[0])]);
    const after = resolvePick(changed[0]);
    if (!before || before.kind !== 'video' || before.id !== after?.id) return false;
  } else if (sorting || restoring) {
    // Reorder may only permute the list. Undo restores an in-memory snapshot,
    // and can never remove a newer selection or touch any original file.
    if (next.size !== order.length || previous.some(id => !next.has(id)) ||
        (sorting && next.size !== previous.length)) return false;
  } else {
    for (const asset of assets) {
      if (action === 'remove') next.delete(asset.id);
      if (action === 'add' && resolvePick(asset.id)) next.add(asset.id);
    }
  }
  if (!replacing && next.size === previous.length && (!sorting || order.every((id, i) => previous[i] === id))) {
    if (action === 'add' && assets.length) pickingTray.highlight(assets[0].id);
    return false;
  }
  try { localStorage.setItem(selectionStashKey, JSON.stringify([...next])); }
  catch { showToast('暂存清单未能保存，请重试。'); return false; }
  selectionStash.clear();
  for (const id of next) selectionStash.add(id);
  stashOriginals = new Set([...selectionStash].map(pickSheet.original));
  pickingTray.changed(action, previous);
  if (!sorting) refreshNavigationCounts();
  if (section === 'stash') renderGallery({ animate: false, preserveViewport: true });
  return true;
}

function rememberView(asset) {
  if (asset.trashed) return;
  browseHandoff.remember(asset);
  const isNew = !recentlyViewed.has(asset.id);
  recentlyViewed.delete(asset.id);
  lastViewTime = Math.max(lastViewTime + 1, Date.now());
  recentlyViewed.set(asset.id, lastViewTime);
  const evicted = recentlyViewed.size > 200 ? recentlyViewed.keys().next().value : null;
  if (evicted) recentlyViewed.delete(evicted);
  preferences.recent = [...recentlyViewed];
  savePreferences();
  if (isNew) {
    const expired = assetById.get(evicted);
    const count = libraryCopies
      ? libraryCopies.project(Array.from(recentlyViewed.keys(), id => assetById.get(id))
          .filter(row => row && !row.trashed && !trashWrites.has(row.id))).length
      : (totals.get('recent') || 0) + 1 - (expired && !expired.trashed ? 1 : 0);
    totals.set('recent', count);
    const counter = byId('library-views').querySelector('[data-section="recent"] .navigation-number');
    if (counter) counter.textContent = counts.format(count);
  }
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== '') element.textContent = text;
  return element;
}

function glyph(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', icons[name] || icons.document);
  svg.append(path);
  return svg;
}

for (const element of document.querySelectorAll('[data-icon]')) element.append(glyph(element.dataset.icon));

// These tool windows are created by their modules before the workspace mounts.
for (const [className, icon] of Object.entries({
  'natural-search-dialog': 'search', 'tag-manager-dialog': 'tag', 'duplicate-review-dialog': 'copy',
  'local-backup-dialog': 'history', 'cloud-originals-dialog': 'cloudDownload', 'storage-dialog': 'tray',
  'folder-inbox-dialog': 'folder', 'structured-export-dialog': 'export', 'picking-shortlists-dialog': 'multiselect',
})) {
  document.querySelector(`dialog.${className} h2`)?.prepend(glyph(icon));
}

function makeButton(label, icon, className, listener) {
  const button = node('button', className);
  button.type = 'button';
  if (icon) button.append(glyph(icon));
  if (label) button.append(document.createTextNode(label));
  button.addEventListener('click', listener);
  return button;
}

function motion(element, frames, duration = 170) {
  if (!element || reduceMotion.matches) return;
  return element.animate(frames, { duration, easing: 'cubic-bezier(.2,.72,.3,1)' });
}

function catalogEntries() {
  return state.catalogs?.length ? state.catalogs : state.library && state.activeLibraryId
    ? [{ libraryId: state.activeLibraryId, library: state.library }] : [];
}

function isWritable(entry) {
  return entry?.status !== 'unavailable' && (entry?.kind === 'local' || entry?.syncWritable === true && entry.format === 6);
}

function writableLibraries() { return state.libraries.filter(isWritable); }

function writableAsset(asset) {
  return !!asset && (!trashWrites.has(asset.id) || asset.trashed) &&
    isWritable(state.libraries.find(entry => entry.id === asset.sourceLibraryId));
}

function eagleMetadataWritable(entry) {
  return entry?.kind === 'eagle' && entry.eagleWritable === true && entry.status === 'available';
}

function copyDestinations(assets) {
  const registrations = new Set(assets.map(asset => asset.sourceLibraryId));
  const donors = state.libraries.filter(entry => registrations.has(entry.id));
  const libraryIds = new Set(donors.map(entry => entry.libraryId));
  const roots = new Set(donors.map(entry => entry.root));
  return writableLibraries().filter(entry => !registrations.has(entry.id) &&
    !(entry.libraryId && libraryIds.has(entry.libraryId)) && !(entry.root && roots.has(entry.root)));
}

function canCopyAssets(assets) {
  return assets.length > 0 && assets.every(asset => !asset.trashed) &&
    (assets.every(asset => asset.sourceKind === 'eagle') || copyDestinations(assets).length > 0);
}

function localCollections(id) {
  const entry = catalogEntries().find(catalog => catalog.libraryId === id);
  return entry ? catalogEdits.project(id, entry.library, { collectionsOnly: true }).collections : [];
}

function compareCollectionNames(a, b) {
  return collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
}

function orderedCollectionsForLibrary(libraryId, collections) {
  const prefix = `${libraryId}:`;
  const qualify = id => id ? id.startsWith(prefix) ? id : `${prefix}${id}` : null;
  const original = new Map();
  const candidates = collections.map(item => {
    const id = qualify(item.id);
    original.set(id, item);
    return { ...item, id, parentId: qualify(item.parentId) };
  });
  return collectionOrder.ordered(candidates.sort(compareCollectionNames)).map(item => original.get(item.id));
}

function renderCollectionOrdering() {
  renderNavigation();
  refreshInspectorCollectionOrder();
}

function collectionOrigin(item) {
  if (!item || item.sourceLibraryId || typeof item.id !== 'string') return null;
  const separator = item.id.indexOf(':');
  return separator > 0 ? item.id.slice(0, separator) : null;
}

function canMoveCollection(item) {
  const origin = collectionOrigin(item);
  return Boolean(origin && directories.has(item.id) && !catalogEdits.collectionPending(origin) && !batchWorking &&
    !crossLibraryWrite && !organizer.immediatePending && canOrganizeFromMenu(origin));
}

async function moveCollectionParent({ item, target, parentId, expectedParentId, ids }) {
  const origin = collectionOrigin(item);
  if (!canMoveCollection(item) || (target && collectionOrigin(target) !== origin)) {
    showToast('这个集合暂时无法移动，请检查素材库的写入状态。');
    return false;
  }
  const prefix = `${origin}:`;
  const rawId = id => id?.startsWith(prefix) ? id.slice(prefix.length) : null;
  const source = directories.get(item.id);
  const actualParentId = rawId(source.parentId);
  if (actualParentId !== rawId(expectedParentId) || (parentId && (!rawId(parentId) || !directories.has(parentId)))) {
    showToast('集合位置已变化，请重新拖动。');
    return false;
  }
  if (actualParentId === rawId(parentId)) return false;
  const visited = new Set([item.id]);
  for (let ancestor = parentId; rawId(ancestor); ancestor = directories.get(ancestor)?.parentId) {
    if (visited.has(ancestor) || !directories.has(ancestor)) {
      showToast('不能移入这个集合。');
      return false;
    }
    visited.add(ancestor);
  }
  try {
    const result = await mutateLocal(origin, {
      action: 'editCollection', id: rawId(item.id), parentId: rawId(parentId), expectedParentId: actualParentId,
    }, { placement: ids && { item, parentId, ids } });
    if (!result?.ok) throw new Error(result?.message || '暂时无法移动集合，请重试。');
    if (result.pending > 0) {
      showToast('集合已移动，等待同步提交。');
      return true;
    }
    rememberWorkspace();
    const destination = parentId && directories.get(parentId);
    showToast(destination ? `已将「${source.name}」移入「${destination.name}」。` : `已将「${source.name}」移到顶层。`);
    return true;
  } catch (error) {
    showToast(error.message || '暂时无法移动集合，请重试。');
    return false;
  }
}

function collectionFullPath(item) {
  const parts = [];
  const visited = new Set();
  for (let current = item; current && !visited.has(current.id); current = directories.get(current.parentId)) {
    visited.add(current.id);
    parts.push(current.name);
  }
  return parts.reverse().join(' / ');
}

function currentLibraryTarget() {
  const folder = directories.get(collectionId);
  const id = folder?.sourceLibraryId || (folder && collectionId.split(':')[0]) || scopeId;
  if (!id) return null;
  return { id, collection: folder && !folder.sourceLibraryId ? collectionId.slice(id.length + 1) : null };
}

function localTarget() {
  const context = currentLibraryTarget() ?? (state.libraries.length === 1 ? { id: state.libraries[0].id, collection: null } : null);
  return context && isWritable(state.libraries.find(entry => entry.id === context.id)) ? context : null;
}

// A temporary projection of the same catalog. Do not serialize, clear or
// re-run the user's search, smart collection or visual comparison on return.
function showImportedBatch(batch) {
  assetFilters.close();
  assetSearch.close();
  importFocus = {
    id: batch.id, root: batch.root, libraryId: batch.libraryId,
    keys: batch.result.newIds.map(id => collectionKey(batch.id, id)),
    ids: currentSelectionIds(), primary: selectedId, anchor: batchAnchor, restoreFocus,
    bookmark: continuous.bookmark(), nav: captureNavigation(), section, collectionId,
  };
  storeAssetSelection(new Set(), null);
  restoreFocus = null;
  batchAnchor = null;
  section = 'all';
  collectionId = null;
  scrollingGallery.scrollTop = 0;
  renderGallery({ animate: false });
  renderNavigationHistory();
  window.jcInteractions.results(scrollingGallery);
}

function leaveImportedBatch(restore = false) {
  if (!importFocus) return false;
  const saved = importFocus;
  importFocus = null;
  importReceipts.returned();
  section = saved.section;
  collectionId = saved.collectionId;
  if (collectionId !== null && !directories.has(collectionId)) {
    section = 'all';
    collectionId = null;
  }
  storeAssetSelection(saved.ids, saved.primary);
  batchAnchor = saved.anchor;
  restoreFocus = saved.restoreFocus;
  renderNavigationHistory();
  if (restore && browseCatalog) {
    renderGallery({ animate: false });
    continuous.restoreBookmark(saved.bookmark);
    window.jcInteractions.results(scrollingGallery);
  }
  return true;
}

function importPreviewScope() {
  if (importFocus) return undefined;
  if (!browseCatalog || !plainBrowseView() || smart.active) return undefined;
  if (section === 'all') {
    return { ids: writableLibraries().map(entry => entry.id).filter(id => scopeId === null || id === scopeId) };
  }
  const target = section === 'collection' && localTarget();
  if (!target) return undefined;
  if (!target.collection) return { ids: [target.id] };
  const descendants = new Set();
  const pending = [collectionId];
  while (pending.length) {
    const id = pending.pop();
    if (descendants.has(id)) continue;
    descendants.add(id);
    for (const child of children.get(id) ?? []) pending.push(child.id);
  }
  return { ids: [target.id], collectionIds: [...descendants].map(id => id.slice(target.id.length + 1)).sort() };
}

function hasImportPreviewResult(task) {
  const id = task.resultId ?? task.assetId;
  if (!id) return false;
  const asset = assetById.get(collectionKey(task.targetId, id));
  return !!asset && !asset.trashed && (!task.collectionId ||
    membershipIncludes(asset, collectionKey(task.targetId, task.collectionId)));
}

function visibleLocalTrash() {
  if (section !== 'trash') return null;
  const scope = scopeId ?? (state.libraries.length === 1 ? state.libraries[0].id : null);
  return catalogEntries().find(entry => entry.libraryId === scope && entry.library.kind === 'local');
}

function localHistory() {
  const id = localTarget()?.id ?? (!scopeId && state.libraries.length === 1 ? state.libraries[0].id : null);
  const target = state.libraries.find(entry => entry.id === id);
  const loaded = catalogEntries().find(entry => entry.libraryId === id);
  if (!isWritable(target) || !loaded) return null;
  if (target.kind === 'jiancang') return { libraryId: id, library: { ...target.writeStatus, revision: target.writeStatus?.historyRevision } };
  return loaded;
}

function runLocalHistory(action) {
  const entry = localHistory();
  if (entry && trashWriteInProgress(entry.libraryId)) {
    showToast('正在写入回收站，请稍后重试。');
    return true;
  }
  if (action === 'undo' && entry?.library.canUndo) {
    void organizer.undo(entry.libraryId);
    return true;
  }
  if (action === 'redo' && entry?.library.canRedo) {
    void organizer.redo(entry.libraryId, entry.library);
    return true;
  }
  return false;
}

function renderLocalControls() {
  const target = localTarget();
  const loaded = target && catalogEntries().find(entry => entry.libraryId === target.id);
  const historyEntry = localHistory();
  const history = historyEntry?.library;
  const writing = organizer.immediatePending || trashWriteInProgress(historyEntry?.libraryId);
  byId('local-import-button').hidden = writableLibraries().length === 0;
  byId('new-local-collection').hidden = !loaded;
  byId('local-undo-button').hidden = byId('local-redo-button').hidden = !history;
  byId('local-undo-button').disabled = writing || !history?.canUndo;
  byId('local-redo-button').disabled = writing || !history?.canRedo;
  const trash = visibleLocalTrash();
  byId('empty-local-trash').hidden = !trash?.library.assets.some(asset => asset.trashed);
  byId('retry-local-trash').hidden = !trash?.library.pendingPurge;
  if (appMenu.matches(':popover-open')) refreshAppMenu();
}

async function mutateLocal(id, command, { placement } = {}) {
  const write = command.action === 'trash' ? startTrashWrite(id, command.ids) : null;
  const current = currentViewerAsset();
  const affected = current?.sourceLibraryId === id && viewerAssetLeavesView(current, command);
  if (affected) viewerRemoval = { id: current.id, index: previewIndices.get(current.id) };
  let edit;
  try {
    // Keyboard rating can advance within the pre-rating gallery order.
    if (!affected && !(keyboardRatingPending && preferences.autoAdvanceRating)) {
      edit = catalogEdits.prepare(id, command, state);
    }
    if (edit) {
      if (placement) edit.finishPlacement = collectionOrder.stagePlacement(placement);
      if (edit.collection && command.parentId) {
        const parentId = collectionKey(id, command.parentId);
        openedCollections.add(parentId);
        revealCollectionAncestors(parentId);
      }
      renderCatalogEdit(edit, { animate: Boolean(placement) });
    }
    const result = await bridge.mutateLocalLibrary(id, command);
    if (edit && catalogEdits.acknowledge(edit, result, state)) renderCatalogEdit(edit);
    if (edit?.message) return { ...result, ok: false, message: edit.message };
    if (write) {
      if (!result?.ok) finishTrashWrite(write);
      else {
        const acknowledged = result.state && trashCatalog(write, result.state);
        if (!(result.pending > 0) && acknowledged?.hasLiveAsset === true) {
          throw new Error('回收站状态已变化，请刷新后重试。');
        }
        write.status = result.pending > 0 ? 'queued' : 'committed';
        write.queuedRevision = acknowledged?.revision ?? trashCatalog(write).revision;
        reconcileTrashWrites();
      }
    }
    if (!result?.ok && affected && viewerRemoval?.id === current.id) viewerRemoval = null;
    return result;
  } catch (error) {
    if (edit && catalogEdits.acknowledge(edit, null, state)) renderCatalogEdit(edit);
    if (write) finishTrashWrite(write);
    if (affected && viewerRemoval?.id === current.id) viewerRemoval = null;
    throw error;
  }
}

function renderCatalogEdit({ registrationId, collection, ids }, { animate = false } = {}) {
  if (!browseCatalog || (scopeId !== null && scopeId !== registrationId)) return;
  const patch=!collection && projectMetadataEdit(registrationId,ids);
  const shape=updateProjectedAssets(patch?.catalog || buildBrowseCatalog(catalogEntries()),
    writableLibraries().map(entry=>entry.id),!collection,false,patch?.ordinals);
  if (collection || shape !== navigationShapeKey) {
    if (animate) collectionOrder.renderOrder(collectionKey(registrationId, ids.values().next().value));
    else renderCollectionOrdering();
    navigationShapeKey = shape;
  } else refreshNavigationCounts();
  renderGallery({ animate: false, preserveViewport: true });
}

function trashWriteInProgress(id) {
  return Boolean(id && [...trashWrites.values()].some(write => write.registrationId === id));
}

function renderTrashPreview() {
  if (trashPreviewScheduled) return;
  trashPreviewScheduled = true;
  queueMicrotask(() => {
    trashPreviewScheduled = false;
    if (!browseCatalog) return;
    rebuildNavigation();
    pickingTray.refresh();
    refreshNavigationCounts();
    renderGallery({ animate: false, preserveViewport: true });
    renderLocalControls();
  });
}

function startTrashWrite(registrationId, ids) {
  const entry = state.libraries.find(library => library.id === registrationId);
  const items = new Set(ids);
  const keys = [...items].map(id => collectionKey(registrationId, id));
  if (keys.some(key => trashWrites.has(key))) throw new Error('所选素材正在移到回收站。');
  const write = { registrationId, libraryIdentity: entry?.libraryId, items, keys, status: 'writing' };
  for (const key of keys) trashWrites.set(key, write);
  renderTrashPreview();
  showToast('正在移到回收站…');
  return write;
}

function finishTrashWrite(write) {
  for (const key of write.keys) if (trashWrites.get(key) === write) trashWrites.delete(key);
  renderTrashPreview();
}

function trashCatalog(write, snapshot = state) {
  const catalog = inspectorCatalog({ sourceLibraryId: write.registrationId }, snapshot);
  return {
    revision: catalogKey(catalog),
    hasLiveAsset: catalog.library?.assets.some(asset => write.items.has(asset.id) && !asset.trashed),
  };
}

function reconcileTrashWrites() {
  for (const write of new Set(trashWrites.values())) {
    const entry = state.libraries.find(library => library.id === write.registrationId);
    if (!entry || entry.libraryId !== write.libraryIdentity) { finishTrashWrite(write); continue; }
    if (write.status === 'writing') continue;
    const observed = trashCatalog(write);
    if (observed.hasLiveAsset === false) finishTrashWrite(write);
    else if (observed.hasLiveAsset && write.status === 'queued' && entry.writeStatus?.pending === 0 &&
      !entry.syncLogIncomplete && observed.revision !== write.queuedRevision) {
      finishTrashWrite(write);
      showToast('同步后的回收站状态已变化，请重试。');
    }
  }
}

function viewerAssetLeavesView(asset, command) {
  if (command.action === 'purgeTrash') return asset.trashed && (command.all || command.ids.includes(asset.sourceAssetId));
  if (!command.ids?.includes(asset.sourceAssetId)) return false;
  if (command.action === 'trash') return true;
  if (command.action !== 'edit') return false;
  if (section === 'favorites' && asset.favorite && command.favorite === false) return true;
  if (!command.removeCollectionIds?.includes(collectionId?.slice(asset.sourceLibraryId.length + 1)) ||
    !removableCollection([asset])) return false;
  return !membershipIncludes({ collectionIds: asset.collectionIds.filter(folder => folder !== collectionId) }, collectionId);
}

function catalogKey(entry) { return entry.revision ?? entry.library; }
function collectionKey(libraryId, id) { return `${libraryId}:${id}`; }
function groupKey(id) { return `library:${id}`; }

function projectedCatalog(entry) {
  const { libraryId, library } = entry;
  const key = catalogKey(entry);
  const editRevision = catalogEdits.revision(libraryId);
  const previous = catalogProjection.get(libraryId);
  if (previous?.key === key && previous.editRevision === editRevision) return previous;
  const { assets, collections } = catalogEdits.project(libraryId, library);
  // Reuse the existing global ID map instead of building another large
  // per-library Map. A stale scope or duplicate ID disables this shortcut.
  const positions = {
    get(id) {
      return assetById.size === browseCatalog?.assets.length
        ? assetById.get(collectionKey(libraryId,id))?.projectionIndex : undefined;
    }
  };
  const projected = {
    positions, key,
    editRevision,
    libraryId,
    name: library.directoryName,
    assets: assets.map((asset, projectionIndex) => ({
      ...asset, projectionIndex, id: collectionKey(libraryId, asset.id), sourceAssetId: asset.id,
      sourceLibraryId: libraryId, sourceName: library.directoryName, sourceKind: library.kind,
      sourceRevision: entry.revision,
      collectionIds: asset.collectionIds.map(id => collectionKey(libraryId, id)),
    })),
    collections: collections.map(collection => ({
      ...collection, id: collectionKey(libraryId, collection.id),
      parentId: collection.parentId ? collectionKey(libraryId, collection.parentId) : null,
    })),
  };
  catalogEdits.rememberPositions(library.assets, positions);
  catalogProjection.set(libraryId, projected);
  return projected;
}

function boardAsset(reference) {
  const { id, assetId, registrationId, sourceAssetId, sourceLibraryId } = reference || {};
  const owner = registrationId || sourceLibraryId;
  const source = sourceAssetId || assetId || id;
  if (!source || !owner) return null;
  const existing = assetById.get(collectionKey(owner, source));
  if (existing) return existing.trashed ? null : existing;
  const entry = catalogEntries().find(row => row.libraryId === owner);
  const match = entry && projectedCatalog(entry).assets.find(item => item.sourceAssetId === source);
  return match && !match.trashed ? match : null;
}

function assetContentRevision(asset) {
  return JSON.stringify([asset.mediaRevision || asset.sourceAssetId, asset.byteCount, asset.width, asset.height]);
}

function assetPreviewRevision(asset) {
  return JSON.stringify([assetContentRevision(asset), asset.kind, asset.extension, !!asset.available, !!asset.thumbnailAvailable]);
}

function previewKey(asset) { return JSON.stringify([asset.id, assetPreviewRevision(asset), retryKeys.get(asset.id)]); }

function visualReference(asset) {
  return { registrationId: asset.sourceLibraryId, assetId: asset.sourceAssetId,
    revision: assetContentRevision(asset) };
}

function naturalSearchAsset(reference) {
  const asset = assetById.get(collectionKey(reference.registrationId, reference.assetId));
  return asset && !asset.trashed && assetContentRevision(asset) === reference.revision ? asset : null;
}

function captureView() {
  if (!browseCatalog) return null;
  return { scopeId, section, collectionId, query: searchInput.value,
    searchField: assetSearch.field,
    kind: assetFilters.kind, sort: sortSelect.value, reverseSort,
    advanced: assetFilters.snapshot(), visual: visual.snapshot() };
}

function describeSmartCollection(saved) {
  const knownName = id => {
    const library = state.libraries.find(entry => entry.id === id);
    return library ? libraryName(library) : '暂不可用的素材库';
  };
  const location = saved.scopeId ? knownName(saved.scopeId) : '所有素材库';
  let view = sections.find(item => item.id === saved.section)?.title;
  if (saved.section === 'collection' && saved.collectionId) {
    const [owner] = saved.collectionId.split(':');
    const id = saved.collectionId.slice(owner.length + 1);
    if (owner === 'library') view = knownName(id);
    else {
      const catalog = catalogEntries().find(entry => entry.libraryId === owner);
      const folder = catalog?.library.collections.find(item => item.id === id);
      view = folder ? `集合 · ${saved.scopeId ? '' : `${knownName(owner)} / `}${folder.name}` : '暂不可用的集合';
    }
  }
  const fields = [['范围', view ? `${location} / ${view}` : location]];
  if (saved.query) fields.push(['关键词', `${assetSearch.fieldLabel(saved.searchField)} · ${saved.query}`]);
  fields.push(...assetFilters.describe(saved));
  fields.push(...visual.describe(saved.visual));
  const sort = saved.sort === 'recent' ? (saved.section === 'recent' ? '最近查看' : '最近添加') :
    Array.from(sortSelect.options).find(option => option.value === saved.sort)?.label;
  if (sort) fields.push(['排序', saved.reverseSort ? `${sort}（反向）` : sort]);
  return fields;
}

function useFilterValues(value, { keepComparison = false } = {}) {
  assetSearch.restore(value.query, value.searchField);
  assetFilters.kind = value.kind;
  sortSelect.value = value.sort;
  reverseSort = value.reverseSort === true;
  assetFilters.restore(value.advanced, { notify: false });
  if (!keepComparison) visual.restore(value.visual, false);
}

function captureNavigation() {
  if (importFocus) return importFocus.nav;
  const view = captureView();
  if (!view) return null;
  return { view, smartId: smart.active?.id ?? null, beforeSmart, selectedId,
    expanded: [...openedCollections].slice(-256), bookmark: continuous.bookmark() };
}

function pushNavigation(stack, snapshot) {
  if (!snapshot) return;
  if (stack.length >= navigationHistoryLimit) stack.shift();
  stack.push(snapshot);
}

function recordNavigation({ siteDestination } = {}) {
  const snapshot = captureNavigation();
  if (!snapshot) return;
  pushNavigation(navigationHistory.back, siteDestination ? { ...snapshot, siteDestination } : snapshot);
  navigationHistory.forward.length = 0;
  renderNavigationHistory();
}

function availableNavigationIndex(direction) {
  const loaded = new Map(catalogEntries().map(entry => [entry.libraryId, entry]));
  return navigationHistory[direction].findLastIndex(({ view }) => canRestoreNavigation(view, loaded));
}

function canRestoreNavigation(view, loaded = new Map(catalogEntries().map(entry => [entry.libraryId, entry]))) {
    if (!loaded.size || (view.scopeId !== null && !loaded.has(view.scopeId))) return false;
    if (view.section === 'copies') return view.scopeId === null && state.libraries.length > 1;
    if (view.section !== 'collection') return true;
    if (!view.collectionId) return false;
    if (view.collectionId.startsWith('library:')) {
      return view.scopeId === null && loaded.size > 1 && loaded.has(view.collectionId.slice('library:'.length));
    }
    const owner = view.collectionId.split(':', 1)[0];
    const entry = loaded.get(owner);
    return !!entry && (view.scopeId === null || view.scopeId === owner) &&
      projectedCatalog(entry).collections.some(item => item.id === view.collectionId);
}

function renderNavigationHistory() {
  for (const direction of ['back', 'forward']) byId(`browse-${direction}`).disabled =
    !(importFocus && direction === 'back') && availableNavigationIndex(direction) < 0;
}

function goFromNavigationHistory(direction) {
  if (direction === 'back' && leaveImportedBatch(true)) return;
  const index = availableNavigationIndex(direction);
  if (index < 0) return;
  const [next] = navigationHistory[direction].splice(index);
  const opposite = direction === 'back' ? 'forward' : 'back';
  pushNavigation(navigationHistory[opposite], captureNavigation());
  restoreNavigation(next, direction, opposite);
}

function restoreNavigation(next, direction = 'back', opposite = 'forward') {
  leaveImportedBatch();
  rememberWorkspace();
  assetFilters.close();
  assetSearch.close();
  const scopeChanged = scopeId !== next.view.scopeId;
  const focusWasInViewer = viewerElement.contains(document.activeElement);
  const button = byId(`browse-${direction}`);
  const focusWasOnButton = document.activeElement === button;
  resetScopeNavigation();
  workspaceRestorePending = false;
  scopeId = preferences.scopeId = next.view.scopeId;
  savePreferences();
  section = next.view.section;
  collectionId = next.view.collectionId;
  selectedId = next.selectedId;
  restoreFocus = null;
  for (const id of next.expanded) openedCollections.add(id);
  beforeSmart = smart.restoreActive(next.smartId) ? next.beforeSmart : null;
  useFilterValues(next.view);
  if (!scopeChanged && browseCatalog) {
    if (collectionId && !directories.has(collectionId)) {
      section = 'all';
      collectionId = null;
    }
    revealCollectionAncestors(collectionId);
    renderNavigationHistory();
    renderNavigation();
    renderGallery({ animate: false });
    continuous.restoreBookmark(next.bookmark);
    renderLocalControls();
    void intake.updateQueue();
  } else {
    setState({ ...state, message: null }, { scopeChanged, navigationBookmark: next.bookmark });
  }
  rememberWorkspace();
  if (focusWasInViewer || (focusWasOnButton && button.disabled)) {
    const fallback = byId(`browse-${opposite}`);
    (fallback.disabled ? byId('gallery-title') : fallback).focus({ preventScroll: true });
  }
}

function applySmartCollection(item) {
  leaveImportedBatch();
  const saved = item.criteria;
  const entries = catalogEntries();
  if (saved.section === 'copies' && state.libraries.length < 2) {
    showToast('请先添加至少两个素材库。');
    return false;
  }
  if (saved.scopeId && !entries.some(entry => entry.libraryId === saved.scopeId)) {
    showToast('这个智能集合的素材库暂不可用。');
    return false;
  }
  if (saved.section === 'collection' && !buildBrowseCatalog(entries, saved.scopeId).collections.some(folder => folder.id === saved.collectionId)) {
    showToast('这个智能集合引用的集合暂不可用。');
    return false;
  }
  if (smart.active?.id !== item.id) recordNavigation();
  if (!smart.active) {
    rememberWorkspace();
    beforeSmart = captureView();
  }
  workspaceRestorePending = false;
  const scopeChanged = scopeId !== saved.scopeId;
  resetScopeNavigation({ clearExpanded: scopeChanged });
  scopeId = preferences.scopeId = saved.scopeId;
  savePreferences();
  section = saved.section;
  collectionId = saved.collectionId;
  useFilterValues(saved);
  setState({ ...state, message: null }, { scopeChanged });
  revealCollectionAncestors(collectionId);
  return true;
}

function leaveSmartCollection() {
  if (beforeSmart) useFilterValues(beforeSmart);
  beforeSmart = null;
  smart.clear();
}

async function filterByManagedTag(id, tag) {
  recordNavigation();
  await selectScope(id, { record: false });
  selectView('all', null, { record: false });
  assetSearch.restore('');
  assetFilters.kind = 'all';
  visual.restore({}, false);
  assetFilters.restore({ tags: [tag] }, { notify: false });
  resetGallery();
}

function canReturnFromSite(hostname) {
  const origin = navigationHistory.back.at(-1);
  return Boolean(hostname && origin?.siteDestination === hostname &&
    assetSearch.field === 'site' && searchInput.value.trim() === hostname &&
    section === 'all' && !importFocus && canRestoreNavigation(origin.view));
}

function findSourceSite(asset) {
  const hostname = validInspectorURL(asset.sourceURL) && window.jiancangSourceSite(asset.sourceURL);
  if (!hostname) return;
  if (canReturnFromSite(hostname)) return;
  recordNavigation({ siteDestination: hostname });
  // Apply all criteria before the gallery renders. Keep the inspected item
  // selected so that its source action can bring us back in one click.
  leaveImportedBatch();
  leaveSmartCollection();
  assetSearch.restore(hostname, 'site');
  assetFilters.kind = 'all';
  assetFilters.restore({}, { notify: false });
  visual.restore({}, false);
  selectView('all', null, { record: false, selection: asset.id });
  continuous.focus(asset.id, { focus: false });
}

function buildBrowseCatalog(entries, scope = scopeId) {
  const scoped = scope === null ? entries : entries.filter(entry => entry.libraryId === scope);
  const projected = scoped.map(projectedCatalog);
  const needsGroups = scope === null && projected.length > 1;
  const collections = projected.flatMap(part => {
    if (!needsGroups) return part.collections;
    const groupId = groupKey(part.libraryId);
    return [{ id: groupId, name: part.name, parentId: null, sourceLibraryId: part.libraryId },
      ...part.collections.map(item => item.parentId ? item : { ...item, parentId: groupId })];
  });
  const offsets = new Map();
  let length = 0;
  for (const part of projected) {
    offsets.set(part.libraryId, length);
    length += part.assets.length;
  }
  return {
    offsets,
    assets: projected.length === 1 ? projected[0].assets : projected.flatMap(part => part.assets),
    collections,
    partial: scoped.some(({ library }) => library.partial === true),
  };
}

function assetURL(host, asset, { playback = false } = {}) {
  const namespace = ['video', 'board-image', 'palette-image', 'edit-image', 'pdf-original', 'text-preview'].includes(host) ? `app/${host}` : host;
  const location = `jiancang://${namespace}/${asset.sourceLibraryId}/${asset.sourceAssetId}`;
  const preview = ['thumbnail', 'original', 'live-motion', 'palette-image', 'pdf-original', 'text-preview'].includes(host);
  if (!playback && !preview && !asset.sourceRevision) return location;
  const query = new URLSearchParams(playback ? { media: assetContentRevision(asset) }
    : preview ? { preview: assetPreviewRevision(asset) } : { revision: asset.sourceRevision });
  const retry = retryKeys.get(asset.id);
  if (retry) query.set('retry', retry);
  return `${location}?${query}`;
}

function canEditImage(asset) {
  return !!asset?.available && !asset.trashed && asset.kind === 'image' &&
    ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'avif'].includes(asset.extension) && asset.byteCount > 0 && asset.byteCount <= 96 * 1024 ** 2;
}

function canTrimVideo(asset) {
  return !!asset?.available && !asset.trashed && asset.kind === 'video' && asset.byteCount > 0;
}

function openVideoTrim(asset) {
  if (!canTrimVideo(asset)) return;
  const media = viewer?.assetId === asset.id ? viewerMedia.querySelector('video') : undefined;
  media?.pause();
  void videoTrim.open(asset, { startAt: media?.currentTime, notes: window.readJianCangVideoNotes(asset.id) });
}

function showToast(text) {
  if (!text) return;
  const toast = byId('toast');
  const start = toast.hidden || toast.textContent !== text;
  toast.textContent = text;
  toast.hidden = false;
  if (start || toast.dataset.closing) window.jcInteractions.toast(toast);
  delete toast.dataset.closing;
  clearTimeout(toastTimer);
  const timer = toastTimer = setTimeout(() => {
    toast.dataset.closing='true';
    const finish=()=>{ if(toastTimer===timer) {toast.hidden=true;delete toast.dataset.closing;} };
    const exit=window.jcInteractions.toast(toast,true);
    if(exit)exit.finished.then(finish,finish);else finish();
  }, 4800);
}

function setBusy(active) {
  busy = active;
  for (const id of ['connect-button', 'refresh-button', 'add-sync-library', 'add-eagle-library', 'open-local-library']) {
    byId(id).disabled = active;
  }
  for (const button of document.querySelectorAll('[data-library-action="relocate"], [data-library-action="remove"]')) button.disabled = active;
  if (appMenu.matches(':popover-open')) refreshAppMenu();
  renderStatus();
}

function renderStatus() {
  const library = browseCatalog;
  const message = busy ? '正在读取素材库…' : state.message;
  const connection = byId('connection-message');
  connection.hidden = !message || !!library;
  connection.textContent = message || '';
  const managementMessage = byId('library-management-message');
  managementMessage.hidden = !message;
  managementMessage.textContent = message || '';
  const reading = state.libraryOpening === 'reading';
  const timedOut = !busy && state.libraryOpening === 'timed-out';
  for (const actions of document.querySelectorAll('.library-open-actions')) {
    actions.hidden = !reading && !timedOut;
    actions.querySelector('[data-library-open-action="cancel"]').hidden = !reading;
    actions.querySelector('[data-library-open-action="reveal"]').hidden = !timedOut;
  }
  if (!library) return;
  const shown = scopeId === null ? state.libraries : state.libraries.filter(entry => entry.id === scopeId);
  const loaded = catalogEntries().filter(entry => scopeId === null || entry.libraryId === scopeId);
  const warnings = readingDiagnostics.update(shown, loaded);
  const warningsButton = byId('warnings-button');
  warningsButton.hidden = warnings === 0;
  warningsButton.textContent = `${counts.format(warnings)} 项读取问题`;
  const active = scopeId && shown[0];
  const syncButton = byId('sync-status-button');
  syncButton.hidden = active?.kind !== 'jiancang';
  if (active?.kind === 'jiancang') {
    const pending = active.writeStatus?.pending || 0;
    const conflicts = loaded[0]?.library.syncConflicts || 0;
    syncButton.textContent = pending ? `${counts.format(pending)} 条待提交` : conflicts ? `${counts.format(conflicts)} 条同步冲突` : '同步状态';
  }
  const scopeName = scopeId === null ? `已读取 ${loaded.length} / ${shown.length} 个库` : libraryName(shown[0]);
  const pendingText = warnings ? '部分项目待处理' : '';
  byId('status-text').textContent = message || [scopeName, pendingText].filter(Boolean).join(' · ');
  document.querySelector('.status-bar').classList.toggle('has-warnings', !!library.partial || warnings > 0);
}

function rebuildNavigation() {
  directories.clear();
  children.clear();
  totals.clear();
  assetById.clear();
  const library = browseCatalog;
  if (!library) return;
  for (const item of library.collections) directories.set(item.id, item);
  for (const item of library.collections) {
    const parent = item.id !== item.parentId && directories.has(item.parentId) ? item.parentId : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(item);
  }
  for (const siblings of children.values()) siblings.sort(compareCollectionNames);
  for (const view of sections) totals.set(view.id, 0);
  const sourceTotals = new Map();
  const firstCopy = libraryCopies?.counter();
  function countAsset(asset, section) {
    if (!firstCopy || firstCopy(asset, section)) totals.set(section, totals.get(section) + 1);
  }
  for (const asset of library.assets) {
    assetById.set(asset.id, asset);
    if (asset.trashed) {
      totals.set('trash', totals.get('trash') + 1);
      continue;
    }
    if (trashWrites.has(asset.id)) continue;
    countAsset(asset, 'all');
    if (libraryCopies?.shared(asset, trashWrites)) countAsset(asset, 'copies');
    sourceTotals.set(asset.sourceLibraryId, (sourceTotals.get(asset.sourceLibraryId) || 0) + 1);
    if (asset.favorite) countAsset(asset, 'favorites');
    if (asset.tags.length === 0) countAsset(asset, 'untagged');
    if (recentlyViewed.has(asset.id)) countAsset(asset, 'recent');
    const membership = new Set();
    for (const id of asset.collectionIds) {
      for (let current = id; directories.has(current) && !membership.has(current); current = directories.get(current).parentId) {
        membership.add(current);
      }
    }
    if (membership.size === 0) countAsset(asset, 'unfiled');
    for (const id of membership) {
      const key = `folder:${id}`;
      totals.set(key, (totals.get(key) || 0) + 1);
    }
  }
  for (const item of library.collections) {
    if (item.sourceLibraryId) totals.set(`folder:${item.id}`, sourceTotals.get(item.sourceLibraryId) || 0);
  }
}

function plainBrowseView() {
  return !searchInput.value.trim() && assetFilters.activeCount === 0 && !visual.active;
}

function rememberWorkspace() {
  if (importFocus) return;
  clearTimeout(workspaceSaveTimer);
  if (!browseCatalog || workspaceRestorePending || smart.active || workspace.hidden) return;
  const old = savedWorkspaces.read(scopeId);
  const sameLocation = old?.section === section && old.collectionId === collectionId;
  const bookmark = !viewer && plainBrowseView() ? continuous.bookmark() : sameLocation ? old.bookmark : null;
  savedWorkspaces.remember(scopeId, { section, collectionId, expanded: [...openedCollections], bookmark });
}

function saveLastSession() {
  if (importFocus) return;
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = null;
  if (!desktopWorkspace || !browseCatalog || workspaceRestorePending || workspace.hidden || visual.comparison) return;
  const current = captureNavigation();
  if (!current) return;
  current.selectedId = batchMode ? null : viewer?.assetId || selectedId;
  if (viewer && viewer.assetId !== viewer.entryId) {
    current.bookmark = { id: viewer.assetId, top: viewer.scrollTop, offset: 0 };
  }
  lastSession.save(desktopWorkspace.snapshot(current));
}
function scheduleSessionSave() {
  if (!sessionSaveTimer) sessionSaveTimer = setTimeout(saveLastSession, 180);
}

function restoreWorkspace(entries, registered) {
  if (!workspaceRestorePending) return null;
  const session = startupSession;
  const savedTab = session?.current.snapshot;
  if (savedTab && savedTab.view.scopeId === scopeId) {
    const {view, bookmark} = savedTab;
    const owner = view.collectionId?.startsWith('library:') ? view.collectionId.slice(8) : view.collectionId?.split(':', 1)[0];
    const required = owner || scopeId || bookmark?.id?.split(':', 1)[0];
    if (required && registered.has(required) && !entries.some(entry => entry.libraryId === required)
        && state.libraries.find(entry => entry.id === required)?.status !== 'unavailable') return null;
    startupSession = null;
    if (view.section !== 'collection' || directories.has(view.collectionId)) {
      workspaceRestorePending = false;
      section = view.section;
      collectionId = view.collectionId;
      for (const id of savedTab.expanded) openedCollections.add(id);
      revealCollectionAncestors(collectionId);
      beforeSmart = smart.restoreActive(savedTab.smartId) ? savedTab.beforeSmart : null;
      useFilterValues(view);
      selectedId = savedTab.selectedId;
      photoStacks.restoreExpanded(session.groups);
      desktopWorkspace.resume(session, registered);
      return bookmark;
    }
  }
  startupSession = null;
  const saved = savedWorkspaces.read(scopeId);
  if (!saved) { workspaceRestorePending = false; return null; }
  const owner = saved.collectionId?.startsWith('library:') ? saved.collectionId.slice('library:'.length) :
    saved.collectionId?.split(':', 1)[0];
  const required = owner ?? scopeId;
  if (required && registered.has(required) && !entries.some(entry => entry.libraryId === required)) return null;
  workspaceRestorePending = false;
  for (const id of saved.expanded) openedCollections.add(id);
  if (saved.section === 'collection' && !directories.has(saved.collectionId)) return null;
  section = saved.section;
  collectionId = saved.collectionId;
  revealCollectionAncestors(collectionId);
  return plainBrowseView() ? saved.bookmark : null;
}

function revealCollectionAncestors(id) {
  const visited = new Set([id]);
  for (let parent = directories.get(id)?.parentId; parent && !visited.has(parent); parent = directories.get(parent)?.parentId) {
    visited.add(parent);
    openedCollections.add(parent);
  }
}

// Apply an optimistic edit to just its source rows. A new library revision,
// collection edit or skipped projection always goes through the full reader.
function projectMetadataEdit(registrationId, ids) {
  const part = catalogProjection.get(registrationId);
  const entry = catalogEntries().find(row=>row.libraryId===registrationId);
  const editRevision = catalogEdits.revision(registrationId);
  if (!entry || !part || part.key!==catalogKey(entry) || part.editRevision+1!==editRevision ||
      !ids.size || ids.size>512 || part.assets.length!==entry.library.assets.length) return null;
  const first = browseCatalog.offsets.get(registrationId);
  if (first == null) return null;
  const sourceRows = [], local = [];
  for (const id of ids) {
    const i = part.positions.get(id);
    if (i == null || entry.library.assets[i]?.id !== id || part.assets[i].sourceAssetId !== id ||
        browseCatalog.assets[first+i] !== part.assets[i]) return null;
    sourceRows.push(entry.library.assets[i]);
    local.push(i);
  }
  const delta=catalogEdits.project(registrationId,{...entry.library,assets:sourceRows});
  const assets=browseCatalog.assets.slice();
  const projected=part.assets===browseCatalog.assets ? assets : part.assets.slice();
  for (const [offset,i] of local.entries()) {
    const row=delta.assets[offset], old=part.assets[i];
    projected[i]=assets[first+i]={...row,projectionIndex:i,id:old.id,sourceLibraryId:registrationId,sourceAssetId:row.id,
      sourceName:old.sourceName,sourceKind:old.sourceKind,sourceRevision:old.sourceRevision,
      collectionIds:row.collectionIds.map(id=>collectionKey(registrationId,id))};
  }
  catalogProjection.set(registrationId,{...part,assets:projected,editRevision});
  return {catalog:{...browseCatalog,assets},ordinals:local.map(i=>first+i)};
}

// Keep the navigation graph, facets and decoded media intact for metadata
// revisions. Never use this shortcut for tombstones or moved memberships.
function metadataDelta(previous, next, ordinals) {
  if (!previous || previous.length!==next.length) return null;
  const changed=[];
  let favorite=0, untagged=0, tags=false;
  const same=(a,b)=>a===b || a.length===b.length && a.every((item,i)=>item===b[i]);
  // Only the local projection code supplies ordinals. Reloads and all
  // externally supplied snapshots still validate every ID and media revision.
  const count = ordinals ? ordinals.length : next.length;
  for(let j=0;j<count;j++){
    const i = ordinals ? ordinals[j] : j;
    const a=previous[i], b=next[i];
    if (a===b) continue;
    if (a.id!==b.id || a.kind!==b.kind || a.trashed!==b.trashed ||
        a.mediaRevision!==b.mediaRevision || a.available!==b.available || a.thumbnailAvailable!==b.thumbnailAvailable ||
        a.width!==b.width || a.height!==b.height || a.byteCount!==b.byteCount || a.extension!==b.extension ||
        !same(a.collectionIds,b.collectionIds)) return null;
    const tagsChanged=!same(a.tags,b.tags);
    tags ||= tagsChanged;
    if (!b.trashed) {
      favorite+=Number(!!b.favorite)-Number(!!a.favorite);
      untagged+=Number(!b.tags.length)-Number(!a.tags.length);
    }
    if (tagsChanged || a.name!==b.name || a.note!==b.note || a.sourceName!==b.sourceName || a.sourceURL!==b.sourceURL) changed.push(i);
  }
  return {changed,favorite,untagged,tags};
}

// Session-only history for the inspector. Offline hints must never enter
// search, selection, counts, previews or any command that writes to a library.
const locationHistory = new Map();
function updateLibraryCopies(catalog) {
  libraryCopies = scopeId === null && catalog?.offsets.size > 1
    ? window.JianCangLibraryCopies.create(catalog.assets, state.libraries, archivePlan) : null;
}

function receiveArchivePlan(plan) {
  const { source, target, sourceId, targetId } = plan || {};
  archivePlan = { source, target, sourceId, targetId };
  if (libraryCopies) {
    updateLibraryCopies(browseCatalog);
    renderGallery({ animate: false, preserveViewport: true });
  }
}
function updateProjectedAssets(next,writable,allowDelta,refreshVisual,ordinals) {
  const shape=JSON.stringify([writable,next.collections]);
  const previous=browseCatalog;
  const hadCopies = !!libraryCopies;
  updateLibraryCopies(next);
  const diff=allowDelta && !hadCopies && !libraryCopies && !trashWrites.size && shape===navigationShapeKey && metadataDelta(previous?.assets,next.assets,ordinals);
  browseCatalog=next;
  assetSearch.setAssets(next.assets,diff?.changed,diff && {base:previous.assets,ordinals});
  assetFilters.updateAssets(next.assets,{sameChoices:diff && !diff.tags});
  if (diff) {
    const count = ordinals ? ordinals.length : next.assets.length;
    for(let j=0;j<count;j++){
      const i = ordinals ? ordinals[j] : j;
      if(previous.assets[i]!==next.assets[i])assetById.set(next.assets[i].id,next.assets[i]);
    }
    totals.set('favorites',totals.get('favorites')+diff.favorite);
    totals.set('untagged',totals.get('untagged')+diff.untagged);
  } else {
    if(refreshVisual)void visual.refresh(next.assets,{reuse:allowDelta});
    rebuildNavigation();
  }
  return shape;
}

function setState(next, { scopeChanged = false, navigationBookmark = null } = {}) {
  if (importFocus) {
    const entry = next.libraries.find(e => e.id === importFocus.id);
    if (scopeChanged || !entry || entry.root !== importFocus.root || entry.libraryId !== importFocus.libraryId) {
      if (!scopeChanged) navigationBookmark ??= importFocus.bookmark;
      catalogProjection.delete(importFocus.id);
      leaveImportedBatch();
    }
  }
  for (const [owner, record] of locationHistory) {
    const origin = next.libraries.find(entry => entry.id === owner);
    if (!origin || origin.root !== record.root || origin.libraryId !== record.libraryId ||
        origin.status !== 'unavailable') locationHistory.delete(owner);
  }
  if (scopeId === null && libraryCopies) {
    for (const old of state.libraries) {
      const offline = next.libraries.find(entry => entry.id === old.id);
      if (!offline || old.status === 'unavailable' || offline.status !== 'unavailable' ||
          old.root !== offline.root || old.libraryId !== offline.libraryId) continue;
      const checked = Date.now();
      const byHash = new Map();
      locationHistory.set(old.id, {root:old.root, libraryId:old.libraryId, byHash});
      for (const row of browseCatalog?.assets || []) {
        if (row.sourceLibraryId !== old.id || !libraryCopies.shared(row)) continue;
        const hash = window.JianCangLibraryCopies.contentHash(row);
        if (!hash) continue;
        if (!byHash.has(hash)) byHash.set(hash, []);
        byHash.get(hash).push({ id:row.id, owner:old.id, root:old.root, name:row.name,
          label:old.name || row.sourceName, status:'离线', hash, size:row.byteCount, checked });
      }
    }
  }
  const libraryModeChanged = (state.libraries.length > 1) !== (next.libraries.length > 1);
  state = next;
  void window.tagMemory?.load(next.libraries);
  void syncedCovers.refresh();
  browseHandoff.retryPending();
  catalogEdits.reconcile(next);
  const pendingTrash=trashWrites.size;
  reconcileTrashWrites();
  reconcileInspectorWrites();
  browserCaptureTools.refreshEmptyTargets();
  const registered = new Set(next.libraries.map(entry => entry.id));
  if (scopeId !== null && !registered.has(scopeId)) {
    scopeId = preferences.scopeId = null;
    savePreferences();
    scopeChanged = true;
    resetScopeNavigation();
    workspaceRestorePending = true;
  }
  const connected = registered.size > 0;
  for (const id of catalogProjection.keys()) if (!registered.has(id)) catalogProjection.delete(id);
  workspace.hidden = !connected;
  startupPage.hidden = true;
  byId('connection-page').hidden = connected;
  for (const id of ['search-shell', 'refresh-button', 'toggle-inspector', 'project-boards-button', 'picking-shortlists-button', 'curation-button']) byId(id).hidden = !connected;
  if (!connected) {
    desktopWorkspace?.reset();
    assetSearch.close();
    pdfTextIndex.update([], null);
  }
  byId('recover-libraries-button').hidden = !connected;
  byId('cloud-originals-button').hidden = cloudLibraries().length === 0;
  renderLibraries();
  const entries = catalogEntries();
  const writable = writableLibraries().map(entry => entry.id);
  // A disconnected share can leave a cached catalog with the same revision.
  const locations = scopeId === null && next.libraries.length > 1
    ? next.libraries.map(entry => [entry.id, entry.libraryId, entry.root, entry.status]) : null;
  const key = JSON.stringify([scopeId, writable, locations, entries.filter(entry => scopeId === null || entry.libraryId === scopeId)
    .map(entry => [entry.libraryId, entry.revision ?? entry.library.assets.length, catalogEdits.revision(entry.libraryId)])]);
  if (connected) {
    if (key !== lastCatalogKey || scopeChanged || navigationBookmark) {
      const shape=updateProjectedAssets(buildBrowseCatalog(entries),writable,
        !scopeChanged && !pendingTrash && !!lastCatalogKey,true);
      const previousCollection = collectionId;
      const bookmark = restoreWorkspace(entries, registered);
      if (section === 'copies' && (scopeId !== null || registered.size < 2)) {
        if (smart.active) leaveSmartCollection();
        section = 'all';
      }
      if (collectionId !== null && !directories.has(collectionId)) {
        collectionId = null;
        section = 'all';
      }
      if (navigationBookmark) revealCollectionAncestors(collectionId);
      const restore = navigationBookmark ?? bookmark;
      const sameView = !!lastCatalogKey && !scopeChanged && !restore && collectionId === previousCollection;
      if (sameView && !libraryModeChanged && shape === navigationShapeKey) refreshNavigationCounts();
      else renderNavigation();
      navigationShapeKey = shape;
      // Measure the first grid with both panels and the restored tab strip in place.
      // Otherwise a wider temporary grid clamps deep bookmarks before the inspector opens.
      if (restore) updateInspectorVisibility();
      renderGallery({ animate: sameView, preserveViewport: sameView });
      continuous.restoreBookmark(restore);
      if (scopeChanged) motion(scrollingGallery, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1 }]);
    } else renderGalleryGrid({ importsOnly: true, preserveViewport: true });
  } else {
    browseOrder = null;
    browseCatalog = null;
    libraryCopies = null;
    visibleCopyIds.clear();
    assetSearch.setAssets(null);
    workspaceRestorePending = true;
    navigationHistory.back.length = navigationHistory.forward.length = 0;
    closeViewer({ restore: false });
    endBatchSelection();
    void visual.refresh([]);
    visibleImports = intake.previewItems();
  }
  lastCatalogKey = connected ? key : null;
  importReceipts.display();
  pickingTray.refresh();
  renderNavigationHistory();
  renderLocalControls();
  void intake.updateQueue();
  backgroundTasks.updateLibraries();
  tags.refresh();
  if (byId('sync-write-dialog').open) renderSyncPanel();
  void suggestionTools.refreshAccess();
  void smart.refresh();
  collectionFinder.refresh();
  renderStatus();
  reconcileFavoriteWrites();
}

function setCrossLibraryWrite(active) {
  crossLibraryWrite = active;
  flushDeferredLibraryState();
}

function flushDeferredLibraryState() {
  if (crossLibraryWrite || keyboardRatingPending || !deferredLibraryState) return;
  const latest = deferredLibraryState;
  deferredLibraryState = null;
  setState(latest);
}

function resetScopeNavigation({ clearExpanded = true } = {}) {
  leaveImportedBatch();
  searchOrigin = null;
  closeViewer({ restore: false });
  endBatchSelection();
  section = 'all';
  collectionId = null;
  selectedId = null;
  if (clearExpanded) openedCollections.clear();
  scrollingGallery.scrollTop = 0;
}

function selectScope(id, { record = true } = {}) {
  leaveImportedBatch();
  const leavingSmart = !!smart.active;
  if (record && (scopeId !== id || leavingSmart)) recordNavigation();
  if (scopeId !== id && !leavingSmart) rememberWorkspace();
  if (leavingSmart) leaveSmartCollection();
  if (scopeId !== id || leavingSmart) {
    scopeId = preferences.scopeId = id;
    savePreferences();
    resetScopeNavigation();
    workspaceRestorePending = true;
    setState({ ...state, message: null }, { scopeChanged: true });
  }
  else { visual.clearsSimilarity(); renderNavigation(); renderGallery({ animate: false }); }
  if (id && !catalogEntries().some(entry => entry.libraryId === id) && !busy) {
    return requestState('switchLibrary', id);
  }
  return Promise.resolve(state);
}

async function requestState(action, ...args) {
  if (busy) return;
  const restoring = action === 'getState' && !startupPage.hidden;
  if (restoring) {
    startupMessage.textContent = '正在读取素材库…';
    retryStartup.hidden = true;
  }
  setBusy(true);
  try {
    if (typeof bridge?.[action] !== 'function') throw new Error('请从见藏客户端打开素材库。');
    const next = await bridge[action](...args);
    if (restoring && startupPage.hidden) return state;
    if (!Array.isArray(next?.libraries) || !('library' in next)) throw new Error('未能读取素材库状态。');
    setState(next);
    if (next.message && next.library && action !== 'getState' && !librariesDialog.open) showToast(next.message);
    return next;
  } catch (error) {
    const message = error?.message || '无法读取素材库。请检查文件夹位置并重试。';
    if (restoring) {
      if (!startupPage.hidden) {
        startupMessage.textContent = message;
        retryStartup.hidden = false;
      }
    } else state = { ...state, message };
  } finally {
    setBusy(false);
  }
}

function libraryName(entry) { return entry?.name || entry?.root || '素材库'; }
function libraryKind(kind) { return { eagle: 'Eagle', local: '见藏本地库', jiancang: '见藏同步库' }[kind] || ''; }

const eagleConfigurations = new Set();

async function configureEagleWrite(id, enabled) {
  if (eagleConfigurations.has(id)) return false;
  eagleConfigurations.add(id);
  try {
    const result = await bridge.configureEagleWrite(id, enabled);
    if (!result?.ok) throw new Error(result?.message || '无法更新 Eagle 同步设置。');
    setState(result.state);
    renderInspector();
    showToast(enabled ? '已开启 Eagle 双向同步。' : '已暂停 Eagle 双向同步。');
    return true;
  } catch (error) {
    showToast(error.message || '无法更新 Eagle 同步设置。');
    return false;
  } finally {
    eagleConfigurations.delete(id);
  }
}

function cloudLibraries() {
  return state.libraries.filter(entry => entry.kind === 'jiancang' || entry.kind === 'eagle');
}

function canRetrieveOriginal(asset) {
  return asset && !asset.trashed && asset.kind !== 'link' && ['jiancang', 'eagle'].includes(asset.sourceKind);
}

function openCloudOriginals(assets) {
  const groups = new Map();
  let skipped = 0;
  for (const asset of assets) {
    if (!canRetrieveOriginal(asset)) { skipped++; continue; }
    const id = asset.sourceLibraryId;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(asset.sourceAssetId);
  }
  const first = groups.keys().next().value;
  if (first) cloudTools.open(first, { groups, skipped });
}

function openSyncPanel(id) {
  if (!state.libraries.some(entry => entry.id === id && entry.kind === 'jiancang')) return;
  syncPanelId = id;
  byId('sync-health-filter').value = 'issues';
  byId('sync-health-search').value = '';
  syncAffectedLimit = 40;
  syncBackfillJob = undefined;
  syncPanelError = null;
  renderSyncPanel();
  if (!byId('sync-write-dialog').open) byId('sync-write-dialog').showModal();
  void refreshSyncBackfill('status');
}

const syncHealthSummary = window.syncHealthTools.summarize;
let syncHealthChecking = null;
function healthMatches(report) {
  return window.syncHealthTools.filter(report, byId('sync-health-filter').value, byId('sync-health-search').value);
}

function renderSyncDiagnostics(entry, library) {
  const report = syncHealthSummary(library);
  const affected = healthMatches(report);
  const health = byId('sync-health');
  health.hidden = !window.jiancangTauriPlatform?.checkSyncOriginals || entry.format !== 6 || !library;
  if (!health.hidden) {
    const running = syncHealthChecking === entry.id;
    const check = byId('sync-health-run');
    const labels = [`已校验 ${counts.format(report.matched)} / ${counts.format(report.total)} 份`];
    for (const [value, label] of [[report.reconnected, '自动重连'], [report.disconnected, '需核对'],
      [report.cloud, '云端占位'], [report.oversized, '大文件跳过'], [report.unverified, '待校验'],
      [library.syncRead?.waiting, '待同步记录'], [library.syncConflicts, '冲突']]) {
      if (value) labels.push(`${label} ${counts.format(value)}`);
    }
    check.textContent = running ? '检查中…' : '检查并自动修复';
    check.disabled = syncPanelBusy || !!syncHealthChecking || !report.total;
    health.setAttribute('aria-busy', String(running));
    byId('sync-health-summary').textContent = running ? '正在后台核对原件，可以关闭此窗口。' : labels.join(' · ');
    byId('sync-health-shortcuts').replaceChildren(...window.syncHealthTools.shortcuts(report).map(({mode, label, count}) => {
      const button = makeButton(label + ' · ' + counts.format(count), null, 'outline-button', () => {
        byId('sync-health-search').value = '';
        byId('sync-health-filter').value = mode;
        byId('sync-write-affected').open = true;
        filterHealthRows();
        byId('sync-health-filter').focus();
      });
      button.title = window.syncHealthTools.advice(mode);
      button.setAttribute('aria-controls', 'sync-write-affected');
      return button;
    }));
    byId('sync-health-note').textContent = `将检查全库 ${report.total} 份原件，当前有 ${report.disconnected} 份异常。仅重连内容一致的本机文件，不改写云端原件。单个文件上限 1 GiB。`;
  }
  const devices = library?.syncRead?.devices ?? [];
  const platformNames = { windows: 'Windows', mac: 'Mac', iphone: 'iPhone', ipad: 'iPad' };
  byId('sync-write-devices').hidden = !devices.length;
  byId('sync-write-device-list').replaceChildren(...devices.map(({ deviceId, device, count, counter }) => {
    const name = [...new Set([platformNames[device?.platform], device?.model, device?.name].filter(Boolean))].join(' · ') ||
      `设备 ${deviceId.slice(0, 8)}`;
    return node('li', '', `${name} · ${counts.format(count)} 条 · 最新记录 ${counts.format(counter)}`);
  }));
  byId('sync-write-affected').hidden = !report.total || entry.format !== 6;
  byId('sync-write-affected-count').textContent = `原件与预览明细（${counts.format(affected.length)} / ${counts.format(report.total)}）`;
  const issues = affected.reduce((n, r) => n + Number(r.problem), 0);
  const fetchButton = byId('sync-health-fetch');
  const cloud = affected.filter(r => r.code === 'cloud').map(r => r.asset.id);
  fetchButton.hidden = !cloud.length;
  fetchButton.disabled = syncHealthChecking === entry.id;
  fetchButton.textContent = '取回云端原件 · ' + counts.format(cloud.length);
  fetchButton.onclick = () => {
    if (entry.id !== syncPanelId || !cloud.length) return;
    byId('sync-write-dialog').close();
    cloudTools.open(entry.id, {ids:cloud});
  };
  byId('sync-health-copy').disabled = !issues || syncHealthChecking === entry.id;
  byId('sync-health-filter-note').textContent = affected.length
    ? window.syncHealthTools.advice(byId('sync-health-filter').value) +
      (issues ? `当前结果含 ${issues} 份原件异常。复制包含全部匹配的异常项，隐藏路径和网址。` : '')
    : '没有匹配的原件。可切换状态或清除搜索。';
  byId('sync-write-affected-list').replaceChildren(...affected.slice(0, syncAffectedLimit).map(({ asset, status, name, problem }) => {
    const row = node('li');
    row.dataset.issue = String(problem);
    row.append(node('span', '', `${name} · ${status}`), makeButton('定位素材', null, 'outline-button', () => {
      byId('sync-write-dialog').close();
      const result = locateReadingAsset(entry.id, asset.id);
      if (!result.ok) showToast(result.message);
    }));
    if (!asset.available || asset.originalHealth === 'cloud') row.append(makeButton('取回原件', null, 'outline-button', () => {
      byId('sync-write-dialog').close();
      cloudTools.open(entry.id, { ids: [asset.id] });
    }));
    return row;
  }));
  byId('sync-write-affected-more').hidden = affected.length <= syncAffectedLimit;
}

function renderSyncBackfill(entry) {
  const available = Boolean(window.jiancangTauriPlatform?.syncPreviewBackfill) && entry.format === 6 && entry.syncWritable;
  byId('sync-write-backfill').hidden = !available;
  const job = syncBackfillJob;
  const stateLabel = job?.active ? '正在后台检查' : job?.finished ? '本机检查完成' : '已暂停';
  byId('sync-write-backfill-status').textContent = job ? `${stateLabel} · 已检查 ${job.checked} · 已写入预览 ${job.written}` +
    (job.unavailable ? ` · 本机原件暂不可用或超出后台大小 ${job.unavailable}` : '') +
    (job.failed ? ` · 未能生成 ${job.failed}` : '') : '后台补齐缺失的预览。优先复用磁盘缓存。';
  const toggle = byId('sync-write-backfill-toggle');
  toggle.textContent = job?.active ? '暂停补齐' : job?.finished ? '再次检查预览' : job ? '继续补齐' : '补齐历史预览';
  toggle.disabled = syncBackfillBusy;
}

async function refreshSyncBackfill(action) {
  clearTimeout(syncBackfillTimer);
  const platform = window.jiancangTauriPlatform;
  const id = syncPanelId;
  if (!platform?.syncPreviewBackfill || !id || !byId('sync-write-dialog').open) return;
  const entry = state.libraries.find(item => item.id === id && item.syncWritable && item.format === 6);
  if (!entry) return;
  syncBackfillBusy = action !== 'status';
  renderSyncBackfill(entry);
  try {
    const result = await platform.syncPreviewBackfill(action, id);
    if (syncPanelId === id) syncBackfillJob = result.job;
  } catch (error) {
    if (syncPanelId === id && action !== 'status') showToast(error.message || '暂时无法处理历史预览。');
  } finally {
    if (syncPanelId === id) {
      syncBackfillBusy = false;
      renderSyncBackfill(entry);
      if (syncBackfillJob?.active) syncBackfillTimer = setTimeout(() => void refreshSyncBackfill('status'), 1800);
    }
  }
}

function renderSyncPanel() {
  const entry = state.libraries.find(item => item.id === syncPanelId && item.kind === 'jiancang');
  if (!entry) { byId('sync-write-dialog').close(); return; }
  const library = catalogEntries().find(item => item.libraryId === entry.id)?.library;
  const status = entry.writeStatus;
  const hasPublication = entry.format === 6 && Number.isFinite(status?.publishedAt);
  const toggle = byId('sync-write-toggle');
  const retry = byId('sync-write-retry');
  byId('sync-write-title').textContent = `同步状态 · ${libraryName(entry)}`;
  byId('sync-write-description').textContent = entry.format === 6
    ? 'Windows 将原件和整理变更写入此同步文件夹，其他设备由 iCloud 云盘接收。'
    : entry.format ? '在 iPhone 或 iPad 的见藏中打开「多端同步 → 原件与云端空间」，点「升级到格式 6」，再回到 Windows 刷新素材库。'
      : '等待同步库重新连接后核对格式与状态。';
  const lines = [
    ['同步格式', entry.format || '等待读取'],
    ['Windows 写入', entry.syncWritable ? '已开启' : '已暂停'],
    ['本机待写入', Number.isFinite(status?.pending) ? counts.format(status.pending) : '暂不可查'],
  ];
  if (entry.format === 6) lines.push(['本机最近确认写入', hasPublication ? syncDateFormat.format(status.publishedAt) : '暂无记录']);
  if (library) {
    const live = library.assets.filter(asset => !asset.trashed);
    lines.push(['本机已读取的素材', counts.format(live.length)],
      ['本机已发现的同步预览', counts.format(live.filter(asset => asset.syncPreview === 'present').length)],
      ['等待取回的原件', counts.format(live.filter(asset => asset.kind !== 'link' && (!asset.available || asset.originalHealth === 'cloud')).length)],
      ['待核对的冲突', counts.format(library.syncConflicts ?? status?.conflicts ?? 0)]);
    if (library.syncRead) lines.push(['本机已应用的记录', counts.format(library.syncRead.applied)],
      ['等待 iCloud 提供的记录', counts.format(library.syncRead.waiting)]);
    else if (library.logIncomplete) lines.push(['变更读取', '等待 iCloud 同步完整记录']);
  }
  byId('sync-write-details').replaceChildren(...lines.flatMap(([name, value]) => [node('dt', '', name), node('dd', '', value)]));
  byId('sync-write-cloud-help').textContent = hasPublication
    ? '本机确认写入同步文件夹。可在资源管理器查看这份文件的 iCloud 状态，并在其他设备检查接收结果。'
    : 'iCloud 的上传和接收进度由各设备分别显示。可打开同步文件夹核对当前连接。';
  byId('sync-write-reveal-latest').hidden = !hasPublication;
  const error = syncPanelError || status?.error || entry.message;
  byId('sync-write-error').textContent = error || '';
  byId('sync-write-error').hidden = !error;
  toggle.textContent = entry.syncWritable ? '暂停 Windows 写入' : '开启双向同步';
  toggle.disabled = syncPanelBusy || (!entry.syncWritable && entry.format !== 6);
  retry.hidden = !entry.syncWritable;
  retry.disabled = syncPanelBusy;
  byId('sync-write-conflicts').hidden = !entry.format;
  renderSyncDiagnostics(entry, library);
  renderSyncBackfill(entry);
}

async function revealSyncLocation(bridgeAction) {
  const entry = state.libraries.find(item => item.id === syncPanelId && item.kind === 'jiancang');
  if (!entry) return;
  syncPanelError = null;
  renderSyncPanel();
  try {
    const result = await bridge[bridgeAction](entry.id);
    if (!result?.ok) throw new Error(result?.message);
  } catch (error) {
    if (syncPanelId !== entry.id || !byId('sync-write-dialog').open) return;
    syncPanelError = error?.message || '暂时无法在资源管理器中查看，请重试。';
    renderSyncPanel();
  }
}

async function applySyncAction(action) {
  const entry = state.libraries.find(item => item.id === syncPanelId);
  if (!entry || syncPanelBusy) return;
  syncPanelBusy = true;
  syncPanelError = null;
  renderSyncPanel();
  try {
    const result = await (action === 'toggle' ? bridge.configureSyncWrite(entry.id, !entry.syncWritable) : bridge.retrySyncWrite(entry.id));
    if (!result || result.ok === false) throw new Error(result?.message || '同步操作未完成，请重试。');
    const next = result.state ?? (Array.isArray(result.libraries) ? result : null);
    if (next) setState(next);
    if (action === 'toggle') {
      if (!next) throw new Error('无法读取更新后的同步状态，请刷新素材库。');
      const message = result.message || next.message;
      if (message) throw new Error(message);
    } else if (!result.error && result.pending === 0 && result.catalogRefresh?.ok && !result.catalogRefresh.message) {
      showToast('素材库已重新读取，本机无待提交变更。已写入的内容由 iCloud 云盘继续同步。');
    }
  } catch (error) {
    if (syncPanelId === entry.id) syncPanelError = error?.message || '同步操作未完成，请重试。';
  }
  finally {
    syncPanelBusy = false;
    if (byId('sync-write-dialog').open) renderSyncPanel();
  }
}

function renderLibraries() {
  const entries = state.libraries || [];
  const key = JSON.stringify([scopeId, busy, entries.map(entry =>
    [entry.id, entry.kind, libraryName(entry), entry.root, entry.message, entry.status, entry.syncWritable, entry.eagleWritable])]);
  if (key === libraryRowsKey) return;
  libraryRowsKey = key;
  const list = byId('library-management-list');
  const saved = byId('saved-libraries');
  const focused = document.activeElement;
  const focusedLibrary = focused?.dataset?.libraryId;
  const focusedAction = focused?.dataset?.libraryAction;
  const all = node('div', `library-entry aggregate-entry${scopeId === null ? ' is-current' : ''}`);
  const allButton = makeButton('', 'libraries', 'library-entry-open', () => selectScope(null));
  const allLabels = node('span', 'library-entry-labels');
  allLabels.append(node('span', 'library-entry-name', '所有素材库'));
  allButton.append(allLabels);
  allButton.id = 'all-libraries';
  if (scopeId === null) allButton.setAttribute('aria-current', 'true');
  all.append(allButton);
  replaceLibraryRows(saved, [all, ...entries.map(entry => makeLibraryRow(entry, false))]);
  replaceLibraryRows(list, entries.length > 0
    ? entries.map(entry => makeLibraryRow(entry, true))
    : [node('p', 'sidebar-empty', '尚未添加素材库')]);
  if (focusedLibrary && focusedAction && !busy) {
    const replacement = [...document.querySelectorAll('[data-library-action]')].find(button =>
      button.dataset.libraryId === focusedLibrary && button.dataset.libraryAction === focusedAction);
    if (replacement && (!librariesDialog.open || librariesDialog.contains(replacement))) replacement.focus({ preventScroll: true });
  }
}

function replaceLibraryRows(container, rows) {
  const identify = row => row.querySelector('.library-entry-open')?.dataset.libraryId;
  const previous = new Map([...container.children].filter(row => identify(row))
    .map(row => [identify(row), { row, rect: row.getBoundingClientRect() }]));
  const remaining = new Set(rows.map(identify));
  container.replaceChildren(...rows);
  if (reduceMotion.matches || !container.clientHeight) return;
  const origin = container.getBoundingClientRect();
  for (const [id, { row, rect }] of previous) {
    if (remaining.has(id) || rect.height === 0) continue;
    const ghost = row.cloneNode(true);
    ghost.querySelectorAll('[data-library-id]').forEach(button => button.removeAttribute('data-library-id'));
    ghost.inert = true;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.classList.add('library-exiting');
    ghost.style.width = `${rect.width}px`;
    ghost.style.top = `${rect.top - origin.top + container.scrollTop}px`;
    ghost.style.left = `${rect.left - origin.left}px`;
    container.append(ghost);
    const animation = motion(ghost, [{ opacity: 1 }, { opacity: 0, transform: 'translateX(-12px)' }], 150);
    animation?.finished.then(() => ghost.remove(), () => ghost.remove());
  }
  for (const row of rows) {
    const prior = previous.get(identify(row));
    if (!prior?.rect.height) continue;
    const delta = prior.rect.top - row.getBoundingClientRect().top;
    if (Math.abs(delta) > 2) motion(row, [{ transform: `translateY(${delta}px)` }, { transform: 'none' }]);
  }
}

function makeLibraryRow(entry, managed) {
  const active = entry.id === scopeId;
  const unavailable = entry.status === 'unavailable';
  const row = node('div', `library-entry${active ? ' is-current' : ''}`);
  const open = makeButton('', ({ eagle: 'eagle', local: 'folder', jiancang: 'cloud' })[entry.kind], 'library-entry-open', async () => {
    await selectScope(entry.id);
    if (managed && catalogEntries().some(item => item.libraryId === entry.id) && librariesDialog.open) librariesDialog.close();
  });
  open.dataset.libraryId = entry.id;
  open.dataset.libraryAction = managed ? 'open-managed' : 'open';
  if (active) open.setAttribute('aria-current', 'true');
  const name = libraryName(entry);
  const labels = node('span', 'library-entry-labels');
  labels.append(node('span', 'library-entry-name', name));
  const kind = libraryKind(entry.kind);
  const status = unavailable ? '暂不可用' : entry.status === 'loading' ? '正在读取' : '';
  const access = entry.eagleWritable || entry.syncWritable ? '双向同步' : entry.kind === 'eagle' ? '只读' : '';
  labels.append(node('small', 'library-entry-kind', [kind, access, status].filter(Boolean).join(' · ')));
  if (managed && entry.root) {
    const location = node('small', 'library-entry-path', entry.root);
    location.title = entry.root;
    labels.append(location);
  }
  open.append(labels);
  open.title = entry.message || entry.root || name;
  if (unavailable) open.append(glyph('warning'));
  row.append(open);
  if (!managed) {
    labelImportDestination(row, entry.id, name);
    return row;
  }

  const relocate = makeButton('', 'folderOpen', 'icon-button', () => requestState('relocateLibrary', entry.id));
  relocate.title = '重新定位文件夹';
  relocate.setAttribute('aria-label', `重新定位 ${name}`);
  relocate.dataset.libraryId = entry.id;
  relocate.dataset.libraryAction = 'relocate';
  relocate.disabled = busy;
  const remove = makeButton('', 'close', 'icon-button', () => requestState('removeLibrary', entry.id));
  remove.title = '从列表移除';
  remove.setAttribute('aria-label', `从列表移除 ${name}`);
  remove.dataset.libraryId = entry.id;
  remove.dataset.libraryAction = 'remove';
  remove.disabled = busy;
  if (entry.kind === 'jiancang') {
    const sync = makeButton('', 'cloud', 'icon-button', () => openSyncPanel(entry.id));
    sync.title = '同步状态与设置';
    sync.setAttribute('aria-label', `同步状态 ${name}`);
    sync.dataset.syncLibraryId = entry.id;
    row.append(sync);
  }
  if (entry.kind === 'eagle') {
    const label = entry.eagleWritable ? '暂停双向同步' : '开启双向同步';
    const sync = makeButton(label, 'cloud', 'status-button', () => void configureEagleWrite(entry.id, !entry.eagleWritable));
    sync.title = `${label}（${name}）`;
    sync.dataset.libraryId = entry.id;
    sync.dataset.libraryAction = 'eagle-write';
    sync.disabled = unavailable && !entry.eagleWritable;
    row.append(sync);
  }
  const reveal = makeButton('', 'external', 'icon-button', async () => {
    try {
      const result = await bridge.revealLibrary(entry.id);
      if (!result?.ok) showToast(result?.message || '暂时无法打开素材库文件夹。');
    } catch { showToast('暂时无法打开素材库文件夹。'); }
  });
  reveal.title = '在资源管理器中打开库文件夹';
  reveal.setAttribute('aria-label', `打开 ${name} 的文件夹`);
  reveal.disabled = unavailable;
  row.append(reveal, relocate, remove);
  return row;
}

async function perform(action, asset, successText, button) {
  if (button) button.disabled = true;
  try {
    const args = asset ? [asset.sourceAssetId, asset.sourceLibraryId] : scopeId ? [scopeId] : [];
    const result = await bridge[action](...args);
    if (!result?.cancelled) showToast(result?.message || (result?.ok ? successText : '操作未完成，请刷新后重试。'));
  } catch (error) {
    showToast(error?.message || '操作未完成，请刷新后重试。');
  } finally {
    if (button) button.disabled = false;
  }
}

async function copyAssetInformation(assets, mode, button) {
  if (!assets.length) return;
  if (button) button.disabled = true;
  try {
    const references = assets.map(asset => ({ id: asset.sourceAssetId, registrationId: asset.sourceLibraryId }));
    if (!mode) {
      const choice = await bridge.assetClipboardMenu(references);
      if (choice?.cancelled) return;
      if (!choice?.ok) throw new Error(choice?.message || '无法打开素材复制菜单。');
      mode = choice.mode;
    }
    if (mode === 'paths') showToast('正在核对原件路径…');
    const result = await bridge.copyAssetDetails(references, mode);
    showToast(result?.message || '未能复制素材信息，请重试。');
  } catch (error) { showToast(error?.message || '未能复制素材信息，请重试。'); }
  finally { if (button) button.disabled = false; }
}

let branchTimer;
function setCollectionDropRow(row) {
  if (collectionDropRow === row) return;
  collectionDropRow?.classList.remove('is-collection-drop-target');
  collectionDropRow = row;
  collectionDropRow?.classList.add('is-collection-drop-target');
  clearTimeout(branchTimer);
  if (row?.querySelector('.collection-toggle[aria-expanded="false"]')) {
    branchTimer = setTimeout(() => {
      const dest = collectionDropTargets.get(row);
      if (row === collectionDropRow && dest && (collectionDrag || waitingDrag || nativeDrag)) {
        changeCollectionBranch(row, dest.item, true);
      }
    }, 510);
  }
}

function clearCollectionDrag() {
  if (collectionDrag) pickingTray.drag(false);
  collectionDrag?.restore?.();
  collectionDrag = null;
  setCollectionDropRow(null);
}

function labelImportDestination(row, libraryId, name, collection = '') {
  row.dataset.importLibrary = libraryId;
  row.dataset.importCollection = collection;
  row.dataset.importDestinationName = name;
}

function pickDestinations(ids) {
  const groups = new Map();
  for (const id of ids) {
    const asset = pickableAsset(id);
    if (!asset || !writableAsset(asset)) continue;
    const origin = asset.sourceLibraryId;
    if (!groups.has(origin)) groups.set(origin, []);
    groups.get(origin).push(id);
  }
  const destinations = [];
  for (const item of directories.values()) {
    const registrationId = collectionOrigin(item);
    const members = groups.get(registrationId);
    if (!members) continue;
    const suffix = members.length === ids.length ? '' : ' · 同库 ' + members.length + ' 项';
    destinations.push({ item, registrationId, members, label:collectionFullPath(item) + suffix });
  }
  return destinations;
}

async function addAssetsToCollection(registrationId, item, ids, { fromTray = false } = {}) {
  try {
    const collectionId = item.id.slice(registrationId.length + 1);
    if (ids.length === 1 && !fromTray) {
      const asset = assetById.get(collectionKey(registrationId, ids[0]));
      if (asset && photoStacks.badges.get(asset.id) > 1) {
        const targets = await stackEditTargets(asset, '集合');
        if (!targets.length) return;
        ids = targets.map(target => target.sourceAssetId);
      }
    }
    const entry = state.libraries.find(e => e.id === registrationId);
    const members = ids.map(id => pickableAsset(collectionKey(registrationId, id)));
    if (!members.length || members.some(a => !a || !writableAsset(a)) || !isWritable(entry) ||
        collectionOrigin(item) !== registrationId || directories.get(item.id)?.name !== item.name) {
      throw new Error('素材或目标集合已变化，请刷新后重试。');
    }
    // A single native edit validates every ID and journals only its own diff.
    // Already filed members never enter the request, including a retry.
    const pending = members.filter(a => !a.collectionIds.includes(item.id)).map(a => a.sourceAssetId);
    const existing = '所选素材已在「' + item.name + '」。';
    if (!pending.length) { showToast(existing); return; }
    const result = await mutateLocal(registrationId, { action: 'edit', ids:pending, addCollectionIds: [collectionId] });
    if (!result?.ok) throw new Error(result?.message || '无法加入集合。');
    if (!result.count) { showToast(result.message || existing); return; }
    const message = '「' + item.name + '」新增 ' + result.count + ' 项';
    // A sync revision denotes its journal record. Local catalogs return the
    // committed revision instead. Never issue an unguarded global undo.
    const revision = entry.kind === 'local' && result.journalID ? result.revision : result.undoRevision;
    if (!revision || result.pending > 0) { showToast(result.message || message); return; }
    pickingTray.collectionReceipt(message, async () => {
      const current = state.libraries.find(e => e.id === registrationId);
      if (!isWritable(current) || current.libraryId !== entry.libraryId || current.root !== entry.root ||
          current.kind !== entry.kind || trashWriteInProgress(registrationId)) {
        throw new Error('素材库已变化，请核对集合。');
      }
      const undone = await mutateLocal(registrationId, { action:'undo', revision:String(revision) });
      if (!undone?.ok) throw new Error(undone?.message || '素材库已有新变化，无法撤销这次加入。');
      if (undone.state) setState(undone.state);
      showToast('已撤销加入「' + item.name + '」。');
    });
  } catch (error) { showToast(error?.message || '无法加入集合，请刷新后重试。'); }
}

function bindCollectionDrop(row, item, registrationId) {
  collectionDropTargets.set(row, { item, registrationId });
  const canDrop = event => collectionDrag?.registrationId === registrationId &&
    event.dataTransfer?.types.includes(collectionDragType);
  const highlight = event => {
    if (!canDrop(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setCollectionDropRow(row);
  };
  row.addEventListener('dragenter', highlight);
  row.addEventListener('dragover', highlight);
  row.addEventListener('dragleave', event => {
    const to = event.relatedTarget;
    if (collectionDropRow === row && (!(to instanceof Node) || !row.contains(to))) setCollectionDropRow(null);
  });
  row.addEventListener('drop', event => {
    if (!canDrop(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const ids = collectionDrag.ids;
    collectionDrag.phase?.('collection');
    clearCollectionDrag();
    void addAssetsToCollection(registrationId, item, ids);
  });
}

function dragSurface(image, assets) {
  return window.jcInteractions.drag.surface(image, assets, cardImage);
}

function setCompactDragImage(event, element, assets) {
  const canvas = dragSurface(element.querySelector('.asset-picture img'), assets);
  if (!canvas) return;
  // Keep the CSS size stable across displays while painting at device resolution.
  canvas.className = 'asset-drag-float';
  document.body.append(canvas);
  event.dataTransfer.setDragImage(canvas, 50, 50);
  requestAnimationFrame(() => canvas.remove());
}

function canDragInspectorPreview(asset) {
  return asset.kind === 'image' || asset.extension === 'livp';
}

function dragSourceImage(element, asset) {
  return element.querySelector('.asset-picture img, .live-photo > img:not([hidden])') ??
    displayedPhoto(element) ?? cardImage(asset.id);
}

// Mark only the cards which were actually lifted. Returning the cleanup
// closure also handles cards removed from the virtual gallery while dragging.
function liftDragSources(element, assets) {
  const sources = new Set([element]);
  for (const asset of assets) {
    const card = continuous.renderedCard(asset.id);
    if (card && element.classList.contains('asset-card')) sources.add(card);
  }
  return window.jcInteractions.drag.lift(sources);
}

function dragTarget(target, asset) {
  if (!target || !asset) return null;
  if (pickingTray.accepts(target)) return pickableAsset(asset.id) ? { stash:true } : null;
  if ((searchShell.contains(target) || imageOptions.contains(target)) && !target.closest('#search-options')) {
    return { search: true };
  }
  if (asset.trashed || !writableAsset(asset)) return null;
  for (let row = target; row; row = row.parentElement) {
    const dest = collectionDropTargets.get(row);
    if (dest?.registrationId === asset.sourceLibraryId) return { ...dest, row };
  }
  return null;
}

function dragSource(session) {
  const asset = assetById.get(session.id);
  return asset && asset.sourceRevision === session.revision && asset.sourceLibraryId === session.library ? asset : null;
}

function showDragTarget(target) {
  pickingTray.drag(true, !!target?.stash);
  searchShell.classList.add('search-receptive');
  searchShell.classList.toggle('search-drop', !!target?.search);
  setCollectionDropRow(target?.row || null);
}

function dropInLibrary(target, asset, event) {
  if (target.stash) {
    pickingTray.drag(false);
    updateSelectionStash([asset], 'add');
    return;
  }
  if (target.search) beginVisualDrop([], asset, { x:event.clientX, y:event.clientY });
  else void addAssetsToCollection(target.registrationId, target.item, [asset.sourceAssetId]);
}

function startPreparedAssetDrag(element, asset, pointerId, start, pressedAt) {
  waitingDrag?.cancel();
  if (pointerId === null) return;
  const phase = window.jcInteractions.gesture(pressedAt);
  const gesture = new AbortController();
  const { signal } = gesture;
  const session = { phase, id:asset.id, library:asset.sourceLibraryId, revision:asset.sourceRevision,
    restore:liftDragSources(element, [asset]), resume:dispatch, cancel:() => finish() };
  waitingDrag = session;
  let prepared, target, preparing, hint;
  const image = dragSourceImage(element, asset);
  const ghost = dragSurface(image, [asset]);
  if (ghost) {
    ghost.className = 'asset-drag-float is-waiting';
    document.body.append(ghost);
  }
  function finish(handoff = false, reason = "cancel") {
    if (signal.aborted) return;
    phase(handoff ? "native" : reason);
    gesture.abort();
    clearTimeout(hint);
    ghost?.remove();
    if (waitingDrag !== session) return;
    waitingDrag = null;
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    if (!handoff) {
      session.restore(reason);
      endSearchDrag();
      setCollectionDropRow(null);
    }
  }
  function dispatch() {
    if (!prepared || target || nativeDrag || waitingDrag !== session) return;
    if (!element.isConnected || !element.hasPointerCapture(pointerId) || !dragSource(session)) {
      finish();
      return;
    }
    const thumbnail = window.jcInteractions.drag.pixels(asset, ghost, image);
    // Rust consumes tickets with take(). Keep the session ID (for an in-app
    // drop), never the spent ticket, even after a cancelled or failed transfer.
    if (preparedDragCopies.get(asset.id) === prepared) preparedDragCopies.delete(asset.id);
    nativeDrag = { id:session.id, library:session.library, revision:session.revision,
      phase, restore:session.restore, token:prepared.token };
    finish(true);
    try { bridge.startDrag(prepared.token, thumbnail); }
    catch { concludeNativeDrag(prepared.token, 'failed'); }
  }
  function move(event) {
    if (event.pointerId != null && event.pointerId !== pointerId) return;
    if (!(event.buttons & 1) && event.type === 'pointermove') { finish(); return; }
    const { clientX:x, clientY:y } = event;
    // Translate before the lift scale so a card near the right edge never
    // starts hundreds of pixels away from the pointer.
    if (ghost) ghost.style.translate = (x-50) + 'px ' + (y-50) + 'px';
    const next = dragTarget(document.elementFromPoint(x, y), asset);
    if (next?.row !== target?.row || next?.search !== target?.search || next?.stash !== target?.stash) {
      ghost?.classList.toggle('is-targeted', !!next);
      phase(next?.search ? 'over-search' : next?.row ? 'over-collection' : 'leave');
    }
    target = next;
    showDragTarget(target);
    if (!target) {
      if (prepared) dispatch();
      // We have already passed the browser drag threshold. Start the copy now,
      // never on a simple click and never a timer turn later.
      else if (!preparing) void prepare();
    }
  }
  async function prepare() {
    if (target || signal.aborted) return;
    // Only cross the file boundary once the user has actually started dragging.
    phase("prepare");
    preparing = true;
    hint = setTimeout(() => {
      if (!target && !signal.aborted) showToast('正在准备副本，请保持按住鼠标。Esc 可取消拖动。');
    }, 550);
    const result = await prepareAssetDrag(asset, { announceReady:false });
    if (signal.aborted) return;
    if (!result) { if (!target) finish(false, "unavailable"); return; }
    phase("ready");
    clearTimeout(hint);
    prepared = result;
    dispatch();
  }
  try { element.setPointerCapture(pointerId); }
  catch { finish(); showToast('拖动已中断，请重试。'); return; }
  const listen = (node, name, fn) => node.addEventListener(name, fn, { capture:true, signal });
  listen(document, 'pointermove', move);
  listen(document, 'pointerup', event => {
    if (event.pointerId !== pointerId || event.button !== 0) return;
    const current = dragSource(session);
    const dest = dragTarget(document.elementFromPoint(event.clientX, event.clientY), current);
    finish(false, dest ? (dest.search ? "search" : "collection") : "release");
    if (dest) dropInLibrary(dest, current, event);
    else if (current && dragPreparations.has(asset.id)) {
      showToast('正在准备拖出副本，准备好后可再次拖动。');
      dragPreparations.get(asset.id).promise.then(copy => {
        if (copy && preparedDragCopies.get(asset.id) === copy && !waitingDrag && !nativeDrag && dragSource(session)) {
          showToast(dragReadyMessage(asset));
        }
      });
    }
  });
  for (const name of ['pointercancel','lostpointercapture']) {
    listen(document, name, event => {
      // Windows may dispatch the previous owner's capture loss on the first
      // move of a new drag. A mouse reuses its pointerId across gestures.
      if (event.pointerId === pointerId && (name === 'pointercancel' || event.target === element)) finish();
    });
  }
  listen(document, 'keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish();
    }
  });
  window.addEventListener('blur', session.cancel, { signal });
  move(start);
}

function bindAssetDrag(element, asset, { toCollection = false, collectionGrip = null, getAsset = () => assetById.get(asset.id) } = {}) {
  const canOrganize = current => toCollection && !current.trashed && writableAsset(current);
  element.draggable = asset.available || canOrganize(asset);
  if (collectionGrip) collectionGrip.draggable = true;
  let pointerId = null, pressedAt;
  element.addEventListener('pointerdown', event => {
    pressedAt = performance.now();
    const current = getAsset();
    element.draggable = !!current && (current.available || canOrganize(current));
    pointerId = event.isTrusted && event.pointerType === 'mouse' && event.button === 0 ? event.pointerId : null;
  });
  element.addEventListener('dragend', () => {
    if (collectionDrag?.source === element) clearCollectionDrag();
  });
  element.addEventListener('dragstart', event => {
    const current = getAsset();
    if (!current) { event.preventDefault(); return; }
    const organize = canOrganize(current) && (batchMode || !current.available || collectionGrip?.contains(event.target));
    if (organize && !event.altKey && event.dataTransfer) {
      const assets = batchMode && batchIds.has(current.id) ? selectedBatchAssets() : [current];
      if (!assets.length || assets.some(item => item.trashed || item.sourceLibraryId !== current.sourceLibraryId)) {
        event.preventDefault();
        showToast('请选中同一个素材库里的素材，再拖到该库的集合。');
        return;
      }
      clearCollectionDrag();
      collectionDrag = { phase:window.jcInteractions.gesture(pressedAt), source:element, restore:liftDragSources(element,assets), registrationId: current.sourceLibraryId, ids: assets.map(item => item.sourceAssetId), references: assets.map(item => item.id) };
      pickingTray.drag(true);
      event.dataTransfer.setData(collectionDragType, current.sourceLibraryId);
      event.dataTransfer.effectAllowed = 'copy';
      setCompactDragImage(event, element, assets);
      // If another handler vetoed the operation, the browser omits dragend.
      queueMicrotask(() => {
        if (event.defaultPrevented && collectionDrag?.source === element) clearCollectionDrag();
      });
      return;
    }
    event.preventDefault();
    if (!current.available || (batchMode && !event.altKey)) return;
    startPreparedAssetDrag(element, current, event.isTrusted ? pointerId : null, event, pressedAt);
  });
}

function dragReadyMessage(asset) {
  return `拖出副本已就绪。拖动素材卡片${canDragInspectorPreview(asset) ? '或右侧预览' : ''}即可拖出。`;
}

async function prepareAssetDrag(asset, { announceReady = true } = {}) {
  if (!asset.available) return null;
  const ready = preparedDragCopies.get(asset.id);
  if (ready?.revision === asset.sourceRevision && (ready.expiresAt == null || ready.expiresAt > Date.now())) {
    if (announceReady) showToast(dragReadyMessage(asset));
    return ready;
  }
  let pending = dragPreparations.get(asset.id);
  if (!pending || pending.revision !== asset.sourceRevision) {
    if (dragPreparations.size >= 2) {
      showToast('已有两份拖出副本正在准备，稍后再试。');
      return null;
    }
    const task = { revision:asset.sourceRevision };
    dragPreparations.set(asset.id, task);
    task.promise = (async () => {
      try {
        const result = await bridge.prepareDrag(asset.sourceAssetId, asset.sourceLibraryId);
        if (dragPreparations.get(asset.id) !== task || assetById.get(asset.id)?.sourceRevision !== asset.sourceRevision) return null;
        if (!result.ok) { showToast(result.message); return null; }
        const copy = { revision:asset.sourceRevision, token:result.token, expiresAt:result.expiresAt };
        if (preparedDragCopies.size >= 64) preparedDragCopies.delete(preparedDragCopies.keys().next().value);
        preparedDragCopies.set(asset.id, copy);
        return copy;
      } catch { showToast('无法准备拖出副本，请刷新后重试。'); return null; }
      finally { if (dragPreparations.get(asset.id) === task) dragPreparations.delete(asset.id); }
    })();
    pending = task;
  }
  if (announceReady) showToast('正在准备拖出副本…');
  const copy = await pending.promise;
  if (copy && announceReady && !waitingDrag && !nativeDrag) showToast(dragReadyMessage(asset));
  return copy;
}

async function retryAssetPreview(asset) {
  if (!asset.available) await requestState('refresh', asset.sourceLibraryId);
  let current = assetById.get(asset.id);
  if (!current) return;
  const rebuild = window.jiancangTauriPlatform?.rebuildVideoPoster;
  if (current.kind === 'video' && rebuild) {
    try { await rebuild(current.sourceLibraryId, current.sourceAssetId); }
    catch (error) { showToast(error.message || '无法重建视频封面，请重试。'); return; }
    current = assetById.get(asset.id);
    if (!current) return;
    showToast('视频封面已重建。');
  }
  if (retryKeys.size >= 512) retryKeys.delete(retryKeys.keys().next().value);
  retryKeys.set(current.id, String(Date.now()));
  const card = continuous.focus(current.id, { scroll: false, focus: false });
  const picture = card?.querySelector('.asset-picture');
  if (picture && (current.kind === 'image' || current.extension === 'livp' || current.thumbnailAvailable)) {
    mountCardThumbnail(picture, current, card);
  }
  if (viewer?.assetId === current.id) {
    viewer.key = null;
    if (current.kind === 'pdf') selectionKey = '';
    updateViewer();
  } else if (selectedId === current.id) {
    selectionKey = '';
    renderInspector();
  }
}

function canOrganizeFromMenu(registrationId) {
  const entry = state.libraries.find(item => item.id === registrationId);
  if (!isWritable(entry)) return false;
  if (entry.kind !== 'jiancang') return true;
  const catalog = catalogEntries().find(item => item.libraryId === registrationId)?.library;
  return !!catalog && !catalog.logIncomplete && !entry.syncLogIncomplete && Number.isInteger(entry.writeStatus?.pending);
}

function closeWorkspaceMenus() {
  for (const menu of document.querySelectorAll('[popover]:popover-open')) menu.hidePopover();
}

function assetMenuAnchor(event, target) {
  if (event?.type === 'contextmenu' && (event.button === 2 || event.pointerType)) {
    return { x: event.clientX, y: event.clientY };
  }
  if (!target) return undefined;
  const { top, right, bottom } = target.getBoundingClientRect();
  return { top, right, bottom };
}

async function showAssetMenu(asset, card, media, event) {
  const anchor = assetMenuAnchor(event, event?.currentTarget ?? card ?? media);
  closeWorkspaceMenus();
  try {
    const player = media && livePhotoPlayers.get(media);
    const live = player?.assetId === asset.id ? player : null;
    const suggested = selectionCommands([asset]);
    const action = await bridge.assetMenu(asset.sourceAssetId, asset.sourceLibraryId, {
      suggested:suggested.map(({action,label,icon})=>({action,label,icon})),
      canRefine: !!visual.comparison && !visual.comparison.pending, anchor, stack: photoStacks.menuStatus(asset.id), ...(live && { liveLoop: livePhotoLoops.has(asset.id) }),
      ...(asset.trashed && { purgeBusy: trashActionBusy() || trashWriteInProgress(asset.sourceLibraryId) }),
      ...(!asset.trashed && { stash: selectionStash.has(asset.id) ? 'remove' : 'add' }),
    });
    const current = assetById.get(asset.id);
    if (!current) return;
    if (action?.startsWith('stack-')) { changeStack(current.id, action); return; }
    if (action === 'copy-primary') {
      await selectionCommands([current]).find(c=>c.action===action)?.run();
      return;
    }
    if (action === 'stash-add' || action === 'stash-remove') {
      updateSelectionStash([current], action === 'stash-add' ? 'add' : 'remove');
      return;
    }
    if (action === 'live-loop' && live && livePhotoPlayers.get(media) === live) live.toggleLoop();
    if (action?.startsWith('clipboard-')) { void copyAssetInformation([current], action.slice('clipboard-'.length)); return; }
    if (action === 'preview') openViewer(current, card);
    if (action === 'desktop-preview') desktopWorkspace.openPreview(current);
    if (action === 'open-default') void perform('openDefaultAsset', current);
    if (action === 'reference') void perform('openReference', current);
    if (action === 'prepare-drag') void prepareAssetDrag(current);
    if (action === 'copy-file') {
      showToast('正在复制文件…');
      void perform('copyAssetFile', current);
    }
    if (action === 'retry') void retryAssetPreview(current);
    if (action === 'cloud-original') openCloudOriginals([current]);
    if (action === 'reveal') void perform('revealAsset', current);
    if (action === 'link') void perform('openLink', current);
    if (action === 'offline-web') void offlineReader.open(current);
    if (action === 'image-tools' && canEditImage(current)) void imageTools.open(current);
    if (action === 'video-trim') openVideoTrim(current);
    if (action === 'board-add') boards.add([current]);
    if (action === 'prefer-similar' || action === 'avoid-similar') visual.refine(current, action === 'prefer-similar');
    if (action === 'find-similar') void visual.open(current);
    if (action === 'find-source-site') findSourceSite(current);
    if (action === 'suggest-asset') suggestionTools.open([current]);
    if (action === 'copy-local') void intake.open({ assets: [current] });
    if (canOrganizeFromMenu(current.sourceLibraryId)) {
      if (current.trashed) {
        if (action === 'restore-local') void organizer.restore(current.sourceLibraryId, [current]);
        if (action === 'purge-trash') purgeSelectedTrash([current]);
      } else {
        if (action === 'favorite-local') toggleFavoriteAsset(current);
        if (action === 'add-collections-local') {
          void stackEditTargets(current, '集合').then(targets => {
            if (targets.length) organizer.addToCollections(current, localCollections(current.sourceLibraryId), targets);
          });
        }
        if (action === 'trash-local') organizer.trash(current.sourceLibraryId, [current]);
        const rating = /^rate-local-([0-5])$/.exec(action);
        if (rating) void setAssetRating(current, Number(rating[1]));
      }
    }
  } catch { showToast('素材已变化，请刷新后重试。'); }
}

function makeNavRow(title, icon, count, current, handler) {
  const row = node('div', `navigation-row${current ? ' is-current' : ''}`);
  const button = makeButton('', icon, 'navigation-button', handler);
  if (current) button.setAttribute('aria-current', 'page');
  const label = node('span', 'navigation-name', title);
  label.title = title;
  button.append(label, node('span', 'navigation-number', counts.format(count || 0)));
  row.append(button);
  return { row, button };
}

function selectView(nextSection, nextCollection = null, { record = true, selection = null } = {}) {
  leaveImportedBatch();
  const activeRow = '.navigation-row.is-current';
  const oldRow = !reduceMotion.matches && librarySidebar.querySelector(activeRow);
  const prior = oldRow && (oldRow.querySelector('.nav-highlight') || oldRow).getBoundingClientRect();
  const openingStash = nextSection === 'stash' && section !== 'stash';
  const scopeChanged = nextSection === 'stash' && scopeId !== null;
  if (record && (nextSection !== section || nextCollection !== collectionId || scopeChanged || smart.active)) recordNavigation();
  if (scopeChanged) rememberWorkspace();
  leaveSmartCollection();
  if (openingStash || scopeChanged) {
    assetSearch.close();
    assetSearch.restore('');
    assetFilters.reset({ notify: false });
    visual.restore({}, false);
  } else visual.clearsSimilarity();
  closeViewer({ restore: false });
  endBatchSelection();
  workspaceRestorePending = false;
  section = nextSection;
  collectionId = nextCollection;
  if (section === 'collection' && collectionId) collectionFinder.remember(collectionId);
  if (collectionId !== null && children.has(collectionId)) openedCollections.add(collectionId);
  selectedId = selection;
  restoreFocus = null;
  scrollingGallery.scrollTop = 0;
  if (scopeChanged) {
    scopeId = preferences.scopeId = null;
    savePreferences();
    setState({ ...state, message: null }, { scopeChanged: true });
  } else {
    renderNavigation();
    renderGallery();
    renderLocalControls();
    void intake.updateQueue();
  }
  rememberWorkspace();
  const currentRow = librarySidebar.querySelector(activeRow);
  currentRow?.querySelector('.navigation-button')?.focus({ preventScroll: true });
  if (currentRow && prior?.height) {
    const box = currentRow.getBoundingClientRect();
    const dy = prior.top - box.top;
    // Only move the selection fill. Labels, folder toggles and hit targets
    // never leave their rows. Distant selections fade in at the destination.
    if (box.height && Math.abs(dy) > 1) {
      const mark = node('span', 'nav-highlight');
      mark.setAttribute('aria-hidden', 'true');
      currentRow.prepend(mark);
      const offset = Math.abs(dy) <= 4 * box.height ? dy : 0;
      const animation = motion(mark, [
        { transform: 'translateY(' + offset + 'px)', opacity: offset ? .8 : 0 },
        { transform: 'none', opacity: 1 }
      ], offset ? 205 : 140);
      if (animation) animation.onfinish = animation.oncancel = () => mark.remove();
      else mark.remove();
    }
  }
}

function openFoundCollection(item) {
  const entry = catalogEntries().find(source => source.libraryId === item.libraryId);
  if (!entry || !projectedCatalog(entry).collections.some(collection => collection.id === item.id)) {
    showToast('这个集合暂不可用，请刷新素材库。');
    return;
  }
  if (section !== 'collection' || collectionId !== item.id || smart.active) recordNavigation();
  if (scopeId !== null && scopeId !== item.libraryId) void selectScope(item.libraryId, { record: false });
  revealCollectionAncestors(item.id);
  selectView('collection', item.id, { record: false });
  byId('collection-tree').querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
}

function resumeHandoff(source, position) {
  const asset = boardAsset({ registrationId: source.id, id: position.assetID });
  if (!asset) return showToast('素材尚未同步，稍后再试。');
  recordNavigation();
  if (scopeId !== source.id) void selectScope(source.id, { record: false });
  assetSearch.close();
  assetSearch.restore('');
  assetFilters.reset({ notify: false });
  visual.restore({}, false);
  assetFilters.kind = position.kind || 'all';
  assetFilters.restore({ aspect: position.orientation || '', rating: position.minimumRating ? String(position.minimumRating) : '' }, { notify: false });
  const destination = position.collectionID && collectionKey(source.id, position.collectionID);
  const useCollection = destination && asset.collectionIds.includes(destination) && directories.has(destination);
  if (useCollection) revealCollectionAncestors(destination);
  selectView(useCollection ? 'collection' : position.favoritesOnly && asset.favorite ? 'favorites' : 'all',
    useCollection ? destination : null, { record: false });
  changeStack(asset.id, 'stack-reveal');
  let card = continuous.focus(asset.id);
  if (!card) {
    // Collection membership, ratings and orientation can change independently on another device.
    assetFilters.reset({ notify: false });
    selectView('all', null, { record: false });
    changeStack(asset.id, 'stack-reveal');
    card = continuous.focus(asset.id);
  }
  if (!card) return showToast('暂时找不到素材，请刷新素材库。');
  if (asset.kind === 'video') window.setJianCangVideoTime(asset.id, position.seconds);
  selectAsset(asset.id, card);
  openViewer(asset, card);
}

function locateReadingAsset(libraryId, sourceId, destinationId) {
  const catalog = catalogEntries().find(entry => entry.libraryId === libraryId);
  const asset = catalog?.library.assets.find(item => item.id === sourceId);
  if (!asset) return { ok: false, message: '这个素材暂不可定位，请重新读取素材库。' };
  warningsDialog.close();
  recordNavigation();
  if (scopeId !== libraryId) void selectScope(libraryId, { record: false });
  assetSearch.close();
  assetSearch.restore('');
  assetFilters.reset({ notify: false });
  visual.restore({}, false);
  const destination = !asset.trashed && asset.collectionIds?.includes(destinationId)
    ? catalog.library.collections.find(item => item.id === destinationId)
    : undefined;
  if (destination) revealCollectionAncestors(destination.id);
  selectView(asset.trashed ? 'trash' : destination ? 'collection' : 'all', destination?.id ?? null, { record: false });
  const id = collectionKey(libraryId, sourceId);
  changeStack(id, 'stack-reveal');
  const card = continuous.focus(id);
  if (!card) return { ok: false, message: '这个素材暂不可定位，请重新读取素材库。' };
  selectAsset(id, card);
  return { ok: true };
}

const collectionColors = [
  ['46786B', '默认颜色', 'var(--muted)'], ['E45949', '红色'], ['E89834', '橙色'], ['E5C445', '黄色'],
  ['56A66E', '绿色'], ['46ACBC', '青色'], ['5087CD', '蓝色'], ['976ECC', '紫色'], ['DC80AE', '粉色'],
];

function showCollectionMenu(id, item, anchor, position) {
  closeWorkspaceMenus();
  const menu = byId('collection-menu');
  const registrationId = item.sourceLibraryId || id;
  const collections = orderedCollectionsForLibrary(registrationId, localCollections(registrationId));
  const canWrite = canOrganizeFromMenu(registrationId);
  const canEdit = !item.sourceLibraryId && canWrite;
  const { up, down, custom } = collectionOrder.options(item);
  byId('collection-menu-title').textContent = item.name;
  const action = (key, callback) => {
    const button = byId(`collection-menu-${key}`);
    button.onclick = () => { menu.hidePopover(); callback(); };
    return button;
  };
  action('open', () => selectView('collection', item.id));
  action('tab', () => desktopWorkspace.newTab(item.id));
  const selected = batchMode ? selectedBatchAssets() : [assetById.get(selectedId)].filter(Boolean);
  const newMembers = canEdit && !batchWorking && selected.every(asset => !asset.trashed && asset.sourceLibraryId === id)
    ? selected.filter(asset => !asset.collectionIds.includes(item.id)).map(asset => asset.sourceAssetId) : [];
  const addSelection = action('add-selection', () => void addAssetsToCollection(id, item, newMembers));
  addSelection.hidden = !newMembers.length;
  addSelection.textContent = `将所选素材加入此集合（${counts.format(newMembers.length)} 项）`;
  const expanded = openedCollections.has(item.id);
  const toggle = action('toggle', () => {
    if (expanded) openedCollections.delete(item.id);
    else openedCollections.add(item.id);
    renderNavigation();
    rememberWorkspace();
  });
  toggle.hidden = !children.has(item.id);
  toggle.textContent = expanded ? '折叠子集合' : '展开子集合';
  const pinned = item.sourceLibraryId ? null : collectionFinder.pinned(item.id);
  const quickAccess = action('pin', () => showToast(collectionFinder.togglePinned(item.id)));
  quickAccess.hidden = pinned === null;
  quickAccess.textContent = pinned ? '移出常用' : '加入常用';
  action('copy-name', async () => {
    try {
      const result = await bridge.copyCollectionName(registrationId, item.id.slice(registrationId.length + 1));
      showToast(result?.ok ? '已复制集合名称。' : result?.message || '无法复制集合名称。');
    } catch { showToast('无法复制集合名称。'); }
  }).hidden = !!item.sourceLibraryId;
  action('export', () => {
    const assets = browseCatalog?.assets.filter(asset => !asset.trashed && asset.sourceLibraryId === registrationId &&
      (item.sourceLibraryId || membershipIncludes(asset, item.id))) ?? [];
    if (assets.length > 10_000) { showToast('每次可导出 10,000 项，请选择一个子集合。'); return; }
    exportTools.open(assets);
  }).hidden = !(totals.get(`folder:${item.id}`) > 0);
  action('reveal', async () => {
    try {
      const result = await bridge.revealLibrary(registrationId);
      if (!result?.ok) showToast(result?.message || '暂时无法定位素材库。');
    } catch { showToast('暂时无法定位素材库。'); }
  }).hidden = !state.libraries.some(entry => entry.id === registrationId);
  action('create', () => organizer.collection(registrationId, collections,
    { parentId: item.sourceLibraryId ? null : item.parentId, operation: 'create' })).hidden = !canWrite;
  action('child', () => organizer.collection(id, collections,
    { parentId: item.id, operation: 'create-child' })).hidden = !canEdit;
  action('edit', () => organizer.collection(id, collections,
    { collection: item, operation: 'rename' })).hidden = !canEdit;
  action('move', () => organizer.collection(id, collections,
    { collection: item, operation: 'move' })).hidden = !canEdit;
  const nested = collectionOrigin(item) && collectionOrigin(directories.get(item.parentId)) === id;
  action('move-root', () => void moveCollectionParent({ item, parentId: null, expectedParentId: item.parentId })).hidden =
    !nested || !canMoveCollection(item);
  const colorMenu = byId('collection-menu-colors');
  colorMenu.hidden = !canEdit;
  if (canEdit) {
    const selectedColor = (item.color || '46786B').toUpperCase();
    colorMenu.querySelector('.collection-menu-swatches').replaceChildren(...collectionColors.map(([color, label, fill]) => {
      const swatch = makeButton('', null, 'collection-color-swatch', () => {
        menu.hidePopover();
        const current = directories.get(item.id);
        if (current && canOrganizeFromMenu(id)) void organizer.setCollectionColor(id, current, color);
      });
      swatch.dataset.collectionColor = color;
      swatch.title = label;
      swatch.setAttribute('aria-label', label);
      swatch.setAttribute('role', 'menuitemradio');
      swatch.setAttribute('aria-checked', String(color === selectedColor));
      swatch.style.setProperty('--swatch', fill || `#${color}`);
      return swatch;
    }));
  }
  action('delete', () => organizer.deleteCollection(id, item)).hidden = !canEdit;
  for (const [action, allowed] of [['up', up], ['down', down], ['reset', custom]]) {
    const button = byId(`collection-order-${action}`);
    button.hidden = action === 'reset' ? !custom : !up && !down;
    button.disabled = !allowed;
    button.onclick = () => { menu.hidePopover(); collectionOrder.update(item, action); };
  }
  const rect = anchor.getBoundingClientRect();
  menu.showPopover();
  const menuWidth = menu.offsetWidth;
  const menuHeight = menu.offsetHeight;
  menu.style.left = `${clamp(position?.x ?? rect.right - menuWidth, 8, innerWidth - menuWidth - 8)}px`;
  menu.style.top = `${clamp(position?.y ?? rect.bottom, 8, innerHeight - menuHeight - 8)}px`;
  byId('collection-menu-open').focus({ preventScroll: true });
}

function navigationCount(id) {
  return id === 'stash' ? selectionStash.size : (totals.get(id) || 0);
}

function trashActionBusy() { return batchWorking || crossLibraryWrite || organizer.immediatePending; }

function trashTargets(scope, confirmed) {
  const groups = [];
  let skipped = 0;
  for (const { libraryId: id, library, revision: catalogRevision } of catalogEntries()) {
    if (scope !== null && scope !== id) continue;
    const entry = state.libraries.find(item => item.id === id);
    const previous = confirmed?.get(id);
    if (confirmed && (!previous || previous.root !== entry?.root || previous.libraryId !== entry?.libraryId)) continue;
    const confirmedIds = previous ? new Set(previous.ids) : null;
    const assets = library.assets.filter(asset => asset.trashed && (!confirmedIds || confirmedIds.has(asset.id)));
    if (!assets.length) continue;
    if (canOrganizeFromMenu(id) && !trashWriteInProgress(id)) {
      groups.push({ id, ids: assets.map(asset => asset.id), name: library.directoryName, kind: library.kind, catalogRevision,
        assetName: assets.length === 1 ? assets[0].name : null, revision: library.revision,
        trashRevision: library.trashRevision, root: entry.root, libraryId: entry.libraryId });
    } else {
      skipped += assets.length;
    }
  }
  const count = groups.reduce((total, group) => total + group.ids.length, 0);
  return { groups, count, skipped };
}

function confirmTrashPurge(scope, targets, { all = false } = {}) {
  if (!targets.count || trashActionBusy()) return false;
  organizer.purgeTrash(targets.groups, targets.skipped, async previous => {
    const fresh = previous.length === 1 ? await requestState('refresh', previous[0].id) : await requestState('refreshAll');
    if (!fresh) throw new Error('暂时无法重新读取回收站，请稍后重试。');
    return trashTargets(scope, new Map(previous.map(group => [group.id, group]))).groups;
  }, { all });
  return true;
}

function purgeSelectedTrash(assets) {
  if (trashActionBusy() || !assets.length) return false;
  const selected = new Map(selectedLibraryGroups(assets.filter(asset => asset.trashed)).map(group => {
    const entry = state.libraries.find(item => item.id === group.id);
    return [group.id, { ids: group.ids, root: entry?.root, libraryId: entry?.libraryId }];
  }));
  return confirmTrashPurge(scopeId, trashTargets(scopeId, selected));
}

async function showTrashMenu(event, invoker) {
  const scope = scopeId;
  const { count, skipped } = trashTargets(scope);
  const enabled = count > 0 && !trashActionBusy();
  const heading = count + skipped
    ? `${counts.format(count + skipped)} 项素材${skipped ? ` · ${counts.format(skipped)} 项暂不可操作` : ''}`
    : '回收站为空';
  closeWorkspaceMenus();
  const action = await window.jiancangAssetContextMenu.showMenu([
    { label: '还原全部', action: 'restore', enabled },
    null,
    { label: '清空回收站…', action: 'purge', enabled, danger: true },
  ], assetMenuAnchor(event, invoker), '回收站操作', { heading, invoker });
  if (!action || scopeId !== scope || trashActionBusy()) return;
  const targets = trashTargets(scope);
  if (!targets.count) { showToast('回收站已更新，没有可操作的素材。'); return; }
  if (action === 'restore') await organizer.restoreAll(targets.groups, targets.skipped);
  if (action === 'purge') confirmTrashPurge(scope, targets, { all: true });
}

function renderNavigation() {
  collectionOrder.beforeRender();
  const views = byId('library-views');
  const showCopies = scopeId === null && state.libraries.length > 1;
  views.replaceChildren(...sections.filter(view => view.id !== 'copies' || showCopies).map(view => {
    const { row, button } = makeNavRow(view.title, view.icon, navigationCount(view.id),
      !smart.active && section === view.id, () => selectView(view.id));
    row.dataset.section = view.id;
    if (view.id === 'copies') button.title = '存放在多个素材库的相同原件，每份只显示一次';
    if (view.id === 'untagged') button.title = '查看未添加标签的素材';
    if (view.id === 'trash') {
      button.setAttribute('aria-haspopup', 'menu');
      row.addEventListener('contextmenu', event => { event.preventDefault(); void showTrashMenu(event, button); });
    }
    return row;
  }));
  const other = librarySidebar.querySelector('.a2-extra');
  if (other) {
    other.replaceChildren(...views.querySelectorAll('[data-section="stash"],[data-section="untagged"],[data-section="recent"]'));
    if (other.querySelector('.is-current')) other.parentElement.open = true;
  }
  const tree = byId('collection-tree');
  const fragment = collectionBranch(null, 0, []);
  tree.replaceChildren(fragment.hasChildNodes() ? fragment : node('p', 'sidebar-empty', '暂无集合'));
}

// Expanding a branch never replaces its parent, current drop target, other
// selected rows or their focus. A full rebuild remains for catalog changes.
function collectionBranch(parentID, level, excluded) {
  const writable = new Set(writableLibraries().map(entry => entry.id));
  const fragment = document.createDocumentFragment();
  const visited = new Set(excluded);
  const todo = collectionOrder.branches(children.get(parentID) || [], level);
  while (todo.length > 0) {
    const [item, depth, orderable] = todo.pop();
    if (visited.has(item.id)) continue;
    visited.add(item.id);
    const { row, button } = makeNavRow(item.name, item.sourceLibraryId ? 'libraries' : 'folder', totals.get(`folder:${item.id}`), !smart.active && collectionId === item.id,
      () => selectView('collection', item.id));
    row.classList.add('collection-row');
    if (!item.sourceLibraryId && /^[a-f\d]{6}$/i.test(item.color ?? '') && item.color.toUpperCase() !== '46786B') {
      button.querySelector('svg').style.color = `#${item.color}`;
    }
    button.dataset.collectionId = item.id;
    button.title = collectionFullPath(item);
    row.dataset.collectionSortId = item.id;
    row.dataset.collectionSortLevel = depth;
    const indent = Math.min(depth, 6);
    const hasChildren = children.has(item.id);
    const open = openedCollections.has(item.id);
    const toggle = hasChildren ? makeButton('', open ? 'chevronDown' : 'chevronRight', 'collection-toggle', () => {
      changeCollectionBranch(row, item, !openedCollections.has(item.id));
    }) : node('span', 'collection-toggle');
    if (hasChildren) {
      toggle.dataset.toggleCollection = item.id;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', `${open ? '折叠' : '展开'} ${item.name}`);
    }
    row.prepend(...Array.from({ length: indent }, () => node('span', 'tree-indent')), toggle);
    const origin = item.id.split(':')[0];
    if (item.sourceLibraryId) labelImportDestination(row, item.sourceLibraryId, item.name);
    else labelImportDestination(row, origin, item.name, item.id.slice(origin.length + 1));
    const canEdit = !item.sourceLibraryId && writable.has(origin);
    const canReparent = canEdit && canOrganizeFromMenu(origin);
    if (orderable || canReparent) {
      const handle = makeButton('', 'grip', 'icon-button collection-order-handle', event => showCollectionMenu(origin, item, event.currentTarget));
      handle.setAttribute('aria-label', `移动或排序集合 ${item.name}`);
      handle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown Home End');
      handle.title = canReparent ? '拖到行上方或下方调整顺序，拖到行中间移入子集合' : '拖到行上方或下方调整顺序';
      row.append(handle);
    }
    if (canEdit) {
      bindCollectionDrop(row, item, origin);
    }
    const more = makeButton('', 'more', 'icon-button collection-menu-button', event => showCollectionMenu(origin, item, event.currentTarget));
    more.title = `集合操作 ${item.name}`;
    more.setAttribute('aria-label', more.title);
    more.setAttribute('aria-haspopup', 'menu');
    row.append(more);
    row.addEventListener('contextmenu', event => {
      event.preventDefault();
      const position = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : null;
      showCollectionMenu(origin, item, button, position);
    });
    fragment.append(row);
    if (open) for (const child of collectionOrder.branches(children.get(item.id) || [], depth + 1)) todo.push(child);
  }
  return fragment;
}

function changeCollectionBranch(row, item, opening) {
  const tree = byId('collection-tree');
  if (row.parentElement !== tree || openedCollections.has(item.id) === opening) return;
  const level = Number(row.dataset.collectionSortLevel);
  const toggle = row.querySelector('button.collection-toggle');
  if (!toggle) return;
  const limit = tree.getBoundingClientRect();
  const moved = [];
  for (let next = row.nextElementSibling; next && moved.length < 36; next = next.nextElementSibling) {
    const rect = next.getBoundingClientRect();
    if (rect.top > limit.bottom) break;
    moved.push([next, rect.top]);
  }
  if (opening) {
    const skip = Array.from(tree.children, node => node.dataset.collectionSortId);
    const children = collectionBranch(item.id, level + 1, skip);
    const entering = Array.from(children.children).slice(0, 24);
    openedCollections.add(item.id);
    row.after(children);
    for (const child of entering) window.jcInteractions.enter(child);
  } else {
    openedCollections.delete(item.id);
    let next;
    while ((next = row.nextElementSibling) && Number(next.dataset.collectionSortLevel) > level) {
      if (next.contains(document.activeElement)) toggle.focus({ preventScroll: true });
      next.remove();
    }
  }
  toggle.setAttribute('aria-expanded', String(opening));
  toggle.setAttribute('aria-label', (opening ? '折叠 ' : '展开 ') + item.name);
  toggle.replaceChildren(glyph(opening ? 'chevronDown' : 'chevronRight'));
  window.jcInteractions.turn(toggle.firstElementChild, opening);
  window.jcInteractions.reflow(moved);
  rememberWorkspace();
}

function refreshNavigationCounts() {
  for (const row of byId('library-views').querySelectorAll('[data-section]')) {
    const count = row.querySelector('.navigation-number');
    const text = counts.format(navigationCount(row.dataset.section));
    if (count.textContent !== text) count.textContent = text;
  }
  for (const button of byId('collection-tree').querySelectorAll('[data-collection-id]')) {
    const count = button.querySelector('.navigation-number');
    const text = counts.format(totals.get(`folder:${button.dataset.collectionId}`) || 0);
    if (count.textContent !== text) count.textContent = text;
  }
}

function membershipIncludes(asset, folder, folders = directories) {
  const visited = new Set();
  for (const id of asset.collectionIds) {
    for (let current = id; folders.has(current) && !visited.has(current); current = folders.get(current).parentId) {
      if (current === folder) return true;
      visited.add(current);
    }
  }
  return false;
}

function insideView(asset, viewSection, folderId, folders, copies = libraryCopies) {
  if (!!asset.trashed !== (viewSection === 'trash')) return false;
  if (!asset.trashed && trashWrites.has(asset.id)) return false;
  if (viewSection === 'copies') return !!copies?.shared(asset, trashWrites);
  if (viewSection === 'stash') return stashOriginals.has(asset.id);
  if (viewSection === 'favorites') return favoriteWrites.get(asset.id)?.listed ?? asset.favorite;
  if (viewSection === 'unfiled') return !asset.collectionIds.some(id => folders.has(id));
  if (viewSection === 'untagged') return !asset.tags.length;
  if (viewSection === 'recent') return recentlyViewed.has(asset.id);
  if (viewSection !== 'collection') return true;
  const folder = folders.get(folderId);
  return folder?.sourceLibraryId ? asset.sourceLibraryId === folder.sourceLibraryId : membershipIncludes(asset, folderId, folders);
}

function smartCollectionCountScope(saved) {
  const entries = catalogEntries().filter(entry => saved.scopeId === null || entry.libraryId === saved.scopeId);
  if (!entries.length || entries.reduce((total, entry) => total + entry.library.assets.length, 0) > 10000) return null;
  const catalog = buildBrowseCatalog(entries, saved.scopeId);
  const folders = new Map(catalog.collections.map(item => [item.id, item]));
  if (saved.section === 'collection' && !folders.has(saved.collectionId)) return null;
  const copies = saved.scopeId === null && entries.length > 1 && !['collection','trash','stash'].includes(saved.section)
    ? window.JianCangLibraryCopies.create(catalog.assets, state.libraries, archivePlan) : null;
  const assets = catalog.assets.filter(asset => insideView(asset, saved.section, saved.collectionId, folders, copies));
  return matches => copies ? copies.project(assets, { matches }).length
    : matches ? assets.filter(matches).length : assets.length;
}

function visualScopeAssets() {
  return browseCatalog?.assets.filter(asset => !asset.trashed && insideView(asset, section, collectionId, directories)) || [];
}

// Projected arrays are replaced when any catalog or local overlay changes.
// Retain a single ordering, never a filtered result (OCR and tags can change independently).
let browseOrder = null;
function browseComparator(sort) {
  const byDate = (a, b) => (b.importedAt || '').localeCompare(a.importedAt || '');
  const byName = (a, b) => collator.compare(a.name, b.name);
  let primary = byDate;
  if (sort === 'name') primary = byName;
  else if (sort === 'format') primary = (a, b) =>
    collator.compare(a.extension || labels[a.kind] || '', b.extension || labels[b.kind] || '');
  else if (sort === 'dimensions') primary = (a, b) => imageArea(b) - imageArea(a);
  else if (sort === 'rating') primary = (a, b) => (b.rating || 0) - (a.rating || 0);
  else if (sort === 'size') primary = (a, b) => (b.byteCount || 0) - (a.byteCount || 0);
  else if (sort === 'recent' && section === 'recent') primary = (a, b) => recentlyViewed.get(b.id) - recentlyViewed.get(a.id);
  const onTie = sort === 'name' ? byDate : sort === 'rating' ? (a, b) => byDate(a, b) || byName(a, b) : byName;
  const direction = reverseSort ? -1 : 1;
  return (a, b) => direction * primary(a, b) || onTie(a, b);
}

function groupedView() {
  return libraryCopies && !importFocus && section !== 'trash' && section !== 'collection' && section !== 'stash';
}

function browseAssets({ withoutSearch = false } = {}) {
  const type = assetFilters.kind;
  const matchesSearch = !withoutSearch && assetSearch.matcher();
  const matchesSmart = smart.matcher();
  const comparison = !withoutSearch && visual.comparison;
  const sort = sortSelect.value;
  const assets = browseCatalog.assets;
  // Only the recent-view section uses live timestamps for this sort.
  const reusable = !comparison && !(sort === 'recent' && section === 'recent');
  if (browseOrder && browseOrder.source !== assets) {
    // Notes, tags and favourites can change membership, but never the order.
    // Transfer only the unfiltered order, and only if tie order and every
    // sort input are unchanged. Resolve every row against the fresh catalog.
    const prior = browseOrder;
    const stable = reusable && prior.sort === sort && prior.reverse === reverseSort &&
      assets.length === prior.source.length && assets.every((a,i) => {
        const b = prior.source[i];
        return a.id === b.id && a.name === b.name && a.importedAt === b.importedAt &&
          a.kind === b.kind && a.extension === b.extension && a.rating === b.rating &&
          a.width === b.width && a.height === b.height && a.byteCount === b.byteCount;
      });
    browseOrder = stable ? { ...prior, source:assets, ordered:prior.ordered.map(a=>assetById.get(a.id)) } : null;
  }
  const cached = reusable && browseOrder?.source === assets && browseOrder.sort === sort &&
    browseOrder.reverse === reverseSort;
  // Ordered rank maps already use stable IDs, including a refined result.
  // Resolve only those IDs against the current catalog, never old snapshots.
  const source = comparison ? Array.from(comparison.ranks.keys(), id => assetById.get(id))
    : section === 'stash' ? Array.from(stashOriginals, id => assetById.get(id))
    : cached ? browseOrder.ordered : assets;
  const candidates = source.filter(asset => {
    if (!asset) return false;
    if (!insideView(asset, section, collectionId, directories) || (!withoutSearch && !visual.matches(asset))) return false;
    if (matchesSmart && !matchesSmart(asset)) return false;
    const kind = asset.extension === 'livp' ? 'image' : asset.kind;
    if (type !== 'all' && kind !== type) return false;
    if (!assetFilters.matches(asset)) return false;
    return true;
  });
  if (!withoutSearch) pdfTextIndex.update(candidates, assetSearch.pdfTerms());
  const matching = groupedView() ? libraryCopies.project(candidates, {
    matches: matchesSearch, aliases: withoutSearch ? null : visibleCopyIds, excluded: trashWrites,
    // Keep a pending batch on its explicitly selected physical copies.
    selected: batchMode ? batchIds : viewer?.selection?.ids,
  }) : !matchesSearch ? candidates : candidates.filter(matchesSearch);
  if (comparison || section === 'stash' || cached) return matching;
  const compare = browseComparator(sort);
  if (reusable && assets.length && matching.length * 2 >= assets.length) {
    // A broad view often omits trash. Cache the complete order, then project
    // the visible subset; never reuse that subset for another collection.
    const ordered = assets.slice().sort(compare);
    browseOrder = { source: assets, sort, reverse: reverseSort, ordered };
    if (matching.length === assets.length) return ordered.slice();
    const visible = new Set(matching);
    return ordered.filter(item => visible.has(item));
  }
  return matching.sort(compare);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const suffixes = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unit = 0;
  while (bytes >= 1024 && unit < suffixes.length - 1) { bytes /= 1024; unit += 1; }
  return `${bytes.toFixed(unit > 0 && bytes < 10 ? 1 : 0)} ${suffixes[unit]}`;
}

function formatDate(iso) {
  const date = new Date(iso);
  return iso && !Number.isNaN(date.getTime()) ? dateFormat.format(date) : '';
}

function formatDuration(value) {
  if (!Number.isFinite(value) || value < 0) return '';
  const seconds = Math.floor(value);
  const minutes = Math.floor(seconds / 60);
  const tail = `${minutes % 60}`.padStart(2, '0') + ':' + `${seconds % 60}`.padStart(2, '0');
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${tail}` : tail;
}

function kindIcon(kind) { return Object.hasOwn(icons, kind) ? kind : 'document'; }

function mediaRatio(width, height) {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? width / height : null;
}

function loadImageSources(image, locations, { loaded, failed, decoded = false } = {}) {
  const sources = [...new Set(locations.filter(Boolean))];
  if (window.jiancangTauriPlatform) image.crossOrigin = 'anonymous';
  let index = 0;
  function retry() {
    index += 1;
    if (index < sources.length) image.src = sources[index];
    else {
      image.removeEventListener('load', success);
      image.removeEventListener('error', retry);
      failed?.();
    }
  }
  function finish() {
    image.removeEventListener('load', success);
    image.removeEventListener('error', retry);
    loaded?.(image);
  }
  function success() {
    if (decoded) {
      const src = image.src;
      void image.decode().then(() => { if (image.src === src) finish(); }, () => { if (image.src === src) retry(); });
    } else finish();
  }
  image.addEventListener('load', success);
  image.addEventListener('error', retry);
  image.src = sources[0];
}

function loadThumbnail(image, asset, canUseOriginal, handlers) {
  if (asset.importing) {
    loadImageSources(image, [asset.previewURL], handlers);
    return;
  }
  loadImageSources(image, [assetURL('thumbnail', asset), canUseOriginal && assetURL('original', asset)], handlers);
}

function scheduleCardPosters() {
  if (cardPosterPumpScheduled || !queuedCardPosters.size || activeCardPosters >= maximumActiveCardPosters) return;
  cardPosterPumpScheduled = true;
  requestAnimationFrame(() => {
    // A same-frame scroll or layout change may have moved a queued card.
    continuous.refreshVisibility();
    while (activeCardPosters < maximumActiveCardPosters && queuedCardPosters.size) {
      const request = queuedCardPosters.values().next().value;
      queuedCardPosters.delete(request);
      activeCardPosters++;
      void request().finally(() => {
        activeCardPosters--;
        scheduleCardPosters();
      });
    }
    cardPosterPumpScheduled = false;
  });
}

function mountVideoCardPoster(image, asset, button, visible, loaded) {
  const url = asset.importing ? asset.previewURL : assetURL('thumbnail', asset);
  const fetchThumbnail = window.jiancangTauriPlatform.fetchThumbnail;
  let active;
  let objectURL;
  let retryTimer;
  let retries = 0;
  let settled = false;

  function releaseURL() {
    if (!objectURL) return;
    URL.revokeObjectURL(objectURL);
    objectURL = undefined;
  }

  function fail() {
    settled = true;
    releaseURL();
    image.remove();
  }

  function enqueue() {
    if (settled || active || !poster.visible) return;
    queuedCardPosters.add(requestPoster);
    scheduleCardPosters();
  }

  async function requestPoster() {
    if (settled || active || !poster.visible || !button.isConnected) return;
    const request = new AbortController();
    active = request;
    try {
      const response = await fetchThumbnail(url, { priority: 'viewport', signal: request.signal });
      if (request.signal.aborted) return;
      if (response.status === 429) {
        if (retries < 2) retryTimer = setTimeout(enqueue, 180 * ++retries);
        return;
      }
      if (!response.ok) { fail(); return; }
      const blob = await response.blob();
      if (request.signal.aborted) return;
      if (!blob.size || !blob.type.startsWith('image/')) { fail(); return; }
      settled = true;
      objectURL = URL.createObjectURL(blob);
      image.src = objectURL;
    } catch {
      if (!request.signal.aborted) fail();
    } finally {
      if (active === request) active = undefined;
    }
  }

  const poster = {
    visible: false,
    setVisible(next) {
      if (poster.visible === next) return;
      poster.visible = next;
      if (next) {
        retries = 0;
        enqueue();
      } else {
        clearTimeout(retryTimer);
        queuedCardPosters.delete(requestPoster);
        active?.abort();
        active = undefined;
      }
    },
    dispose() {
      poster.setVisible(false);
      releaseURL();
      if (cardVideoPosters.get(button) === poster) cardVideoPosters.delete(button);
    },
  };
  image.addEventListener('load', loaded, { once: true });
  image.addEventListener('error', fail, { once: true });
  cardVideoPosters.set(button, poster);
  poster.setVisible(visible);
}

function mountCardThumbnail(picture, asset, button) {
  const priorPoster = cardVideoPosters.get(button);
  const visible = priorPoster?.visible ?? false;
  priorPoster?.dispose();
  picture.querySelector('img')?.remove();
  const thumbnail = node('img');
  const waveform = asset.kind === 'audio' && Boolean(window.jiancangTauriPlatform);
  if (waveform) {
    picture.classList.remove('audio-waveform-ready');
    thumbnail.classList.add('audio-waveform');
  }
  thumbnail.alt = '';
  thumbnail.loading = 'lazy';
  thumbnail.decoding = 'async';
  thumbnail.draggable = false;
  const loaded = () => {
    if (waveform) picture.classList.add('audio-waveform-ready');
    else if (thumbnail.parentElement === picture) window.jcInteractions.thumbnail(button, thumbnail);
    if (!button.isConnected || mediaRatio(asset.width, asset.height)) return;
    const ratio = mediaRatio(thumbnail.naturalWidth, thumbnail.naturalHeight);
    if (ratio) continuous.setRatio(asset.id, ratio, asset);
  };
  if (asset.kind === 'video' && window.jiancangTauriPlatform?.fetchThumbnail) {
    thumbnail.loading = 'eager';
    mountVideoCardPoster(thumbnail, asset, button, visible, loaded);
  } else {
    loadThumbnail(thumbnail, asset, asset.available && (asset.kind === 'image' || asset.extension === 'livp'),
      { loaded, failed: () => thumbnail.remove() });
  }
  picture.append(thumbnail);
}

function assetLocations(asset) {
  return groupedView() ? libraryCopies.locations(asset).filter(item => !trashWrites.has(item.id)) : [];
}

function assetOrigin(asset) {
  const copies = assetLocations(asset);
  if (copies.length < 2) return asset.sourceName;
  const labels = new Set(copies.map(item => item.label));
  return labels.size === copies.length ? [...labels].join(' + ') : copies[0].label + ' · ' + copies.length + ' 个位置';
}

function cardKey(asset, isList) {
  if (asset.importing) return JSON.stringify([asset.name, asset.sourceName, asset.extension]);
  return JSON.stringify([asset.name, assetOrigin(asset), assetPreviewRevision(asset), asset.trashed, writableAsset(asset), photoStacks.badges.get(asset.id),
    isList ? [asset.importedAt, asset.rating] : scopeId === null && catalogEntries().length > 1]);
}

function updateCard(button, asset) {
  const detail = button.querySelector('.asset-info, .asset-list-detail');
  if (detail) {
    const reason = searchInput.value.trim() && assetSearch.excerpt(asset);
    let line = detail.parentElement.querySelector('.asset-match-reason');
    if (reason) {
      if (!line) {
        line = node('span', 'asset-match-reason');
        detail.after(line);
      }
      const label = reason.label + ' · ' + reason.before;
      line.replaceChildren(label, node('mark', '', reason.hit), reason.after);
      line.title = line.textContent;
      detail.hidden = true;
    } else if (line) {
      line.remove();
      detail.hidden = false;
    }
  }
  const picture = button.querySelector('.asset-picture');
  const score=visual.comparison?.scores?.get(asset.id);
  let match=picture?.querySelector('.visual-percent');
  if(score && picture){
    if(!match){match=node('span','visual-percent');picture.append(match);}
    const reason=visual.comparison.reasons?.get(asset.id);
    const label=reason || (score===1 ? '相同内容' : visual.comparison.mode==='strict' ? '近似副本' : '配色与明暗布局');
    match.textContent=reason || Math.round(score*100)+'%';
    match.title=label;
    match.setAttribute('aria-label',label);
    picture.title=reason ? '匹配依据 · '+label : label+' · '+match.textContent;
  }else if(match){
    picture.removeAttribute('title');
    match.remove();
  }
  const count = photoStacks.badges.get(asset.id);
  let stack = picture?.querySelector('.post-stack-count');
  if (picture && count && !stack) {
    stack = node('span', 'post-stack-count');
    stack.addEventListener('pointerdown', event => event.stopPropagation());
    stack.addEventListener('dblclick', event => event.stopPropagation());
    stack.addEventListener('click', event => {
      event.stopPropagation();
      if (!batchMode) changeStack(asset.id, 'stack-toggle');
    });
    picture.append(stack);
  }
  if (!count) stack?.remove();
  else if (stack) {
    stack.textContent = (count > 0 ? '▸ ' : '▾ ') + Math.abs(count);
    stack.title = count > 0 ? '展开这组' : '收起这组';
    stack.setAttribute('aria-label', stack.title + '，' + Math.abs(count) + ' 份素材');
  }
  if(!picture)return;
  if (!button.classList.contains('asset-list-row')) pickingTray.card(picture, asset);
  const active=favoriteValue(asset),editable=writableAsset(asset)&&!asset.trashed;
  let favorite=picture.querySelector('.asset-favorite');
  if(!active&&!editable){favorite?.remove();return;}
  if(!favorite) {
    favorite=node('span','asset-favorite');
    favorite.append(glyph('heart'));
    for(const type of ['pointerdown','dblclick','click'])favorite.addEventListener(type,event=>{
      event.stopPropagation();
      const item=assetById.get(asset.id);
      if(type==='click' && item && !batchMode)void toggleFavoriteAsset(item);
    });
    picture.append(favorite);
  }
  const wasMarked = favorite.hasAttribute('aria-label') && !favorite.classList.contains('unmarked');
  if (favorite.hasAttribute('aria-label') && wasMarked !== active) window.jcInteractions.acknowledge(favorite,active);
  favorite.classList.toggle('unmarked',!active);
  favorite.title=active?'取消收藏':'收藏';
  favorite.setAttribute('aria-label',favorite.title);
}

function makeCard(asset, isList) {
  if (asset.importing) {
    const card = node('span', isList ? 'asset-card asset-list-row asset-importing' : 'asset-card asset-importing');
    const picture = node('span', 'asset-picture');
    const frame = node('span', 'asset-frame');
    picture.dataset.kind = asset.kind;
    picture.append(glyph(kindIcon(asset.kind)));
    if (asset.previewURL) mountCardThumbnail(picture, asset, card);
    if (!isList && (asset.kind !== 'image' || asset.extension === 'livp')) {
      picture.append(node('span', 'asset-filetype', asset.extension === 'livp' ? 'LIVE' :
        (asset.extension || labels[asset.kind] || '文件').toUpperCase()));
    }
    frame.append(picture);
    if (isList) appendAssetListCells(card, frame, asset);
    else {
      const caption = node('span', 'asset-caption');
      caption.append(node('span', 'asset-name', asset.name));
      if (scopeId === null && catalogEntries().length > 1) caption.append(node('span', 'asset-info', asset.sourceName));
      card.append(frame, caption);
    }
    card.setAttribute('role', 'img');
    card.setAttribute('aria-label', `${asset.name}，导入中`);
    card.title = asset.name;
    return card;
  }
  const button = makeButton('', null, isList ? 'asset-card asset-list-row' : 'asset-card', event => {
    const current = assetById.get(asset.id);
    // The first click of a double-click normally collapses a multi-selection.
    // Capture it only for this click sequence, without delaying ordinary clicks.
    if (event.detail === 1) {
      const multiple = batchMode && batchIds.has(asset.id) && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      previewClick = multiple ? { id:asset.id, selection:previewSelection() } : null;
      clearTimeout(previewClickTimer);
      if (multiple) previewClickTimer = setTimeout(() => { previewClick = null; }, 1600);
    }
    if (current) chooseCard(current, button, event);
  });
  button.dataset.assetId = asset.id;
  button.setAttribute('aria-pressed', String(asset.id === selectedId));
  button.setAttribute('aria-label', asset.name || '未命名素材');
  const canOrganize = !asset.trashed && writableAsset(asset);
  button.title = [asset.name, asset.available && '直接拖到其他应用。',
    canOrganize && (asset.available ? '从文件夹图标拖到左侧集合。' : '拖到左侧集合整理。')].filter(Boolean).join('\n');
  const picture = node('span', 'asset-picture');
  const frame = node('span', 'asset-frame');
  frame.append(picture);
  const isLivePhoto = asset.extension === 'livp';
  const kind = isLivePhoto ? 'image' : asset.kind;
  picture.dataset.kind = kind;
  picture.append(glyph(kindIcon(kind)));
  if (kind === 'image' || asset.thumbnailAvailable) mountCardThumbnail(picture, asset, button);
  if (kind === 'audio' && asset.available && window.jiancangTauriPlatform) {
    audioCardPreview.attach(button, picture, assetURL('original', asset, { playback: true }));
  }
  if (!isList && (isLivePhoto || kind !== 'image' || !asset.available)) {
    picture.append(node('span', 'asset-filetype', isLivePhoto ? 'LIVE' : (asset.extension || labels[kind] || '文件').toUpperCase()));
  }
  let collectionGrip;
  if (canOrganize && asset.available) {
    collectionGrip = node('span', 'asset-collection-grip');
    collectionGrip.title = '拖到左侧集合';
    collectionGrip.append(glyph('folder'));
    picture.append(collectionGrip);
  }
  if (isList) appendAssetListCells(button, frame, asset);
  else {
    const caption = node('span', 'asset-caption');
    const title = asset.name || '未命名素材';
    const duration = kind === 'audio' ? formatDuration(asset.duration) : '';
    const detail = asset.available ? duration || (asset.width > 0 && asset.height > 0
      ? `${asset.width} × ${asset.height}` : formatBytes(asset.byteCount)) : '原件尚未到齐';
    const captionDetail = scopeId === null && catalogEntries().length > 1
      ? [assetOrigin(asset), detail].filter(Boolean).join(' · ') : detail;
    caption.append(node('span', 'asset-name', title), node('span', 'asset-info', captionDetail));
    button.append(frame, caption);
  }
  updateCard(button, asset);
  bindAssetDrag(button, asset, { toCollection: true, collectionGrip });
  button.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (batchMode && batchIds.has(asset.id)) {
      const position = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : null;
      showBatchMenu(button, position);
      return;
    }
    selectAsset(asset.id, button);
    const current = assetById.get(asset.id);
    if (current) void showAssetMenu(current, button, null, event);
  });
  button.addEventListener('dblclick', () => {
    const current = assetById.get(asset.id);
    if (!batchMode && current) {
      if (photoStacks.badges.get(asset.id) > 0) changeStack(asset.id, 'stack-toggle');
      else openViewer(current, button, previewClick?.id === current.id ? previewClick.selection : null);
    }
    previewClick = null;
  });
  return button;
}

function imageArea(asset) { return asset.width > 0 && asset.height > 0 ? asset.width * asset.height : 0; }

function appendAssetListCells(button, frame, asset) {
  const title = asset.name || '未命名素材';
  const format = asset.extension?.toUpperCase() || labels[asset.kind] || '文件';
  const dimensions = imageArea(asset) ? `${asset.width} × ${asset.height}` : '';
  const size = formatBytes(asset.byteCount);
  const date = Date.parse(asset.importedAt);
  const added = Number.isFinite(date) ? listDateFormat.format(date) : '';
  const rating = asset.rating > 0 ? `${asset.rating} 星` : '';
  const source = assetOrigin(asset) || '';
  const status = !asset.available && !asset.importing ? '原件尚未到齐' : '';
  const name = node('span', 'asset-list-name');
  const description = node('span', 'asset-list-description');
  const detail = node('span', 'asset-list-detail');
  const compact = [dimensions, rating].filter(Boolean).join(' · ');
  detail.append(node('span', 'asset-list-origin', [source, status].filter(Boolean).join(' · ')));
  if (compact) detail.append(node('span', 'asset-list-compact', compact));
  description.append(node('span', 'asset-name', title), detail);
  name.append(frame, description);

  const cells = [['format', format], ['dimensions', dimensions], ['size', size], ['rating', rating], ['date', added]];
  button.append(name, ...cells.map(([column, content]) => {
    const value = node('span', 'asset-list-value', content || '—');
    value.dataset.listColumn = column;
    value.setAttribute('aria-hidden', 'true');
    if (content) value.title = content;
    return value;
  }));
  button.setAttribute('aria-label', [title, format, dimensions, size, rating, added, source, status].filter(Boolean).join('，'));
  button.addEventListener('keydown', event => {
    const paging = ['Home', 'End', 'PageUp', 'PageDown'].includes(event.key);
    const extending = event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(event.key);
    if (!paging && !extending) return;
    const id = continuous.neighbor(asset.id, event.key);
    if (!id) return;
    event.stopPropagation();
    event.preventDefault();
    if (id === asset.id) return;
    const next = continuous.focus(id);
    if (event.shiftKey) selectAssetRange(id, asset.id, event.ctrlKey || event.metaKey);
    else selectAsset(id, next);
  });
}

function listSortKey(key) { return key === 'date' && section !== 'recent' ? 'recent' : key; }

function updateAssetListControls() {
  const comparison = !!visual.comparison;
  sortSelect.querySelector('option[value="date"]').hidden = section !== 'recent' && sortSelect.value !== 'date';
  for (const column of listHeader.children) {
    const key = column.dataset.listSort;
    const active = !comparison && (listSortKey(key) === sortSelect.value || key === 'date' && sortSelect.value === 'date');
    const ascending = ['format', 'name'].includes(key) !== reverseSort;
    const hint = ['name', 'format'].includes(key) ? ascending ? '正序' : '倒序' :
      key === 'date' ? ascending ? '由旧到新' : '由新到旧' : ascending ? '由小到大' : '由大到小';
    column.dataset.direction = active ? ascending ? 'ascending' : 'descending' : '';
    column.disabled = comparison;
    column.setAttribute('aria-pressed', String(active));
    column.setAttribute('aria-label', active ? `按${column.textContent}排序，当前${hint}` : `按${column.textContent}排序`);
    column.title = comparison ? '当前按相似度排列' : column.getAttribute('aria-label');
  }
}

function galleryTitle() {
  const title = byId('gallery-title');
  const breadcrumbs = byId('collection-parents');
  const parentNames = [];
  const visited = new Set();
  const folder = directories.get(collectionId);
  for (let parent = folder?.parentId; directories.has(parent) && !visited.has(parent); parent = directories.get(parent).parentId) {
    visited.add(parent);
    parentNames.push(directories.get(parent).name);
  }
  breadcrumbs.hidden = parentNames.length === 0;
  breadcrumbs.textContent = parentNames.reverse().join(' / ');
  title.textContent = importFocus ? '本次新增' : visual.comparison ? '相似图片'
    : smart.active?.name || folder?.name || sections.find(view => view.id === section)?.title || '全部素材';
  title.title = [breadcrumbs.textContent, title.textContent].filter(Boolean).join(' / ');
  if (!importFocus) desktopWorkspace?.rename(title.textContent);
}

function updatePositions(positions, rows, previous) {
  // Retain the index on metadata-only revisions. Comparing adjacent array
  // entries avoids doing a map lookup for every item in a large library.
  if (positions.size === rows.length && previous.length === rows.length &&
      (rows === previous || rows.every((row, i) => previous[i].id === row.id))) return;
  positions.clear();
  rows.forEach((row, index) => positions.set(row.id, index));
}

function renderGallery({ animate = true, preserveViewport = false, animateStacks = false, stackAnchor } = {}) {
  if (pendingIndexFrame) cancelAnimationFrame(pendingIndexFrame);
  pendingIndexFrame = 0;
  scheduleSessionSave();
  if (!browseCatalog) return;
  if (!importFocus && !searchOrigin && searchInput.value.trim()) captureSearchOrigin();
  cancelMarquee();
  galleryTitle();
  byId('sort-select').querySelector('option[value="recent"]').textContent = section === 'recent' ? '最近查看' : '最近添加';
  // Switching grouping off clears its projection. Capture those covers first.
  let stackCovers = animateStacks && !photoStacks.enabled ? photoStacks.memberCovers() : null;
  const previousRows = visibleAssets;
  const previousPrimary = viewer?.entryId ?? selectedId;
  const previousIndex = previousPrimary && visiblePositions.get(previousPrimary);
  // If a whole library was detached, the new catalog may have no duplicate
  // groups at all. Keep only known former peers of the open selection.
  const detached = new Map();
  if (scopeId === null && !batchMode && !viewer?.selection && visibleCopyIds.size) {
    for (const id of new Set([selectedId, viewer?.entryId, viewer?.assetId])) {
      if (!id || assetById.has(id)) continue;
      for (const [peer, displayed] of visibleCopyIds) {
        if (displayed === id && assetById.has(peer)) { detached.set(id, peer); break; }
      }
    }
  }
  visibleCopyIds.clear();
  visibleAssets = importFocus
    ? photoStacks.project(importFocus.keys.map(id => assetById.get(id)).filter(asset => asset && !asset.trashed), true)
    : photoStacks.project(browseAssets(), section === 'trash' || section === 'copies' || !!visual.comparison);
  if (animateStacks && photoStacks.enabled) stackCovers = photoStacks.memberCovers();
  updatePositions(visiblePositions, visibleAssets, previousRows);
  // A new catalog or completed download may change which original is shown.
  // Follow the same content for viewing; keep batch writes on their real IDs.
  if (!batchMode && !viewer?.selection && (visibleCopyIds.size || detached.size)) {
    const displayed = id => visibleCopyIds.get(detached.get(id) ?? id) ?? detached.get(id) ?? id;
    selectedId = displayed(selectedId);
    if (viewer && !viewerRemoval) {
      viewer.entryId = displayed(viewer.entryId);
      viewer.assetId = displayed(viewer.assetId);
    }
  }
  if (batchMode) {
    const remaining = new Set([...batchIds].filter(id => visiblePositions.has(id)));
    storeAssetSelection(remaining, remaining.has(selectedId) ? selectedId :
      remaining.size && nearestSurvivor(previousRows, previousIndex, visiblePositions, remaining));
    if (!visiblePositions.has(batchAnchor)) batchAnchor = selectedId;
  }
  const previousPreview = previewableAssets;
  previewableAssets = visibleAssets.filter(canPreview);
  updatePositions(previewIndices, previewableAssets, previousPreview);
  let returnAfterRender = false;
  if (viewer && !visiblePositions.has(viewer.entryId)) {
    const retained = viewer.selection?.ids;
    const candidate = retained?.size && nearestSurvivor(previousRows, previousIndex, visiblePositions, retained);
    viewer.entryId = candidate || nearestSurvivor(previousRows, previousIndex, visiblePositions);
    viewer.changedAnchor = true;
    selectedId = viewer.entryId;
  }
  if (viewer && !previewIndices.has(viewer.assetId)) {
    if (viewerRemoval?.id === viewer.assetId) {
      const replacementIndex = Math.min(viewerRemoval.index, previewableAssets.length - 1);
      const next = previewableAssets[replacementIndex];
      const direction = replacementIndex < viewerRemoval.index ? -1 : 1;
      viewerRemoval = null;
      animate = false;
      if (next) {
        prepareViewerPageMotion(direction);
        viewer.assetId = next.id;
        if (!viewer.selection) viewer.entryId = selectedId = next.id;
        viewer.changedAnchor = true;
        rememberView(next);
      } else returnAfterRender = true;
    } else returnAfterRender = true;
  }
  if (selectedId && !visiblePositions.has(selectedId)) selectedId = null;
  renderGalleryGrid({ animate, preserveViewport, stackCovers, stackAnchor });
  if (returnAfterRender) closeViewer({ immediate: true });
  updateAssetListControls();
  updateBatchActions();
  const inStash = section === 'stash';
  byId('clear-selection-stash').hidden = !inStash || !selectionStash.size;
  byId('save-smart-collection').disabled = inStash;
  renderInspector();
  if (viewer) {
    if (preserveViewport) viewer.scrollTop = scrollingGallery.scrollTop;
    updateViewer();
  }
}

function updateImportCount(counter, pending) {
  const existing = counter.querySelector('.pending-import');
  if (!pending) { existing?.remove(); return; }
  const status = existing || node('span', 'pending-import');
  status.textContent = ' · ' + counts.format(pending) + ' 份导入中';
  if (!existing) counter.append(status);
}

function scheduleImportPreviews() {
  if (importPreviewFrame) return;
  importPreviewFrame = requestAnimationFrame(() => {
    importPreviewFrame = 0;
    renderGalleryGrid({ importsOnly: true, preserveViewport: true });
  });
}

function renderGalleryGrid({ animate = false, preserveViewport = false, importsOnly = false, stackCovers, stackAnchor } = {}) {
  if (importPreviewFrame) {
    cancelAnimationFrame(importPreviewFrame);
    importPreviewFrame = 0;
  }
  if (!browseCatalog) return;
  const importing = intake.previewItems();
  // Pending drops have no reliable aspect ratio or final sort position. Keep
  // them out of masonry until the catalog publishes the actual asset once.
  if (importsOnly && importing.length === visibleImports.length) return;
  visibleImports = importing;
  if (importsOnly) {
    updateImportCount(byId('gallery-count'), importing.length);
    return;
  }
  const presented = visibleAssets;
  const layout = galleryLayout();
  syncGalleryLayout(layout);
  continuous.render(presented, { ...projectedLayout(layout), selectedId, batchIds: batchMode ? batchIds : null, animate, preserveViewport, stackCovers, stackAnchor });
  const inStash = section === 'stash';
  const unavailable = inStash ? [...selectionStash].filter(id => {
    const asset = resolvePick(id);
    return !asset || asset.trashed || trashWrites.has(id);
  }).length : 0;
  const unavailableText = unavailable ? ` · ${counts.format(unavailable)} 项暂不可用` : '';
  const retentionText = section === 'trash' && state.libraries.some(entry =>
    entry.kind === 'local' && (scopeId === null || scopeId === entry.id)) ? ' · 本地库保留 30 天' : '';
  const { completed, total, skipped } = pdfTextIndex.progress();
  const pdfStatus = total > completed ? ` · 搜索 PDF 正文 ${counts.format(completed)}/${counts.format(total)}`
    : skipped ? ` · ${counts.format(skipped)} 份 PDF 未完整读取正文` : '';
  const counter=byId('gallery-count');
  counter.textContent = `${counts.format(presented.length)} 份${unavailableText}${retentionText}${pdfStatus}`;
  counter.removeAttribute('title');
  if (!importFocus && section === 'copies' && visibleCopyIds.size) {
    counter.append(' · ' + counts.format(visibleCopyIds.size) + ' 个位置');
    counter.title = '每份素材只显示一次，可在详情的「更多信息」中查看所有位置。';
  }
  const comparison=!importFocus && visual.comparison;
  if(comparison){
    const remaining=(comparison.unanalyzed || 0)+(comparison.awaiting || 0);
    const scope=counts.format(comparison.scopeCount || 0);
    counter.title='检索范围 '+scope+' 张 · 参考原图不重复列出 · 按匹配度展开所有命中';
    if(!comparison.pending && presented.length<5) counter.append(' · 范围 '+scope+' 张');
    if(remaining) counter.append(' · '+counts.format(remaining)+' 张待分析');
  } else if(!importFocus && (searchInput.value.trim() || visual.active)){
    let hidden=0;
    for(const size of photoStacks.badges.values())if(size>1)hidden+=size-1;
    if(hidden){
      const expand=makeButton('展开 '+counts.format(hidden)+' 份同组命中',null,'text-button',()=>{
        photoStacks.expandHits();
        renderGallery({animateStacks:true,preserveViewport:true});
      });
      counter.append(' · ',expand);
    }
  }
  updateImportCount(counter, importing.length);
  renderEmptyResults(presented.length === 0);
}

function renderEmptyResults(empty) {
  const element = byId('empty-results');
  element.hidden = !empty;
  if (!empty) return;
  if (importFocus) {
    element.replaceChildren(glyph('tray'), node('h2', '', '本批新增素材已移除或暂不可用'));
    return;
  }
  const filtered = searchInput.value.trim().length > 0 || assetFilters.activeCount > 0 || visual.active;
  const progress = pdfTextIndex.progress();
  const comparison = visual.comparison;
  const searchingPdf = !comparison && progress.total > progress.completed;
  const title = comparison?.pending ? '正在查找相似图片…' : comparison?.issue ? '这次查找未完成' :
    comparison ? '没有其他匹配的图片' : searchingPdf ? '正在搜索 PDF 正文…' : filtered ? '没有匹配的素材' :
    section === 'stash' ? selectionStash.size ? '暂存素材暂不可用' : '暂存选片为空' :
    section === 'copies' ? '暂未找到存放在多个库的相同素材' :
      section === 'recent' ? '还没有查看记录' : section === 'untagged' ? '没有未标注素材' : '这里还没有素材';
  element.replaceChildren(glyph(filtered ? 'search' : 'tray'), node('h2', '', title));
  if (comparison?.pending) return;
  const explanation = comparison && (comparison.issue ||
    (comparison.ranks.size ? '查找结果被其他条件排除或已移出当前范围。试试移除部分筛选。'
    : comparison.otherCount === 0 ? '当前范围内没有其他图片。可以换到更大的集合再找。'
    : comparison.unanalyzed ? '还有 ' + counts.format(comparison.unanalyzed) + ' 张图片缺少分析结果。请检查原件是否可用，再试一次。'
    : comparison.mode === 'strict' ? '没有找到近似副本。试试切换到「画面相似」。'
    : '当前范围内未找到相似画面。试试更换参考图或扩大范围。'));
  if (filtered && !searchingPdf) element.append(node('p', '', explanation ? explanation
    : visual.snapshot().color ? '试试降低颜色占比、放宽色差，或移除颜色条件。'
    : '试试其他关键词，或清除筛选。'), makeButton('清除筛选', null, 'outline-button', () => {
    assetSearch.restore('');
    assetFilters.reset({ notify: false });
    visual.restore({}, false);
    resetSearchGallery();
    searchInput.focus();
  }));
  if (!filtered && section === 'copies') {
    element.append(node('p', '', '仅统计已读取且内容一致的原件。'),
      makeButton('查看全部素材', null, 'outline-button', () => selectView('all')));
  }
  if (!filtered && section === 'stash' && !selectionStash.size) {
    element.append(node('p', '', '在素材右键菜单中选择「加入暂存选片」。'));
  }
  if (!filtered && (section === 'all' || section === 'collection') && localTarget()) {
    element.append(makeButton('导入素材', 'tray', 'outline-button', () => void intake.open()));
  }
}

function storeAssetSelection(ids, primary) {
  selectedId = ids.has(primary) ? primary : (ids.values().next().value ?? null);
  batchMode = ids.size > 1;
  batchIds.clear();
  if (batchMode) for (const id of ids) batchIds.add(id);
}

function currentSelectionIds() {
  return new Set(batchMode ? batchIds : selectedId ? [selectedId] : []);
}

function applyAssetSelection(ids, primary) {
  scheduleSessionSave();
  storeAssetSelection(ids, primary);
  continuous.setSelection(selectedId);
  continuous.setBatchSelection(batchMode ? batchIds : null);
  updateBatchActions();
  renderInspector();
}

function selectAsset(id, focusFrom) {
  if (id && id !== selectedId && focusFrom) window.jcInteractions.selectCard(focusFrom);
  if (focusFrom && id) browseHandoff.remember(assetById.get(id));
  if (focusFrom) restoreFocus = id;
  batchAnchor = id;
  applyAssetSelection(new Set(id ? [id] : []), id);
  if (id) desktopWorkspace?.follow(assetById.get(id));
}

function chooseCard(asset, button, event) {
  const additive = event.ctrlKey || event.metaKey;
  if (event.shiftKey) selectAssetRange(asset.id, selectedId, additive);
  else if (additive) toggleBatchItem(asset.id);
  else selectAsset(asset.id, button);
}

function endBatchSelection() {
  if (batchMode) selectAsset(null);
}

function selectAssetRange(id, from, additive) {
  const anchor = batchAnchor ?? from ?? id;
  const start = visiblePositions.get(anchor) ?? -1;
  const end = visiblePositions.get(id) ?? -1;
  if (start < 0 || end < 0) { selectAsset(id); return; }
  const ids = additive ? currentSelectionIds() : new Set();
  for (let i = Math.min(start, end); i <= Math.max(start, end); i++) ids.add(visibleAssets[i].id);
  batchAnchor = anchor;
  applyAssetSelection(ids, id);
}

function toggleBatchItem(id) {
  const ids = currentSelectionIds();
  if (!ids.delete(id)) ids.add(id);
  batchAnchor = id;
  applyAssetSelection(ids, id);
}

function updateBatchActions() {
  pickingTray.selection();
  if (!batchMode) {
    document.querySelector('.tauri-menu-layer:popover-open:has(> [aria-label="所选素材操作"])')?.hidePopover();
  }
  const inspectorExport = byId('inspector-batch-export');
  if (inspectorExport) inspectorExport.disabled = batchWorking || batchIds.size === 0;
}

async function showBatchMenu(anchor, position) {
  closeWorkspaceMenus();
  const selected = selectedBatchAssets();
  if (!batchMode || !selected.length) return;
  const local = selectedLocalAssets(selected);
  const trash = section === 'trash';
  const editable = selectedWritableAssets(selected);
  const metadata = selectedMetadataAssets(selected);
  const canOrganize = !trash && editable.length > 0;
  const canEditMetadata = !trash && metadata.length > 0;
  const canRestore = trash && selectedWritableAssets(selected, true).length > 0;
  const canPurge = trash && selected.some(asset => asset.trashed && canOrganizeFromMenu(asset.sourceLibraryId) &&
    !trashWriteInProgress(asset.sourceLibraryId));
  const images = selected.filter(isProjectImage);
  const quick = selectionCommands(selected);
  const has = id => quick.some(c=>c.action===id);
  const { showMenu, clipboardItems } = window.jiancangAssetContextMenu;
  const item = (label, action, options) => ({ label, action, enabled: !batchWorking, ...options });
  const copyFields = clipboardItems(selected).map(field => ({
    ...field,
    action: assets => copyAssetInformation(assets, field.action),
  }));
  const rating = [1, 2, 3, 4, 5, 0].map(value => item(value ? `${value} 星` : '清除评分',
    () => batchOrganize('rating', value), { check: 'radio', checked: metadata.every(asset => (asset.rating ?? 0) === value) }));
  const groups = [
    quick.map(c=>item(c.label,()=>runSelectionCommand(c.action,selected),{icon:c.icon})),
    [
      !trash && selected.length > 1 && selected.every(a => !a.importing && a.sourceLibraryId === selected[0].sourceLibraryId) &&
        item('组成一组', assets => {
          if (!photoStacks.group(assets)) return;
          endBatchSelection();
          stackOption.checked = true;
          renderGallery({ animate: false, preserveViewport: true });
        }),
      !trash && selected.some(a=>['image','video'].includes(a.kind)) && item('视觉选片与样张',()=>openStudio(selected)),
      !has('compare') && canCompareImages(selected) && item('对照', compareSelectedImages),
      selected.some(canRetrieveOriginal) && item('取回原件…', openCloudOriginals),
      selected.some(imageConversion.canConvert) && item('转换图片…', assets => imageConversion.open(assets)),
      !has('export') && item('导出原件…', exportSelectedAssets),
      item('导出选项…', assets => exportTools.open(assets)),
    ],
    [
      item('复制素材信息', undefined, { children: copyFields }),
      !trash && canCopyAssets(selected) && item('复制到其他库…', assets => intake.open({ assets })),
    ],
    [
      images.length > 0 && item('加入灵感板…', assets => boards.add(assets.filter(isProjectImage))),
      images.some(asset => asset.available) && item('AI 整理建议…', assets => suggestionTools.open(
        assets.filter(asset => isProjectImage(asset) && asset.available))),
    ],
    [
      canEditMetadata && item(local.length ? '编辑信息…' : '批量整理…', () => batchOrganize('edit')),
      canEditMetadata && item('重命名…', () => batchAssetAction('renameAssets')),
      canOrganize && item(editable.every(asset => asset.favorite) ? '取消收藏' : '加入收藏', () => batchOrganize('favorite')),
      canEditMetadata && item('评分', undefined, { children: rating }),
      removableCollection(local) && item('移出集合…', assets => removeCollectionMembership(selectedLocalAssets(assets))),
    ],
    [
      item('全选当前结果', selectAllVisibleAssets, { enabled: !batchWorking && visibleAssets.length > 0 }),
      item('取消选择', clearSelection, { enabled: true }),
    ],
    [
      canRestore && item('恢复素材', () => batchAssetAction('restore')),
      canOrganize && item('删除…', () => batchAssetAction('trash'), { danger: true }),
      canPurge && item('永久删除…', purgeSelectedTrash, { danger: true, enabled: !trashActionBusy() }),
    ],
  ].map(group => group.filter(Boolean)).filter(group => group.length);
  const items = groups.flatMap((group, index) => index ? [null, ...group] : group);

  try {
    const action = await showMenu(items, position ?? assetMenuAnchor(undefined, anchor), '所选素材操作', {
      heading: `已选 ${counts.format(selected.length)} 项`, invoker: anchor,
    });
    if (!action || !batchMode || selected.length !== batchIds.size || selected.some(asset => !batchIds.has(asset.id))) return;
    await action(selectedBatchAssets());
  } catch (error) {
    showToast(error?.message || '无法执行所选素材操作。');
  }
}

function selectedBatchAssets() { return [...batchIds].map(id => assetById.get(id)).filter(Boolean); }
function isProjectImage(asset) { return !asset.trashed && (asset.kind === 'image' || asset.extension === 'livp'); }

function selectedLocalAssets(assets = selectedBatchAssets()) {
  const id = assets[0]?.sourceLibraryId;
  return writableAsset(assets[0]) && assets.every(asset => asset.sourceLibraryId === id) ? assets : [];
}

function selectedWritableAssets(assets, trashed = false) {
  const writable = new Set(writableLibraries().map(entry => entry.id));
  return assets.filter(asset => !!asset.trashed === trashed && writable.has(asset.sourceLibraryId));
}

function selectedMetadataAssets(assets) {
  const writable = new Set(state.libraries.filter(entry => isWritable(entry) || eagleMetadataWritable(entry)).map(entry => entry.id));
  return assets.filter(asset => !asset.trashed && writable.has(asset.sourceLibraryId));
}

function selectedLibraryGroups(assets) {
  const groups = new Map();
  for (const asset of assets) {
    const id = asset.sourceLibraryId;
    let group = groups.get(id);
    if (!group) {
      group = { id, kind: asset.sourceKind, name: asset.sourceName || '未命名素材库', ids: [],
        ...(asset.sourceKind === 'eagle' && { expected: Object.create(null) }) };
      groups.set(id, group);
    }
    group.ids.push(asset.sourceAssetId);
    if (group.expected) group.expected[asset.sourceAssetId] = {
      rating: asset.rating ?? 0, note: asset.note ?? '', sourceURL: asset.sourceURL ?? null,
    };
  }
  return [...groups.values()];
}

async function batchOrganize(mode, rating) {
  if (batchWorking || section === 'trash') return;
  let selected = selectedBatchAssets();
  if (selected.length === 1 && photoStacks.badges.get(selected[0].id) > 1) {
    selected = await stackEditTargets(selected[0], ({ rating: '评分', favorite: '收藏' })[mode] || '信息');
    if (!selected.length) return;
  }
  const local = selectedLocalAssets(selected);
  if (local.length) {
    if (mode === 'favorite') void organizer.toggleFavorite(local);
    else if (mode === 'rating') void organizer.setRatings(local, rating);
    else organizer.editAssets(local[0].sourceLibraryId, local, localCollections(local[0].sourceLibraryId));
    return;
  }
  const editable = mode === 'favorite' ? selectedWritableAssets(selected) : selectedMetadataAssets(selected);
  organizer.editAcrossLibraries(selectedLibraryGroups(editable).map(group => ({ ...group, collections: localCollections(group.id) })), {
    mode, skipped: selected.length - editable.length, favorite: !editable.every(asset => asset.favorite), rating,
  });
}

function batchAssetAction(action) {
  if (batchWorking || (action === 'restore') !== (section === 'trash')) return false;
  const selected = selectedBatchAssets();
  const writable = action === 'renameAssets' ? selectedMetadataAssets(selected) : selectedWritableAssets(selected, action === 'restore');
  if (!writable.length) return false;
  if (writable.length === selected.length && selectedLocalAssets(selected).length) {
    batchLocal(action);
    return true;
  }
  const groups = selectedLibraryGroups(writable);
  const skipped = selected.length - writable.length;
  if (action === 'renameAssets') organizer.renameAcrossLibraries(groups, writable, skipped);
  else organizer.changeTrashAcrossLibraries(groups, action, skipped);
  return true;
}

function batchLocal(action) {
  const assets = selectedLocalAssets();
  if (assets.length) void organizer[action](assets[0].sourceLibraryId, assets, localCollections(assets[0].sourceLibraryId));
}

function removableCollection(assets) {
  const folder = section === 'collection' && !smart.active ? directories.get(collectionId) : null;
  if (!folder || folder.sourceLibraryId || !assets.length) return null;
  const registration = folder.id.split(':')[0];
  if (!assets.every(asset => writableAsset(asset) && !asset.trashed && asset.sourceLibraryId === registration &&
    asset.collectionIds.includes(folder.id))) return null;
  return folder;
}

async function removeCollectionMembership(assets) {
  if (assets.length === 1) assets = await stackEditTargets(assets[0], '集合');
  const folder = removableCollection(assets);
  if (folder) organizer.removeFromCollection(assets[0].sourceLibraryId, assets, folder);
}

function updateFavoriteButton(button, asset) {
  button.hidden = !writableAsset(asset) || asset.trashed;
  const favorite = favoriteValue(asset);
  const write = favoriteWrites.get(asset.id);
  if (button.hasAttribute('aria-pressed') && button.getAttribute('aria-pressed') !== String(favorite))
    window.jcInteractions.acknowledge(button,favorite);
  button.setAttribute('aria-pressed', String(favorite));
  button.setAttribute('aria-busy', String(Boolean(write)));
  button.title = write?.queued ? (write.desired === write.sent ? '已加入 iCloud 同步队列' : '等待 iCloud 同步后保存')
    : favorite ? '取消收藏' : '加入收藏';
}

function favoriteValue(asset) {
  return favoriteWrites.get(asset.id)?.desired ?? Boolean(asset.favorite);
}

function refreshFavoriteControls(asset) {
  const current = inspectorObserved(asset) ?? assetById.get(asset.id) ?? asset;
  if (viewer?.assetId === asset.id) updateFavoriteButton(byId('viewer-quick-favorite'), current);
  if (preview.dataset.inspectedAsset === asset.id) {
    const button = byId('inspector-quick-favorite');
    if (button) updateFavoriteButton(button, current);
  }
  const card = continuous.renderedCard(asset.id);
  if (card) updateCard(card, current);
}

function completeFavorite(write, current, error) {
  favoriteWrites.delete(write.asset.id);
  if (error) showToast(error);
  if (section === 'favorites' && write.listed !== Boolean(current?.favorite) && browseCatalog) {
    if (viewer?.assetId === write.asset.id && !current?.favorite) {
      viewerRemoval = { id: write.asset.id, index: previewIndices.get(write.asset.id) ?? 0 };
    }
    renderGallery({ animate: false, preserveViewport: true });
  }
  refreshFavoriteControls(current ?? write.asset);
}

// The badge identifies the visible, collapsed projection. Keep that selection
// immutable until the user chooses, even if a sync refresh arrives meanwhile.
async function stackEditTargets(asset, fields) {
  const members = photoStacks.collapsedMembers(asset.id);
  if (members.length < 2) return [asset];
  if (document.querySelector('.stack-edit-scope[open]')) return [];
  const registration = state.libraries.find(item => item.id === asset.sourceLibraryId);
  const revision = inspectorCatalog(asset).revision;
  const dialog = node('dialog', 'stack-edit-scope');
  dialog.setAttribute('aria-labelledby', 'stack-scope-title');
  dialog.setAttribute('aria-describedby', 'stack-scope-detail');
  const title = node('h2', '', '将修改应用到哪里？');
  title.id = 'stack-scope-title';
  const detail = node('p', '', '「' + asset.name + '」所在的组有 ' + members.length + ' 份素材。本次修改' + fields + '。');
  detail.id = 'stack-scope-detail';
  const footer = node('footer');
  const choice = (label, value, style) => makeButton(label, null, style, () => dialog.close(value));
  const single = choice('仅此素材', 'one', 'primary-button');
  single.autofocus = true;
  footer.append(choice('取消', '', 'status-button'), choice('整组素材（' + members.length + '）', 'all', 'outline-button'), single);
  dialog.append(title, detail);
  if (fields.includes('名称')) dialog.append(node('p', '', '整组改名会按组内顺序添加编号。'));
  dialog.append(footer);
  document.body.append(dialog);
  const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  dialog.showModal();
  await closed;
  dialog.remove();
  if (!dialog.returnValue) return [];
  const targets = dialog.returnValue === 'all' ? members : [asset];
  const active = state.libraries.find(item => item.id === asset.sourceLibraryId);
  const latest = photoStacks.collapsedMembers(asset.id);
  if (!active || active.libraryId !== registration?.libraryId || active.root !== registration?.root ||
      inspectorCatalog(asset).revision !== revision ||
      (targets.length > 1 && (latest.length !== members.length || latest.some((item, i) => item.id !== members[i].id))) ||
      targets.some(item => item.sourceLibraryId !== asset.sourceLibraryId || inspectorEditGate(item))) {
    showToast('素材组或素材库已变化，本次未写入，请重新确认。');
    return [];
  }
  return targets;
}

async function saveStackMetadata(targets, patch) {
  const [asset] = targets;
  const command = { action: 'edit', ids: targets.map(item => item.sourceAssetId), ...patch };
  if ('name' in patch) command.numberStack = true;
  if (asset.sourceKind === 'eagle') command.expected = selectedLibraryGroups(targets)[0].expected;
  const result = await mutateLocal(asset.sourceLibraryId, command);
  if (result?.failed?.length) throw new Error('有 ' + result.failed.length + ' 份素材未写入 Eagle，请核对后重试。');
  return result;
}

async function toggleFavoriteAsset(asset) {
  if (!writableAsset(asset) || asset.trashed) return;
  if (photoStacks.badges.get(asset.id) > 1) {
    const targets = await stackEditTargets(asset, asset.favorite ? '取消收藏' : '加入收藏');
    if (!targets.length) return;
    if (targets.length > 1) {
      try {
        const result = await saveStackMetadata(targets, { favorite: !asset.favorite });
        if (!result?.ok) showToast(result?.message || '收藏保存失败，请重试。');
      } catch (error) { showToast(error.message); }
      return;
    }
  }
  let write = favoriteWrites.get(asset.id);
  if (!write) {
    const entry = state.libraries.find(item => item.id === asset.sourceLibraryId);
    write = { asset, libraryIdentity: entry.libraryId, listed: Boolean(asset.favorite), desired: Boolean(asset.favorite) };
    favoriteWrites.set(asset.id, write);
  }
  write.desired = !write.desired;
  refreshFavoriteControls(asset);
  if (!write.running && !write.queued) void saveFavorite(write);
}

async function saveFavorite(write) {
  const { asset } = write;
  const entry = state.libraries.find(item => item.id === asset.sourceLibraryId);
  const current = inspectorObserved(asset);
  if (!current || current.trashed || !isWritable(entry) || entry.libraryId !== write.libraryIdentity) {
    completeFavorite(write, current, '素材库已变化，收藏暂未保存。');
    return;
  }
  const favorite = write.desired;
  write.running = true;
  write.awaitingCatalog = false;
  write.sent = favorite;
  const previousRevision = inspectorCatalog(asset).revision;
  try {
    const result = await bridge.mutateLocalLibrary(asset.sourceLibraryId,
      { action: 'edit', ids: [asset.sourceAssetId], favorite });
    if (!result?.ok) throw new Error(result?.message || '收藏保存失败，请重试。');
    write.running = false;
    if (result.pending > 0) {
      write.queued = true;
      write.queuedRevision = result.state ? inspectorCatalog(asset, result.state).revision : previousRevision;
      refreshFavoriteControls(asset);
      reconcileFavoriteWrites();
    } else if (write.desired !== favorite) void saveFavorite(write);
    else {
      // The Electron bridge acknowledges separately from its catalogue event.
      const observed = inspectorObserved(asset);
      const confirmed = result.state && inspectorObserved(asset, result.state);
      if (observed && Boolean(observed.favorite) === favorite) completeFavorite(write, observed);
      else if (confirmed && Boolean(confirmed.favorite) !== favorite) {
        completeFavorite(write, observed, '收藏状态已变化，请重试。');
      } else {
        write.awaitingCatalog = true;
        refreshFavoriteControls(asset);
      }
    }
  } catch (error) {
    completeFavorite(write, inspectorObserved(asset), error?.message || '收藏保存失败，请重试。');
  }
}

function reconcileFavoriteWrites() {
  for (const write of favoriteWrites.values()) {
    if (write.running) continue;
    const entry = state.libraries.find(item => item.id === write.asset.sourceLibraryId);
    const current = inspectorObserved(write.asset);
    if (!entry || entry.libraryId !== write.libraryIdentity) {
      completeFavorite(write, current, '素材库已变化，收藏暂未保存。');
    } else if (!current || entry.status === 'unavailable' || entry.syncLogIncomplete) continue;
    else if (write.queued && entry.writeStatus?.pending === 0 &&
        (Boolean(current.favorite) === write.sent || inspectorCatalog(write.asset).revision !== write.queuedRevision)) {
      write.queued = false;
      if (write.desired !== write.sent) void saveFavorite(write);
      else if (Boolean(current.favorite) === write.desired) completeFavorite(write, current);
      else completeFavorite(write, current, '同步后的收藏状态已变化，请重试。');
    } else if (write.awaitingCatalog && Boolean(current.favorite) === write.desired) completeFavorite(write, current);
  }
}

function compareSelectedImages() {
  openImageComparison(selectedBatchAssets());
}

function openImageComparison(assets, { fromStash = false } = {}) {
  if (compareDialog.open || !canCompareImages(assets, fromStash ? 80 : 4)) return;
  preview.querySelector('video, audio')?.pause();
  comparison?.dispose();
  comparison = window.createJianCangComparison({
    fromStash,
    copyColor: color => bridge.copyVisualColor(color),
    readColors: asset => {
      const indexed = visual.record(asset)?.palette;
      return indexed?.length ? indexed : cachedPalette(asset);
    },
    items: assets.map(asset => ({
      asset, name: asset.name, libraryName: asset.sourceName,
      original: asset.available ? assetURL('original', asset) : null, thumbnail: assetURL('thumbnail', asset),
    })),
  });
  byId('compare-content').replaceChildren(comparison.element);
  compareDialog.showModal();
  if (fromStash) comparison.element.querySelectorAll('.comparison-stage')[1]?.focus({ preventScroll: true });
}

function canCompareImages(assets, limit = 4) {
  return Array.isArray(assets) && assets.length >= 2 && assets.length <= limit &&
    assets.every(asset => asset && (asset.available || asset.thumbnailAvailable) && isProjectImage(asset));
}

function selectAllVisibleAssets() {
  applyAssetSelection(new Set(visibleAssets.map(asset => asset.id)), selectedId);
  batchAnchor = selectedId;
}

async function exportSelectedAssets() {
  if (!batchIds.size || batchWorking) return;
  const references = [...batchIds].map(id => assetById.get(id)).filter(Boolean)
    .map(asset => ({ id: asset.sourceAssetId, registrationId: asset.sourceLibraryId }));
  batchWorking = true;
  updateBatchActions();
  try {
    const result = await bridge.exportBatch(references);
    if (result?.cancelled) return;
    if (result?.failed?.length) {
      byId('export-results-summary').textContent = `已导出 ${result.written} 项，${result.failed.length} 项未完成。`;
      byId('export-results-list').replaceChildren(...result.failed.map(item => node('li', '', `${item.name} · ${item.message}`)));
      if (!exportDialog.open) exportDialog.showModal();
    } else showToast(result?.message || `已导出 ${result?.written || 0} 项原件。`);
  } catch { showToast('批量导出未完成，请重试。'); }
  finally {
    batchWorking = false;
    updateBatchActions();
  }
}

function clearSelection() {
  selectAsset(null);
  continuous.focus(restoreFocus, { scroll: false });
  restoreFocus = null;
}

function mediaMessage(icon, message) {
  const box = node('div', 'media-message');
  box.append(glyph(icon), document.createTextNode(message));
  return box;
}

function retryMessage(icon, message, asset) {
  const box = mediaMessage(icon, message);
  const retry = makeButton('重新读取', 'refresh', 'outline-button retry-preview', event => {
    const button = event.currentTarget;
    button.disabled = true;
    void retryAssetPreview(asset).finally(() => { button.disabled = false; });
  });
  box.append(retry);
  if (icon === 'cloud' && canRetrieveOriginal(asset)) {
    box.append(makeButton('取回原件', 'cloudDownload', 'outline-button retry-preview', () => openCloudOriginals([asset])));
  }
  return box;
}

function canPreview(asset) {
  return asset.extension === 'livp' || asset.kind === 'image' || (asset.kind === 'video' && asset.thumbnailAvailable) ||
    (asset.available && (['video', 'audio', 'pdf'].includes(asset.kind) || window.canJianCangPreviewText(asset)));
}

let pendingLiveMatch;
function mountLivePhoto(element, asset, onMediaChange, ticket) {
  const frame = node('div', 'live-photo');
  const still = makePhoto(asset.name);
  let cover = photoSeed(asset, element === viewerMedia) || still;
  still.hidden = true;
  let movie = null;
  let entering;
  let leaving;
  let coverFailed = false;
  const unavailable = retryMessage('image', '暂时无法显示封面。', asset);
  unavailable.hidden = true;
  const current = () => mediaLoads.get(element) === ticket && frame.parentNode === element;
  loadImageSources(still, [assetURL('original', asset), assetURL('thumbnail', asset)], {
    decoded: true,
    loaded: () => {
      if (!current()) return;
      const visibility = cover.style.visibility;
      if (cover !== still) cover.replaceWith(still);
      cover = still;
      still.hidden = false;
      still.style.visibility = visibility;
      onMediaChange?.(still);
    },
    failed: () => {
      if (!current() || cover !== still) return;
      coverFailed = true;
      unavailable.hidden = !!movie && !movie.hidden;
      if (!movie || movie.hidden) onMediaChange?.(null);
    },
  });

  const status = node('p', 'live-photo-status');
  status.setAttribute('role', 'status');
  const play = makeButton('实况', 'livePhoto', 'live-photo-play', () => movie ? stop() : start());
  function syncControl() {
    const label = movie ? '停止实况照片' : '播放实况照片';
    play.title = label;
    play.setAttribute('aria-label', label);
    play.setAttribute('aria-pressed', String(!!movie));
  }

  function disposeMovie(video) {
    video.removeAttribute('src');
    video.remove();
    video.load();
  }

  function clearLeaving() {
    if (!leaving) return;
    const previous = leaving;
    leaving = null;
    previous.animation.cancel();
    disposeMovie(previous.video);
  }

  function stop({ failed = false, quiet = false } = {}) {
    clearLeaving();
    if (!movie) return;
    const previous = movie;
    movie = null;
    const opacity = Number(getComputedStyle(previous).opacity);
    previous.pause();
    entering?.cancel();
    entering = null;
    const hasCover = !cover.hidden;
    cover.style.visibility = '';
    unavailable.hidden = !coverFailed;
    const fade = hasCover && !previous.hidden && !failed && !quiet && motion(previous, [{ opacity }, { opacity: 0 }], 155);
    if (fade) {
      leaving = { video: previous, animation: fade };
      void fade.finished.then(() => { if (leaving?.video === previous) clearLeaving(); }, () => {});
    } else disposeMovie(previous);
    status.textContent = failed ? '实况暂时无法播放。' : '';
    syncControl();
    if (!quiet && current()) onMediaChange?.(hasCover ? cover : null);
  }

  function start() {
    if (!current() || movie) return;
    clearLeaving();
    status.textContent = '';
    const active = node('video', 'live-photo-motion');
    movie = active;
    active.hidden = true;
    active.loop = livePhotoLoops.has(asset.id);
    active.playsInline = true;
    active.disablePictureInPicture = true;
    active.setAttribute('aria-label', asset.name);
    const fail = () => { if (movie === active) stop({ failed: true }); };
    active.addEventListener('playing', () => {
      if (movie !== active || !current()) return;
      active.hidden = false;
      unavailable.hidden = true;
      onMediaChange?.(active);
      const hideCover = () => { if (movie === active) cover.style.visibility = 'hidden'; };
      entering = motion(active, [{ opacity: 0 }, { opacity: 1 }], 175);
      if (entering) void entering.finished.then(hideCover, () => {});
      else hideCover();
    }, { once: true });
    active.addEventListener('error', fail, { once: true });
    active.addEventListener('ended', () => { if (movie === active) stop(); }, { once: true });
    frame.append(active);
    if (element === viewerMedia && pendingLiveMatch?.id === asset.id) {
      const {seconds} = pendingLiveMatch;
      pendingLiveMatch = null;
      active.addEventListener('loadedmetadata', () => {
        if (movie === active && Number.isFinite(active.duration)) active.currentTime = Math.max(0,Math.min(active.duration-.05,seconds));
      }, {once:true});
    }
    active.src = assetURL('live-motion', asset);
    syncControl();
    void active.play().catch(fail);
  }

  livePhotoPlayers.set(element, {
    assetId: asset.id, stop,
    toggleLoop() {
      if (livePhotoLoops.delete(asset.id)) {
        if (movie) movie.loop = false;
      } else {
        livePhotoLoops.add(asset.id);
        if (movie) movie.loop = true;
        else start();
      }
    },
  });
  syncControl();
  frame.append(cover, unavailable, play, status);
  element.replaceChildren(frame);
  if (cover !== still) onMediaChange?.(cover);
  if (element === viewerMedia && pendingLiveMatch?.id === asset.id) start();
}

function makePhoto(name) {
  const image = node('img');
  image.alt = name;
  image.decoding = 'async';
  image.draggable = false;
  return image;
}

function cardImage(id) {
  return continuous.renderedCard(id)?.querySelector('.asset-picture img');
}

function photoSeedSource(asset, useInspector) {
  const image = cardImage(asset.id);
  if (window.previewTransitions.imageSize(image)) return image;
  if (!useInspector || preview.dataset.inspectedAsset !== asset.id) return null;
  const stage = preview.querySelector('.preview-stage');
  if (mediaLoads.get(stage)?.loadingPrevious) return null;
  return stage?.querySelector(':is(img, canvas[data-preview-seed]):not([hidden])');
}

function photoSeed(asset, useInspector) {
  const seed = window.previewTransitions.copyImage(photoSeedSource(asset, useInspector), 1200);
  if (seed) {
    seed.dataset.previewSeed = 'true';
    seed.dataset.previewPhotoId = asset.id;
    seed.setAttribute('aria-hidden', 'true');
  }
  return seed;
}

function displayedPhoto(element) {
  const stills = [...element.querySelectorAll(':is(:scope, .offline-preview) > :is(img, canvas[data-preview-seed])')]
    .filter(image => !image.hidden && window.previewTransitions.imageSize(image));
  return stills.find(image => Number(getComputedStyle(image).opacity) >= 1) ?? null;
}

function isStillPhoto(asset) { return asset.kind === 'image' && asset.extension !== 'livp'; }

function mountPhoto(element, asset, onMediaChange, ticket, displayed) {
  const originalURL = assetURL('original', asset);
  const thumbnailURL = assetURL('thumbnail', asset);
  if (element !== viewerMedia) {
    const seed=displayed?.dataset.previewPhotoId===asset.id ? displayed : photoSeed(asset,false);
    const ratio=mediaRatio(asset.width,asset.height);
    if (ratio) {
      element.classList.add('is-fitted');
      element.style.setProperty('--preview-ratio',ratio);
    }
    ticket.loadingPrevious = !seed;
    window.inspectorContinuity.photo(element,asset,seed,originalURL,thumbnailURL,{
      active:()=>mediaLoads.get(element)===ticket,
      read:(url,loaded,failed)=>loadImageSources(makePhoto(asset.name),[url],{decoded:true,loaded,failed}),
      ready:(img,full)=>{
        ticket.loadingPrevious = false;
        if (full && !ratio && originalImageFormats.has(asset.extension)) updateInspectorDimensions(asset,img);
        onMediaChange?.(img);
      },
      failed:()=>{
        ticket.loadingPrevious = false;
        element.closest('.inspector-body')?.querySelector('.detail-outgoing-photo')?.remove();
        element.replaceChildren(retryMessage('image','暂时无法预览。可以导出原件，或在资源管理器中查看。',asset));
        onMediaChange?.(null);
      }
    });
    return;
  }
  const image = makePhoto(asset.name);
  image.dataset.previewPhotoId = asset.id;
  const changingPage = viewer?.pageDirection;
  const warmURL = warmPhotos.has(originalURL) ? originalURL : thumbnailURL;
  const warmed = changingPage && warmPhotos.get(warmURL);
  const ready = warmed?.complete && warmed.naturalWidth && warmed.dataset.decoded;
  if(ready) {
    warmPhotos.delete(warmURL);
    warmed.dataset.previewPhotoId=asset.id;
    warmed.alt=asset.name;warmed.draggable=false;
  }
  const seed = ready ? warmed : displayed ?? photoSeed(asset, true);
  const underlay = 'viewer-photo-underlay';
  if (seed) {
    for (const animation of seed.getAnimations()) animation.cancel();
    seed.classList.remove(underlay);
  }
  if (element.firstElementChild !== seed || element.childElementCount !== 1) {
    element.replaceChildren(seed || mediaMessage('image', '正在读取图片…'));
  }
  if (seed) onMediaChange?.(seed);
  if(ready && warmURL===originalURL)return;
  loadImageSources(image, [originalURL, thumbnailURL], {
    decoded: true,
    loaded: () => {
      if (mediaLoads.get(element) !== ticket) return;
      if (!mediaRatio(asset.width, asset.height) && originalImageFormats.has(asset.extension) && image.currentSrc === originalURL) {
        image.dataset.previewOriginal = 'true';
        updateInspectorDimensions(asset, image);
      }
      if (seed && !changingPage && !reduceMotion.matches) {
        seed.classList.add(underlay);
        image.style.opacity = '0';
        element.prepend(image);
        onMediaChange?.(image);
        const handoff = motion(image, [{ opacity: 0 }, { opacity: 1 }], 125);
        image.style.removeProperty('opacity');
        const removeSeed = () => { if (mediaLoads.get(element) === ticket) seed.remove(); };
        if (handoff) void handoff.finished.then(removeSeed, removeSeed);
        else removeSeed();
        return;
      }
      element.replaceChildren(image);
      onMediaChange?.(image);
      if (!seed && !changingPage) motion(image, [{ opacity: 0.35 }, { opacity: 1 }], 125);
    },
    failed: () => {
      if (mediaLoads.get(element) !== ticket || seed) return;
      element.replaceChildren(retryMessage('image', '暂时无法预览。可以导出原件，或在资源管理器中查看。', asset));
      onMediaChange?.(null);
    },
  });
}

function disposeDocumentPreview(element) {
  window.inspectorContinuity.clear(element);
  livePhotoPlayers.get(element)?.stop({ quiet: true });
  livePhotoPlayers.delete(element);
  window.disposeJianCangTextPreview(element);
  const preview = pdfPreviews.get(element);
  if (!preview) return;
  preview.dispose();
  pdfPreviews.delete(element);
}

function mountMedia(element, asset, onMediaChange) {
  const previous = mediaLoads.get(element);
  const photo = isStillPhoto(asset);
  const samePhoto = previous?.assetId === asset.id;
  const visible = photo && previous?.photo && samePhoto ? displayedPhoto(element) : null;
  const displayed = visible?.dataset.previewPhotoId === asset.id ? visible : null;
  disposeDocumentPreview(element);
  const ticket = { assetId: asset.id, photo };
  mediaLoads.set(element, ticket);
  if (!asset.available) {
    const message = { eagle: 'Eagle 原件暂不可用。', local: '本地原件暂不可用。', jiancang: '等待 iCloud Drive 下载原件。' }[asset.sourceKind];
    const fallback = retryMessage('cloud', message, asset);
    if (asset.kind === 'image' || asset.extension === 'livp' || asset.thumbnailAvailable) {
      const seed = displayed || (element === viewerMedia && photoSeed(asset, true));
      const image = makePhoto(asset.name);
      image.dataset.previewPhotoId = asset.id;
      image.hidden = true;
      const offline = node('div', 'offline-preview');
      const hint = node('div', 'offline-hint');
      const description = node('span', '', displayed ? '原件暂未到齐，显示上次预览' : '缩略图 · 原件暂未到齐');
      hint.append(description, makeButton('重试', null, 'status-button', () => {
        void retryAssetPreview(asset);
      }));
      if (canRetrieveOriginal(asset)) {
        hint.append(makeButton('取回原件', null, 'status-button', () => openCloudOriginals([asset])));
      }
      hint.hidden = !seed;
      fallback.hidden = !!seed;
      offline.append(seed || image, hint, fallback);
      element.replaceChildren(offline);
      if (seed) onMediaChange?.(seed);
      loadThumbnail(image, asset, false, { loaded: () => {
        if (mediaLoads.get(element) !== ticket) return;
        if (seed) seed.replaceWith(image);
        description.textContent = '缩略图 · 原件暂未到齐';
        image.hidden = false;
        fallback.hidden = true;
        hint.hidden = false;
        onMediaChange?.(image);
      } });
    } else element.replaceChildren(fallback);
    return;
  }
  if (!canPreview(asset)) {
    element.replaceChildren(mediaMessage(kindIcon(asset.kind), '可导出原件，或在资源管理器中查看。'));
    return;
  }
  if (asset.extension === 'livp') {
    mountLivePhoto(element, asset, onMediaChange, ticket);
    return;
  }
  if (asset.kind === 'image') {
    mountPhoto(element, asset, onMediaChange, ticket, displayed);
    return;
  }
  if (asset.kind === 'pdf') {
    pdfPreviews.set(element, window.mountJianCangPdfPreview(element, {
      url: assetURL('pdf-original', asset), asset, makeButton,
      initialPage: pdfTextIndex.match(asset)?.page ?? pdfPages.get(asset.id) ?? 1,
      onPage: page => {
        pdfPages.delete(asset.id);
        pdfPages.set(asset.id, page);
        if (pdfPages.size > 64) pdfPages.delete(pdfPages.keys().next().value);
      },
      onError: message => {
        if (mediaLoads.get(element) !== ticket) return;
        element.replaceChildren(retryMessage('document', message, asset));
        onMediaChange?.(null);
      },
    }));
    return;
  }
  if (window.canJianCangPreviewText(asset)) {
    window.mountJianCangTextPreview(element, {
      url: assetURL('text-preview', asset), makeButton, notify: showToast,
      copy: () => bridge.copyTextPreview(asset.sourceAssetId, asset.sourceLibraryId, assetById.get(asset.id)?.sourceRevision),
      showError: (message, retry) => {
        if (mediaLoads.get(element) !== ticket) return;
        element.replaceChildren(retry ? retryMessage('document', message, asset) : mediaMessage('document', message));
      },
    });
    return;
  }
  const isMainVideo = element === viewerMedia && asset.kind === 'video';
  const isMainAudio = element === viewerMedia && asset.kind === 'audio';
  if (element !== viewerMedia && asset.kind === 'video' && asset.thumbnailAvailable) {
    const poster = makePhoto(`${asset.name} · 视频封面`);
    poster.addEventListener('load', () => {
      if (element.contains(poster)) onMediaChange?.(poster);
    }, { once: true });
    poster.addEventListener('error', () => {
      if (!element.contains(poster)) return;
      element.replaceChildren(retryMessage('video', '暂时无法读取封面。', asset));
      onMediaChange?.(null);
    }, { once: true });
    poster.src = assetURL('thumbnail', asset);
    element.replaceChildren(poster);
    return;
  }
  const media = node(asset.kind);
  media.controls = !isMainVideo && !isMainAudio;
  if (isMainVideo && window.jiancangTauriPlatform) media.crossOrigin = 'anonymous';
  media.preload = 'metadata';
  media.setAttribute('aria-label', asset.name);
  media.addEventListener(isMainVideo ? 'loadeddata' : 'loadedmetadata', () => {
    if (mediaLoads.get(element) === ticket && element.contains(media)) onMediaChange?.(media);
  }, { once: true });
  media.addEventListener('error', () => {
    if (element.contains(media)) {
      if (isMainVideo || isMainAudio) disposeViewerPlayer();
      const fallback = retryMessage(kindIcon(asset.kind), '暂时无法预览。可以导出原件，或在资源管理器中查看。', asset);
      if (isMainVideo && canTrimVideo(asset)) {
        fallback.append(makeButton('通过视频工具预览', 'trim', 'status-button', () => openVideoTrim(asset)));
      }
      element.replaceChildren(fallback);
      onMediaChange?.(null);
    }
  }, { once: true });
  media.src = assetURL(isMainVideo ? 'video' : 'original', asset, { playback: isMainVideo || isMainAudio });
  if (isMainVideo) {
    const poster = asset.thumbnailAvailable ? assetURL('thumbnail', asset) : undefined;
    const syncLibrary = state.libraries.find(entry => entry.id === asset.sourceLibraryId && entry.kind === 'jiancang' && entry.format === 6);
    const currentSyncLibrary = () => state.libraries.find(entry => entry.id === syncLibrary?.id &&
      entry.libraryId === syncLibrary.libraryId && entry.kind === 'jiancang' && entry.format === 6);
    const noteSync = syncLibrary && bridge.studioList && bridge.studioWrite ? {
      scope: syncLibrary.libraryId, label: `同步库「${libraryName(syncLibrary)}」`,
      canWrite: () => !(assetById.get(asset.id) ?? asset).trashed && isWritable(currentSyncLibrary()),
      list: () => {
        if (!currentSyncLibrary()) throw new Error('同步库连接已变化，请重新打开视频。');
        return bridge.studioList(syncLibrary.id, 'video-note', asset.sourceAssetId);
      },
      write: (id, payload, expected) => bridge.studioWrite(syncLibrary.id, 'video-note', asset.sourceAssetId, id, payload, expected),
    } : undefined;
    viewer.player = window.createJianCangVideoPlayer(media, {
      poster, noteSync, resourceKey: asset.id, onPosition: browseHandoff.videoTime,
      fetchSeekFrame: window.jiancangTauriPlatform?.fetchThumbnail && ((seekAt, signal) =>
        window.jiancangTauriPlatform.fetchThumbnail(assetURL('thumbnail', asset), { seekAt, signal })),
      stashFrame: !asset.trashed && (seconds => {
        const key = pickSheet.frameKey(asset.id, seconds, assetContentRevision(asset));
        if (!resolvePick(key)) return '原件已变化，请重新打开视频';
        const existed = selectionStash.has(key);
        return updateSelectionStash([{id:key}], 'add') ? '已暂存 ' + pickSheet.clock(seconds)
          : existed ? '这一帧已在暂存中' : '未能暂存，请重试';
      }),
      saveFrame: (png, { width, height, seconds }) => bridge.saveVideoFrame({
        id: asset.sourceAssetId, registrationId: asset.sourceLibraryId,
        contentRevision: assetContentRevision(asset), png, width, height, seconds,
      }),
      saveNotes: (format, notes, duration) => bridge.saveVideoMarkers({
        id: asset.sourceAssetId, registrationId: asset.sourceLibraryId, format, notes, duration,
      }),
    });
  } else if (isMainAudio) {
    viewer.player = window.createJianCangAudioPlayer(media, {
      resourceKey: asset.id,
      audio: { name: asset.name, format: asset.extension.toUpperCase(), icon: glyph('audio') },
    });
  }
  element.replaceChildren(isMainVideo || isMainAudio ? viewer.player.element : media);
}

function disposeViewerPlayer() {
  if (!viewer?.player) return;
  viewer.player.dispose();
  viewer.player = null;
}

function cancelViewerMotion() {
  viewerMotion?.cancel();
  viewerMotion = null;
}

function cancelViewerPageMotion() {
  if (!viewer) return;
  viewer.queuedPage=null;
  viewer.pageDirection = 0;
  viewer.pageMotion?.cancel();
  viewer.pageMotion = null;
  viewer.oldPage?.remove();
  viewer.oldPage = null;
  clearTimeout(viewer.pageDeadline);
}
function prepareViewerPageMotion(delta) {
  cancelViewerMotion();
  cancelViewerPageMotion();
  if (reduceMotion.matches || !delta || !viewerViewport.clientWidth) return;
  viewer.pageDirection = Math.sign(delta);
  const source = zoomableImage() || viewerMedia.querySelector('video');
  if (!source) return;
  const layer = window.previewTransitions.pageLayer(source, viewerViewport, viewerMedia);
  if (!layer) return;
  viewer.oldPage=layer;
  viewer.pageDeadline=setTimeout(()=>{if(viewer?.oldPage===layer)cancelViewerPageMotion();},1200);
}
function animateViewerPage() {
  const current=viewer;
  if(!current?.pageDirection||current.closing)return;
  if(reduceMotion.matches||!viewerMedia.animate){cancelViewerPageMotion();return;}
  const now = performance.now();
  const pair = window.previewTransitions.turnPage(viewerMedia, current.oldPage,
    current.pageDirection * (viewerViewport.clientWidth + 16), now - (current.lastSlide ?? -1000) < 390);
  current.lastSlide = now;
  current.pageDirection = 0;
  clearTimeout(current.pageDeadline);
  current.pageMotion = pair;
  const done = () => {
    if (current.pageMotion !== pair) return;
    current.pageMotion = null;
    current.oldPage = null;
    pair.cancel();
    const queued = current.queuedPage;
    current.queuedPage = null;
    if (queued && viewer === current && !current.closing) {
      const target = assetById.get(queued);
      if (target && previewIndices.has(queued) && queued !== current.assetId) {
        showViewerAsset(target,previewIndices.get(queued)-previewIndices.get(current.assetId));
      }
    }
  };
  void pair.finished.then(done,done);
}

function animateSharedImage(from, to, phase, fade, hiddenImage) {
  const animation = window.previewTransitions.run({ from, to, phase, fade,
    duration:viewerHandoff.duration(),
    reveal: () => hiddenImage?.classList.remove('hero-hidden') });
  if (!animation) return;
  if (animation.shared) hiddenImage?.classList.add('hero-hidden');
  animation.assetId = viewer?.assetId;
  viewerMotion = animation;
  void animation.finished.then(() => {
    if (viewerMotion === animation) viewerMotion = null;
  });
  return animation;
}

function animateViewerEntry(asset, from) {
  if (reduceMotion.matches) return;
  const picture = asset.kind === 'video' ? viewerMedia.querySelector('.desktop-video-picture') : null;
  if (!picture) {
    const to = from && window.previewTransitions.capture(zoomableImage(), { clip: viewerViewport });
    animateSharedImage(from, to, 'open', viewerMedia, viewerMedia);
    return;
  }
  const video = picture.querySelector('video');
  const to = window.previewTransitions.destinationFor(from, picture);
  if (to) {
    animateSharedImage(from, to, 'open', picture, video);
    return;
  }
  const opening = viewer;
  const reveal = () => {
    if (viewer === opening && !opening.closing && viewerMedia.contains(picture)) {
      animateSharedImage(null, null, 'open', picture);
    }
  };
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) reveal();
  else video.addEventListener('loadeddata', reveal, { once: true });
}

let previewClick, previewClickTimer;
function previewSelection() {
  return { ids: currentSelectionIds(), anchor: batchAnchor };
}

// Prefer the next surviving item at equal distance. Do not select an unseen
// replacement from a different search or library when nothing survives.
function nearestSurvivor(rows, origin, available, subset) {
  const eligible = id => id && available.has(id) && (!subset || subset.has(id));
  if (Number.isInteger(origin)) for (let offset = 0; offset < rows.length; offset++) {
    const next = rows[origin + offset]?.id;
    if (eligible(next)) return next;
    const previous = rows[origin - offset]?.id;
    if (eligible(previous)) return previous;
  }
  return null;
}

const viewerHandoff = window.previewTransitions.createHandoff({
  browser, preview, viewerElement, viewerToolbar, scrollingGallery, film:byId('a2-film'),
  isOpen:()=>!!viewer, clearFilm:()=>a2.clearFilm()
});

function openViewer(asset, card, selection = null) {
  if (!canPreview(asset) || viewer) return;
  if (batchMode && batchIds.has(asset.id)) selection = previewSelection();
  previewClick = null;
  desktopWorkspace?.stopHover();
  audioCardPreview.stop();
  rememberWorkspace();
  assetFilters.close();
  const resumed = viewerMotion?.assetId === asset.id && viewerMotion.snapshot?.();
  cancelViewerMotion();
  let from;
  if (!reduceMotion.matches && (asset.kind === 'image' || asset.kind === 'video' || asset.extension === 'livp')) {
    const thumbnail = card?.querySelector('.asset-picture img');
    const image = window.previewTransitions.imageSize(thumbnail) ? thumbnail : photoSeedSource(asset, true);
    from = window.previewTransitions.capture(image, { clip: gallery.contains(image) ? scrollingGallery : undefined });
  }
  selectAsset(asset.id);
  rememberView(asset);
  const stage = preview.querySelector('.preview-stage');
  livePhotoPlayers.get(stage)?.stop();
  stage?.querySelector('video, audio')?.pause();
  viewer = {
    assetId: asset.id,
    entryId: asset.id,
    selection,
    scrollTop: scrollingGallery.scrollTop,
    focus: false,
    key: null,
    mode: 'fit',
    scale: 1,
    x: 0,
    y: 0,
  };
  const handoff = viewerHandoff.measure(true);
  browser.classList.add('is-viewing');
  document.body.classList.add('in-viewer');
  byId('viewer-focus').setAttribute('aria-pressed', 'false');
  scrollingGallery.inert = true;
  continuous.refreshVisibility();
  document.querySelector('.gallery-toolbar').inert = true;
  viewerElement.hidden = false;
  updateViewer();
  if (!viewer) return;
  viewerHandoff.play(handoff);
  animateViewerEntry(asset, resumed || from);
  if (viewerMotion?.shared && card) {
    card.classList.add('is-handoff-source');
    void viewerMotion.finished.then(()=>card.classList.remove('is-handoff-source'));
  }
  viewerViewport.focus({ preventScroll: true });
}

// Keep at most the two adjacent downscaled previews. Never trigger an original
// file download for a neighbor or run this work during rapid page changes.
let warmTimer;
const warmPhotos = new Map();
function retireWarmPhoto(url, image) {
  warmPhotos.delete(url);
  // Removing src on a detached, decoded IMG creates a fallback subtree and
  // leaves a viewport listener in Chromium. Release the reference instead.
  // Supersede unfinished reads with the already cached local application icon.
  if (!image.complete) image.src = './icon.png';
}
function warmViewer(index) {
  clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    if (!viewer || previewIndices.get(viewer.assetId) !== index) return;
    const wanted = new Set();
    for (const i of [index + 1, index - 1]) {
      const a = previewableAssets[i];
      if (a?.kind !== 'image' || a.trashed || a.importing || !a.available) continue;
      const local = a.sourceKind === 'local' && a.byteCount > 0 && a.byteCount <= 3000000 &&
        a.width > 0 && a.height > 0 && a.width * a.height <= 4000000 && ['jpg','jpeg','png','webp'].includes(a.extension);
      if (!local && !a.thumbnailPath && !a.thumbnailAvailable) continue;
      wanted.add(assetURL(local ? 'original' : 'thumbnail', a));
    }
    for (const [url, image] of warmPhotos) {
      if (!wanted.has(url)) retireWarmPhoto(url, image);
    }
    for (const url of wanted) {
      if (warmPhotos.has(url)) continue;
      const image = new Image();
      image.decoding = 'async';
      image.fetchPriority = 'low';
      if(window.jiancangTauriPlatform)image.crossOrigin='anonymous';
      image.src = url;
      warmPhotos.set(url, image);
      image.decode().then(() => {
        if (warmPhotos.get(url) === image) image.dataset.decoded = '1';
      }, () => {
        if (warmPhotos.get(url) === image) warmPhotos.delete(url);
      });
    }
  }, 35);
}
function closeViewer({ restore = true, immediate = false } = {}) {
  clearTimeout(warmTimer);
  for (const [url, image] of warmPhotos) retireWarmPhoto(url, image);
  if (!viewer) return;
  if (viewer.closing && restore && !immediate) return;
  const resumed = restore && !immediate && viewerMotion?.assetId === viewer.assetId && viewerMotion.snapshot?.();
  cancelViewerMotion();
  cancelViewerPageMotion();
  const closing = viewer;
  if (immediate) return finishCloseViewer(closing, restore, null, false);
  const picture = restore && !reduceMotion.matches
    ? zoomableImage() || viewerMedia.querySelector('.desktop-video-picture > video')
    : null;
  const from = resumed || (picture && window.previewTransitions.capture(picture, { clip: viewerViewport }));
  if (restore && !from) {
    const fade = animateSharedImage(null, null, 'close', viewerMedia);
    if (fade) {
      viewer.closing = true;
      viewer.player?.pause();
      viewerMedia.querySelector('audio, video')?.pause();
      void fade.finished.then(() => {
        if (viewer === closing) finishCloseViewer(closing, restore, null);
      });
      return;
    }
  }
  finishCloseViewer(closing, restore, from);
}

function finishCloseViewer(closing, restore, from, animated = true) {
  const handoff = viewerHandoff.measure(false, animated && restore);
  const { entryId, scrollTop, assetId } = closing;
  disposeViewerPlayer();
  mediaLoads.delete(viewerMedia);
  disposeDocumentPreview(viewerMedia);
  viewer = null;
  pickingTray.selection();
  viewerRemoval = null;
  viewerMedia.replaceChildren();
  viewerViewport.classList.remove('is-panning');
  browser.classList.remove('is-viewing');
  document.body.classList.remove('in-viewer');
  workspace.classList.remove('viewer-focus');
  viewerHandoff.play(handoff);
  scrollingGallery.inert = false;
  document.querySelector('.gallery-toolbar').inert = false;
  if (!restore) { continuous.refreshVisibility(); return; }
  const selected = visiblePositions.has(entryId) ? entryId : null;
  const retained = new Set([...(closing.selection?.ids || [])].filter(id => visiblePositions.has(id)));
  if (retained.size) {
    batchAnchor = retained.has(closing.selection.anchor) ? closing.selection.anchor : selected;
    applyAssetSelection(retained, selected);
  } else selectAsset(selected);
  if (!closing.changedAnchor) scrollingGallery.scrollTop = scrollTop;
  const reveal = closing.changedAnchor || !continuous.isVisible(selectedId);
  if (!continuous.focus(selectedId, { scroll: reveal })) {
    searchInput.focus({ preventScroll: true });
  }
  continuous.refreshVisibility();
  if (from) {
    const card = continuous.renderedCard(assetId);
    const cover = card?.querySelector('.asset-picture img');
    const clip = scrollingGallery;
    const thumbnail = window.previewTransitions.capture(cover, { clip });
    const to = thumbnail || (from.bitmap && window.previewTransitions.destinationFor(from, card?.querySelector('.asset-picture'), { clip }));
    const returning = animateSharedImage(from, to, 'return', to ? null : scrollingGallery, thumbnail ? cover : null);
    if (returning) returning.assetId = assetId;
  }
}

function updateViewer() {
  if (!viewer) return;
  const index = previewIndices.get(viewer.assetId);
  if (index === undefined) {
    closeViewer();
    return;
  }
  const asset = previewableAssets[index];
  pickingTray.selection();
  warmViewer(index);
  desktopWorkspace?.follow(asset);
  viewerElement.setAttribute('aria-label', `预览 ${asset.name}`);
  byId('viewer-position').textContent = `${counts.format(index + 1)} / ${counts.format(previewableAssets.length)}`;
  byId('viewer-previous').disabled = index === 0;
  byId('viewer-next').disabled = index === previewableAssets.length - 1;
  byId('viewer-export').disabled = !asset.available;
  byId('viewer-image-tools').hidden = !canEditImage(asset);
  byId('viewer-video-trim').hidden = !canTrimVideo(asset);
  updateFavoriteButton(byId('viewer-quick-favorite'), asset);
  byId('viewer-reveal').disabled = !asset.available;
  byId('viewer-local-trash').hidden = !writableAsset(asset) || asset.trashed;
  const key = previewKey(asset);
  if (viewer.key !== key) {
    const sameAsset = viewer.mediaAssetId === asset.id;
    viewer.key = key;
    viewer.mediaAssetId = asset.id;
    disposeViewerPlayer();
    viewer.geometry = null;
    if (!sameAsset) {
      const pointer = viewer.pan?.id;
      if (pointer != null && viewerViewport.hasPointerCapture(pointer)) viewerViewport.releasePointerCapture(pointer);
      viewer.mode = 'fit';
      viewer.x = viewer.y = 0;
      viewer.pan = null;
      viewer.tween = null;
      viewer.imageSize = null;
    }
    mountMedia(viewerMedia, asset, () => {
      updateViewerGeometry();
      animateViewerPage();
    });
    const waitsForImage = asset.kind === 'image' || asset.extension === 'livp';
    if (!waitsForImage && (asset.kind !== 'video' || (asset.available && asset.thumbnailAvailable))) {
      animateViewerPage();
    }
  } else if (viewer.mediaName !== asset.name) {
    viewer.player?.setName?.(asset.name);
    const still = viewerMedia.querySelector('img');
    if (still) still.alt = asset.name;
  }
  viewer.mediaName = asset.name;
  refreshDirectActions(asset);
  a2.updateFilm(asset, index);
  renderInspector();
  updateViewerGeometry();
}

function moveViewer(delta) {
  if (!viewer || viewer.closing) return;
  const index = previewIndices.get(viewer.queuedPage || viewer.assetId);
  const asset = previewableAssets[index + delta];
  if(viewer.pageMotion && asset) {
    viewer.queuedPage=asset.id;
    viewer.pageMotion.accelerate();
    return;
  }
  if (asset) showViewerAsset(asset, delta);
}

function showViewerAsset(asset, delta) {
  viewerRemoval = null;
  prepareViewerPageMotion(delta);
  viewer.assetId = asset.id;
  rememberView(asset);
  updateViewer();
  viewerViewport.focus({ preventScroll: true });
}

function zoomableImage() {
  return [...viewerMedia.querySelectorAll('img:not([hidden]), canvas[data-preview-seed]:not([hidden])')]
    .find(image => window.previewTransitions.imageSize(image)) || null;
}

function fitImageScale(rect, width, height) {
  return Math.min(Math.max(1, rect.width - 12) / width, Math.max(1, rect.height - 4) / height);
}

function zoomGeometry(image) {
  const rect = viewerViewport.getBoundingClientRect();
  const seedAsset = image.dataset.previewSeed ? currentViewerAsset() : null;
  const size = window.previewTransitions.imageSize(image);
  const imageRatio = mediaRatio(size.width, size.height);
  const assetRatio = mediaRatio(seedAsset?.width, seedAsset?.height);
  const useAssetSize = !!assetRatio && Math.abs(assetRatio / imageRatio - 1) < 0.02;
  const naturalWidth = useAssetSize ? seedAsset.width : size.width;
  const naturalHeight = useAssetSize ? seedAsset.height : size.height;
  const fit = fitImageScale(rect, naturalWidth, naturalHeight);
  return { image, rect, naturalWidth, naturalHeight, fit, minimum: Math.min(0.1, fit * 0.22), maximum: Math.max(4, fit * 2) };
}

function constrainPan(geometry) {
  const { rect, naturalWidth, naturalHeight } = geometry;
  const horizontal = Math.abs(naturalWidth * viewer.scale - rect.width) / 2;
  const vertical = Math.abs(naturalHeight * viewer.scale - rect.height) / 2;
  viewer.x = clamp(viewer.x, -horizontal, horizontal);
  viewer.y = clamp(viewer.y, -vertical, vertical);
  return horizontal > 0 || vertical > 0;
}

function queueViewerPaint() {
  if (!zoomFrame) zoomFrame = requestAnimationFrame(time => {
    zoomFrame = 0;
    if (!viewer || !viewer.geometry) return;
    const tween = viewer.tween;
    if (tween) {
      const progress = clamp((time - tween.start) / 155, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const target = tween.mode === 'fit' ? viewer.geometry.fit : 1;
      viewer.scale = tween.scale + (target - tween.scale) * eased;
      viewer.x = tween.x * (1 - eased);
      viewer.y = tween.y * (1 - eased);
      if (progress === 1) {
        viewer.mode = tween.mode;
        viewer.tween = null;
      } else queueViewerPaint();
    }
    paintViewerGeometry();
  });
}

function paintViewerGeometry() {
  const geometry = viewer?.geometry;
  if (!geometry) return;
  const { image, fit, minimum, maximum } = geometry;
  viewerViewport.classList.toggle('can-pan', constrainPan(geometry));
  image.style.transform = `translate(-50%, -50%) translate3d(${viewer.x}px,${viewer.y}px,0) scale(${viewer.scale / fit})`;
  const underlay = viewerMedia.querySelector('.viewer-photo-underlay');
  if (underlay) {
    underlay.style.width = image.style.width;
    underlay.style.height = image.style.height;
    underlay.style.transform = image.style.transform;
  }
  const live = image.closest('.live-photo')?.querySelector('.live-photo-motion:not([hidden])');
  if (live) {
    live.classList.add('viewer-image');
    live.style.width = image.style.width;
    live.style.height = image.style.height;
    live.style.transform = image.style.transform;
  }
  for (const [button, mode] of [['viewer-fit', 'fit'], ['viewer-actual', 'actual']]) {
    const control = byId(button);
    const pressed = String(viewer.mode === mode);
    if (control.getAttribute('aria-pressed') !== pressed) control.setAttribute('aria-pressed', pressed);
  }
  const slider = byId('viewer-zoom');
  const value = Math.round(100 * Math.log(viewer.scale / minimum) / Math.log(maximum / minimum));
  if (slider.valueAsNumber !== value) slider.value = value;
  const percent = `${Math.round(viewer.scale * 100)}%`;
  if (slider.getAttribute('aria-valuetext') !== percent) {
    slider.setAttribute('aria-valuetext', percent);
    byId('viewer-zoom-value').textContent = percent;
  }
}

function updateViewerGeometry() {
  if (!viewer) return;
  const image = zoomableImage();
  byId('viewer-zoom-controls').hidden = !image;
  if (!image) {
    viewer.geometry = null;
    viewerViewport.classList.remove('can-pan');
    return;
  }
  const geometry = zoomGeometry(image);
  if (geometry.rect.width < 1 || geometry.rect.height < 1) return;
  const { naturalWidth: width, naturalHeight: height, rect, fit } = geometry;
  const previous = viewer.imageSize;
  if (viewer.mode === 'manual' && previous && (previous.width !== width || previous.height !== height)) {
    const ratio = fit / fitImageScale(rect, previous.width, previous.height);
    viewer.scale *= ratio;
    if (viewer.tween) viewer.tween.scale *= ratio;
  }
  viewer.imageSize = { width, height };
  viewer.geometry = geometry;
  if (viewer.mode === 'fit') viewer.scale = geometry.fit;
  if (viewer.mode === 'actual') viewer.scale = 1;
  viewer.scale = clamp(viewer.scale, geometry.minimum, geometry.maximum);
  image.classList.add('viewer-image');
  image.style.width = `${geometry.naturalWidth * geometry.fit}px`;
  image.style.height = `${geometry.naturalHeight * geometry.fit}px`;
  paintViewerGeometry();
}

function setViewerScale(target, point) {
  const geometry = viewer?.geometry;
  if (!geometry || viewer.closing) return;
  viewer.tween = null;
  cancelViewerPageMotion();
  if (viewerMotion) cancelViewerMotion();
  const { minimum, maximum, rect } = geometry;
  const next = clamp(target, minimum, maximum);
  if (point) {
    const x = point.clientX - rect.left - rect.width / 2;
    const y = point.clientY - rect.top - rect.height / 2;
    const multiplier = next / viewer.scale;
    viewer.x = x - (x - viewer.x) * multiplier;
    viewer.y = y - (y - viewer.y) * multiplier;
  }
  viewer.mode = 'manual';
  viewer.scale = next;
  constrainPan(geometry);
  queueViewerPaint();
}

function setViewerMode(mode) {
  const geometry = viewer?.geometry;
  if (!geometry || viewer.closing) return;
  cancelViewerMotion();
  cancelViewerPageMotion();
  const target = mode === 'fit' ? geometry.fit : 1;
  if (reduceMotion.matches) {
    viewer.mode = mode;
    viewer.scale = target;
    viewer.tween = null;
    viewer.x = viewer.y = 0;
  } else {
    viewer.tween = { mode, start: performance.now(), scale: viewer.scale, x: viewer.x, y: viewer.y };
    viewer.mode = 'manual';
  }
  queueViewerPaint();
}

function toggleViewerFocus() {
  if (!viewer) return;
  viewer.focus = !viewer.focus;
  workspace.classList.toggle('viewer-focus', viewer.focus);
  byId('viewer-focus').setAttribute('aria-pressed', String(viewer.focus));
  updateInspectorVisibility();
}

new ResizeObserver(updateViewerGeometry).observe(viewerViewport);
let swipeX=0, swipeAt=0, swipeSent=false;
let chromeIdle;
function wakeControls(){
  viewerViewport.classList.remove('idle');
  clearTimeout(chromeIdle);
  chromeIdle=setTimeout(()=>viewerViewport.classList.add('idle'),2000);
}
viewerViewport.addEventListener('pointermove',wakeControls,{passive:true});
viewerViewport.addEventListener('wheel', event => {
  if (!viewer?.geometry || viewer.closing || event.target.closest('button, video, audio')) return;
  event.preventDefault();
  if(!event.ctrlKey && viewer.mode==='fit' && Math.abs(event.deltaX)>Math.abs(event.deltaY)) {
    const now=performance.now();
    if(now-swipeAt>155){swipeX=0;swipeSent=false;}
    swipeAt=now;swipeX+=event.deltaX;
    if(!swipeSent && Math.abs(swipeX)>48){moveViewer(Math.sign(swipeX));swipeSent=true;}
    return;
  }
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 90 : 1);
  setViewerScale(viewer.scale * Math.exp(-delta * 0.0025), event);
}, { passive: false });

viewerViewport.addEventListener('pointerdown', event => {
  if (!viewer || viewer.closing || event.button !== 0 || !viewerViewport.classList.contains('can-pan') ||
      event.target.closest('button, input, video, audio')) return;
  viewer.tween = null;
  viewer.pan = { id: event.pointerId, x: event.clientX - viewer.x, y: event.clientY - viewer.y };
  viewerViewport.setPointerCapture(event.pointerId);
  viewerViewport.classList.add('is-panning');
  event.preventDefault();
});
viewerViewport.addEventListener('pointermove', event => {
  if (viewer?.pan?.id !== event.pointerId) return;
  viewer.mode = 'manual';
  viewer.x = event.clientX - viewer.pan.x;
  viewer.y = event.clientY - viewer.pan.y;
  queueViewerPaint();
});
viewerViewport.addEventListener('lostpointercapture', event => {
  if (viewer?.pan?.id === event.pointerId) viewer.pan = null;
  viewerViewport.classList.remove('is-panning');
});

async function editEagleAsset(asset, changes, expected, onSaved) {
  const result = await bridge.editEagleAsset(asset.sourceLibraryId, asset.sourceAssetId, changes, expected);
  if (result?.ok) onSaved?.();
  if (result?.state) setState(result.state);
  return result;
}

async function setAssetRating(asset, value, { field, onSaved } = {}) {
  const targets = photoStacks.badges.get(asset.id) > 1 ? await stackEditTargets(asset, '评分') : [asset];
  if (!targets.length) return;
  if (asset.sourceKind !== 'eagle') {
    const result = await organizer.setRatings(targets, value);
    if (result?.ok && !(result.pending > 0)) onSaved?.();
    return;
  }
  if ((targets.length === 1 && value === (asset.rating ?? 0)) || inspectorWrites.has(asset.id)) return;
  inspectorWrites.add(asset.id);
  const controls = [...(field?.querySelectorAll('button') ?? [])];
  controls.forEach(button => { button.disabled = true; });
  try {
    const result = targets.length === 1
      ? await editEagleAsset(asset, { rating: value }, { rating: asset.rating ?? 0 }, onSaved)
      : await saveStackMetadata(targets, { rating: value });
    if (targets.length > 1 && result?.ok) onSaved?.();
    showToast(result?.ok ? '评分已写回 Eagle。' : result?.message || '无法更新 Eagle 评分。');
  } catch { showToast('无法更新 Eagle 评分。'); }
  finally {
    inspectorWrites.delete(asset.id);
    controls.forEach(button => { button.disabled = false; });
    selectionKey = '';
    renderInspector();
  }
}

function inspectorRating(asset) {
  const field = node('dd', 'inspector-rating');
  field.dataset.value=String(asset.rating||0);
  field.setAttribute('role', 'group');
  field.setAttribute('aria-label', '评分');
  const setRating = value => setAssetRating(asset, value, { field });
  for (let value = 1; value <= 5; value++) {
    const star = makeButton('', 'star', 'icon-button inspector-star', () => void setRating(value));
    star.dataset.quickAction = `rating-${value}`;
    star.setAttribute('aria-pressed', String(asset.rating === value));
    star.setAttribute('aria-label', `设为 ${value} 星`);
    star.title = `${value} 星`;
    star.classList.toggle('is-filled', value <= asset.rating);
    field.append(star);
  }
  if (asset.rating) {
    const clear = makeButton('清除', null, 'status-button inspector-rating-clear', () => void setRating(0));
    clear.dataset.quickAction = 'rating-clear';
    clear.setAttribute('aria-label', '清除评分');
    field.append(clear);
  }
  return field;
}

function disposeInspectorAudio() {
  const audio = preview.querySelector('.preview-stage > audio');
  if (!audio) return;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

const inspectorDrafts = new Map();
const inspectorWrites = new Set();
const inspectorPalettes = new Map();
let mountedInspectorEditor;

function inspectorValues(asset) {
  const prefix = `${asset.sourceLibraryId}:`;
  return {
    name: asset.name || '', tags: asset.tags || [], note: asset.note || '', sourceURL: asset.sourceURL || '',
    collectionIds: asset.collectionIds.map(id => id.startsWith(prefix) ? id.slice(prefix.length) : id).sort(),
  };
}

function inspectorCatalog(asset, snapshot = state) {
  return snapshot.catalogs?.find(entry => entry.libraryId === asset.sourceLibraryId) ??
    (snapshot.activeLibraryId === asset.sourceLibraryId ? { library: snapshot.library } : {});
}

function inspectorObserved(asset, snapshot = state) {
  const { library } = inspectorCatalog(asset, snapshot);
  const saved = library?.assets.find(item => item.id === asset.sourceAssetId);
  return saved && { ...asset, ...saved, id: asset.id };
}

function inspectorFieldValue(editor, field) {
  return editor.fields[field] ?? editor.submitted?.[field] ?? editor.queued?.[field] ?? editor.base[field];
}

function updateInspectorDraft(editor) {
  const id = editor.asset.id;
  if (Object.keys(editor.fields).length || editor.newTag !== undefined || editor.submitted || editor.queued) {
    inspectorDrafts.set(id, editor);
  } else inspectorDrafts.delete(id);
  editor.refresh?.();
}

function changeInspectorField(editor, field, value) {
  const previous = editor.submitted?.[field] ?? editor.queued?.[field] ?? editor.base[field];
  if (JSON.stringify(previous) === JSON.stringify(value)) delete editor.fields[field];
  else editor.fields[field] = value;
  editor.error = '';
  editor.saved = false;
  updateInspectorDraft(editor);
  scheduleInspectorSave(editor);
}

function inspectorFieldError(editor, field, value) {
  const eagle = editor.asset.sourceKind === 'eagle';
  if (field === 'name' && !value.replace(/[\p{Cc}\p{Cs}]/gu, '').trim()) return '请填写素材名称。';
  if (field === 'name' && eagle && /[<>:"/\\|?*\p{Cc}]/u.test(value)) return '名称含有 Eagle 不支持的字符。';
  if (field === 'sourceURL' && (!validInspectorURL(value) || (eagle && value.length > 4096))) {
    return '请输入有效的 HTTP 或 HTTPS 网页网址。';
  }
  return '';
}

function scheduleInspectorSave(editor, immediate = false) {
  clearTimeout(editor.timer);
  if (editor.submitted || editor.queued || editor.error ||
      !Object.keys(editor.fields).some(field => !editor.composing.has(field))) return;
  // Avoid taking focus while the user is still writing a name or a note.
  if (!immediate && photoStacks.badges.get(editor.asset.id) > 1 &&
      Object.hasOwn(editor.fields, document.activeElement?.name)) return;
  if (immediate) void saveInspectorDraft(editor);
  else editor.timer = setTimeout(() => void saveInspectorDraft(editor), 500);
}

function inspectorPatch(base, values, eagle) {
  const patch = { ...values };
  if ('sourceURL' in patch) patch.sourceURL ||= null;
  if (eagle) return patch;
  for (const [field, add, remove, key] of [
    ['collectionIds', 'addCollectionIds', 'removeCollectionIds', value => value],
    ['tags', 'addTags', 'removeTags', value => value.normalize('NFC').toLowerCase()],
  ]) {
    if (!(field in values)) continue;
    const previous = new Set(base[field].map(key));
    const wanted = new Set(values[field].map(key));
    patch[add] = values[field].filter(value => !previous.has(key(value)));
    patch[remove] = base[field].filter(value => !wanted.has(key(value)));
    delete patch[field];
  }
  return patch;
}

function acknowledgeInspectorFields(editor, sent, saved) {
  for (const key of Object.keys(sent)) {
    if ((key === 'collectionIds' || key === 'tags') && key in editor.fields) {
      const identity = key === 'tags' ? value => value.normalize('NFC').toLowerCase() : value => value;
      const previous = new Set(sent[key].map(identity));
      const wanted = new Set(editor.fields[key].map(identity));
      const values = new Map(saved[key].filter(value => !previous.has(identity(value)) || wanted.has(identity(value)))
        .map(value => [identity(value), value]));
      for (const value of editor.fields[key]) {
        if (!previous.has(identity(value))) values.set(identity(value), value);
      }
      editor.fields[key] = [...values.values()];
      if (key === 'collectionIds') editor.fields[key].sort();
    }
    if (JSON.stringify(editor.fields[key]) === JSON.stringify(saved[key])) delete editor.fields[key];
    editor.base[key] = saved[key];
  }
}

async function saveInspectorDraft(editor) {
  const sent = Object.fromEntries(Object.entries(editor.fields).filter(([key, value]) =>
    !editor.composing.has(key) && !inspectorFieldError(editor, key, value)));
  if (!Object.keys(sent).length || editor.submitted || editor.queued || editor.error) return;
  const { asset } = editor;
  const current = inspectorObserved(asset);
  const entry = state.libraries.find(item => item.id === asset.sourceLibraryId);
  const gate = current && inspectorEditGate(current);
  if (!current || !entry || entry.libraryId !== editor.libraryIdentity || gate) {
    editor.error = gate?.text || '素材或素材库已变化，暂时无法保存。';
    updateInspectorDraft(editor);
    return;
  }
  const eagle = asset.sourceKind === 'eagle';
  const patch = inspectorPatch(editor.base, sent, eagle);
  const expected = eagle && Object.fromEntries(Object.keys(sent).map(key => [key, editor.base[key]]));
  const previousRevision = inspectorCatalog(asset).revision;
  editor.submitted = sent;
  for (const key of Object.keys(sent)) delete editor.fields[key];
  updateInspectorDraft(editor);
  try {
    const fields = { name: '名称', tags: '标签', note: '备注', sourceURL: '来源网址', collectionIds: '集合' };
    const targets = photoStacks.badges.get(asset.id) > 1
      ? await stackEditTargets(asset, Object.keys(sent).map(key => fields[key]).join('、')) : [asset];
    if (!targets.length) return;
    const result = targets.length > 1 ? await saveStackMetadata(targets, inspectorPatch(editor.base, sent, false))
      : eagle ? await editEagleAsset(asset, patch, expected)
      : await mutateLocal(asset.sourceLibraryId, { action: 'edit', ids: [asset.sourceAssetId], ...patch });
    if (!result?.ok) throw new Error(result?.message || '资料保存失败，请重试。');
    if (result.pending > 0) {
      editor.queued = sent;
      editor.queuedRevision = result.state ? inspectorCatalog(asset, result.state).revision : previousRevision;
    }
    else {
      const authoritative = result.state && inspectorObserved(asset, result.state);
      const saved = authoritative ? inspectorValues(authoritative) : sent;
      acknowledgeInspectorFields(editor, sent, saved);
      editor.saved = true;
    }
  } catch (problem) {
    Object.assign(editor.fields, { ...sent, ...editor.fields });
    editor.error = problem?.message || '资料保存失败，请重试。';
    if (mountedInspectorEditor?.editor !== editor) showToast(`「${asset.name}」的资料尚未保存。`);
  } finally {
    editor.submitted = null;
    if (editor.queued) reconcileInspectorWrites();
    updateInspectorDraft(editor);
    if (mountedInspectorEditor?.editor === editor && !editor.composing.size) {
      renderInspector();
    }
    scheduleInspectorSave(editor);
  }
}

function reconcileInspectorWrites() {
  for (const editor of inspectorDrafts.values()) {
    if (!editor.queued) continue;
    const { asset } = editor;
    const entry = state.libraries.find(item => item.id === asset.sourceLibraryId);
    const current = inspectorObserved(asset);
    if (!current || entry?.status !== 'available' || entry.libraryId !== editor.libraryIdentity ||
        entry.syncLogIncomplete || entry.writeStatus?.pending !== 0) continue;
    const saved = inspectorValues(current);
    if (inspectorCatalog(asset).revision === editor.queuedRevision &&
        Object.entries(editor.queued).some(([key, value]) => JSON.stringify(saved[key]) !== JSON.stringify(value))) continue;
    acknowledgeInspectorFields(editor, editor.queued, saved);
    editor.queued = null;
    editor.saved = true;
    updateInspectorDraft(editor);
    scheduleInspectorSave(editor);
  }
}

function leaveInspectorEditor(assetId) {
  if (!mountedInspectorEditor || mountedInspectorEditor.editor.asset.id === assetId) return;
  const { editor, flushTag } = mountedInspectorEditor;
  mountedInspectorEditor = undefined;
  flushTag();
  scheduleInspectorSave(editor, true);
  editor.refresh = null;
}

// Visual selection uses small, revision-keyed samples only. No originals are rewritten.
const studioFeatures = new Map();
function studioDescribe(image, rect = [0,0,1,1]) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.drawImage(image,rect[0]*image.width,rect[1]*image.height,rect[2]*image.width,rect[3]*image.height,0,0,32,32);
  const p = ctx.getImageData(0,0,32,32).data;
  let count=0, light=0, sq=0, sat=0, warm=0, edges=0, last=0, transparent=0;
  const colors=Array(64).fill(0), grid=Array(16).fill(0);
  for(let i=0;i<1024;i++){
    const j=i*4, r=p[j]/255,g=p[j+1]/255,b=p[j+2]/255;
    if(p[j+3]<245) transparent++;
    if(!p[j+3])continue;
    const l=.2126*r+.7152*g+.0722*b, max=Math.max(r,g,b);
    light+=l;sq+=l*l;warm+=r-b;sat+=max?(max-Math.min(r,g,b))/max:0;
    if(i%32)edges+=Math.abs(l-last);
    last=l;count++;
    grid[(i>>8)*4+((i%32)>>3)]+=l/64;
    colors[(p[j]>>6)*16+(p[j+1]>>6)*4+(p[j+2]>>6)]++;
  }
  if(!count)throw Error('完全透明');
  light/=count;
  return {light,contrast:Math.sqrt(Math.max(0,sq/count-light*light)),sat:sat/count,warm:warm/count,edges:edges/count,
    transparent:transparent/1024,dominant:Math.max(...colors)/count,colors:colors.map(x=>x/count),grid};
}
function studioDistance(a,b,mode){
  const delta=k=>a[k].reduce((n,x,i)=>n+Math.abs(x-b[k][i]),0);
  const color=delta('colors')/2, shape=delta('grid')/16, texture=Math.abs(a.edges-b.edges)+Math.abs(a.contrast-b.contrast);
  return ({配色:color,构图:shape,纹理:texture})[mode] ?? (color+shape+texture)/3;
}
function studioMatch(f,k){
  return ({明亮:f.light>.65,暗调:f.light<.35,高饱和:f.sat>.52,低饱和:f.sat<.22,暖调:f.warm>.08,冷调:f.warm<-.08,
    高反差:f.contrast>.23,柔和:f.contrast<.14,极简:f.edges<.05,丰富纹理:f.edges>.13,透明背景:f.transparent>.03,主色过半:f.dominant>.5})[k];
}
async function studioImage(a,t,signal){
  const i=new Image();
  i.crossOrigin='anonymous';
  let url;
  try{
    if(a.kind==='video' && !window.jiancangTauriPlatform?.fetchThumbnail)throw Error('无法取帧');
    if(a.kind==='video'){
      const res=await window.jiancangTauriPlatform.fetchThumbnail(assetURL('thumbnail',a),{seekAt:Math.floor(t*1000),signal});
      if(!res.ok)throw Error('无法取帧');
      i.src=url=URL.createObjectURL(await res.blob());
    }else i.src=assetURL('board-image',a);
    await i.decode();
    return i;
  }finally{if(url)URL.revokeObjectURL(url);}
}
async function studioSheet(rows,options,format,signal){
  return pickSheet.render(rows.map((row,i) => ({...row,n:i+1})),options,format,signal,
    ({a,t},signal) => studioImage(a,t,signal));
}
function openStudio(initial){
  const dialog=node('dialog','jc-studio'),head=node('div','js-row'),refs=node('div','js-refs'),filters=node('div','js-row'),
    tools=node('div','js-row'),options=node('div','js-row'),results=node('div','js-grid'),status=node('div','js-status');
  dialog.setAttribute('aria-label','视觉选片');status.setAttribute('role','status');
  const signalOwner=new AbortController(),signal=signalOwner.signal;
  const pool=visibleAssets.filter(a=>!a.trashed&&!a.importing&&['image','video'].includes(a.kind));
  let picks=[],references=[],hits=[],cursor=0,run=0,zoom=1,pan=[50,50],comparing=false,skipped=0;
  const btn=(parent,label,action)=>{
    const el=node('button','outline-button',label);el.type='button';el.onclick=action;parent.append(el);return el;
  };
  const select=(parent,title,values,onchange)=>{
    const el=node('select');el.setAttribute('aria-label',title);
    for(const v of values)el.add(new Option(v,v));el.onchange=onchange;parent.append(el);return el;
  };
  const input=(parent,label,value)=>{
    const el=node('input');el.placeholder=label;el.setAttribute('aria-label',label);el.value=value;parent.append(el);return el;
  };
  const active=new Set(),labels=['明亮','暗调','高饱和','低饱和','暖调','冷调','高反差','柔和','极简','丰富纹理','透明背景','主色过半'];
  const strip=node('div','js-row');
  head.append(node('strong','','视觉选片'));
  const text=input(head,'名称、标签或备注','');
  const hints=node('datalist');hints.id='studio-hints';text.setAttribute('list',hints.id);head.append(hints);
  for(const a of pool.slice(0,30))hints.append(new Option(a.name));
  function reset(){run++;cursor=0;hits=[];skipped=0;comparing=false;render();status.textContent='条件已变更，点击查找更新结果';}
  text.oninput=reset;
  btn(head,'查找',()=>scan(true));btn(head,'继续分析',()=>scan(false));btn(head,'暂停',()=>{run++;status.textContent='已暂停 · '+cursor;render();});
  btn(head,'关闭',()=>dialog.close());
  for(const k of labels){
    const b=btn(filters,k,()=>{if(active.has(k))active.delete(k);else active.add(k);b.setAttribute('aria-pressed',String(active.has(k)));reset();});
  }
  btn(filters,'保存筛选',()=>{localStorage.setItem('jc.visual.filters',JSON.stringify([...active]));status.textContent='已保存到本机';});
  btn(filters,'恢复筛选',()=>{const saved=JSON.parse(localStorage.getItem('jc.visual.filters')||'[]');for(const b of filters.children)if(labels.includes(b.textContent)&&active.has(b.textContent)!==saved.includes(b.textContent))b.click();});
  async function addRef(row){
    if(references.length>=4){status.textContent='最多四张参考图';return;}
    const ref={...row,w:1,mode:'综合',rect:[0,0,1,1]};references.push(ref);reset();
    const box=node('div','js-ref'),c=node('canvas');box.append(c);refs.append(box);
    const controls=node('div','js-row');box.append(controls);
    select(controls,'参考维度',['综合','配色','构图','纹理'],e=>{ref.mode=e.target.value;reset();});
    select(controls,'权重',['1','2','3','排除'],e=>{ref.w=Number(e.target.value)||-1;reset();});
    btn(controls,'←',()=>{const i=references.indexOf(ref);if(i>0){references.splice(i,1);references.splice(i-1,0,ref);refs.insertBefore(box,box.previousElementSibling);}});
    btn(controls,'×',()=>{references=references.filter(x=>x!==ref);box.remove();reset();});
    try{
      let image=await studioImage(row.a,row.t,signal);
      if(row.a.kind==='video' && row.a.duration>0){
        const position=node('input');position.type='range';position.min='0';position.step='.1';position.max=String(Math.max(0,row.a.duration-.05));position.value=String(row.t);
        const time=node('span','',row.t.toFixed(1)+'s');position.setAttribute('aria-label','参考帧时间');controls.append(position,time);
        position.oninput=()=>{time.textContent=(+position.value).toFixed(1)+'s';};
        position.onchange=async()=>{const t=+position.value;ref.f=null;reset();try{
          const frame=await studioImage(row.a,t,signal);if(t!==+position.value)return;image=frame;ref.t=t;draw();
        }catch{status.textContent='取帧失败，请调整时间';}};
      }
      const scale=360/Math.max(image.width,image.height);c.width=Math.max(1,Math.round(image.width*scale));c.height=Math.max(1,Math.round(image.height*scale));
      function draw(){
        c.getContext('2d').drawImage(image,0,0,c.width,c.height);
        const g=c.getContext('2d');g.strokeStyle='#ff804f';g.lineWidth=4;
        const [x,y,w,h]=ref.rect;g.strokeRect(x*c.width,y*c.height,w*c.width,h*c.height);
        ref.f=studioDescribe(image,ref.rect);
      }
      const point=e=>{const r=c.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];};
      let start;
      c.onpointerdown=e=>{start=point(e);c.setPointerCapture(e.pointerId);};
      c.onpointermove=e=>{if(!start)return;const [x,y]=point(e),w=Math.abs(x-start[0]),h=Math.abs(y-start[1]);
        if(w>.025&&h>.025){ref.rect=[Math.min(x,start[0]),Math.min(y,start[1]),w,h];try{draw();}catch{ref.f=null;}}};
      c.onpointerup=c.onpointercancel=()=>{start=null;reset();};
      btn(controls,'全图',()=>{ref.rect=[0,0,1,1];draw();reset();});
      draw();
    }catch{status.textContent='无法读取参考图，请移除后重试';}
  }
  async function scan(fresh){
    if(references.some(r=>!r.f)){status.textContent='参考图还未就绪';return;}
    if(fresh)reset();
    if(cursor>=pool.length)return;
    const stamp=++run,limit=Math.min(pool.length,cursor+200),q=text.value.toLowerCase().trim().split(/\s+/);
    comparing=false;
    for(;cursor<limit;cursor++){
      if(run!==stamp)return;
      const a=pool[cursor];
      if(!q.every(k=>[a.name,a.note,...(a.tags||[])].join(' ').toLowerCase().includes(k)))continue;
      let best;
      const times=a.kind==='video'&&a.duration>0?[.1,.5,.9].map(v=>a.duration*v):[0];
      for(const t of times){
        try{
          const key=JSON.stringify([previewKey(a),t]);
          let f=studioFeatures.get(key);
          if(!f){const im=await studioImage(a,t,signal);if(run!==stamp)return;f=studioDescribe(im);
            if(studioFeatures.size>=4096)studioFeatures.delete(studioFeatures.keys().next().value);
            studioFeatures.set(key,f);}
          if(![...active].every(k=>studioMatch(f,k)))continue;
          const score=references.reduce((s,r)=>s+r.w*studioDistance(r.f,f,r.mode),0);
          if(!best||score<best.score)best={a,t,score,f};
        }catch{if(run!==stamp)return;skipped++;}
      }
      if(best)hits.push(best);
      if(cursor%16===0){cursor++;status.textContent='分析中 '+(cursor+1)+' / '+pool.length;await new Promise(r=>setTimeout(r,1));if(run!==stamp)return;cursor--;}
    }
    hits.sort((a,b)=>a.score-b.score);render();
    status.textContent='已分析 '+cursor+' / '+pool.length+' · 匹配 '+hits.length+' · 未读样本 '+skipped+(hits.length?'':' · 尝试放宽条件');
  }
  let shown=48;
  function paint(){
    for(const el of results.querySelectorAll('.js-image img'))el.style.transform='translate('+(pan[0]-50)+'%,'+(pan[1]-50)+'%) scale('+zoom+')';
  }
  function render(){
    const top=results.scrollTop;
    results.replaceChildren();results.classList.toggle('compare',comparing);
    strip.replaceChildren(node('strong','','已选 '+picks.length));
    btn(strip,'清空选择',()=>{picks=[];comparing=false;render();});
    btn(strip,'对比前四张',()=>{if(picks.length<2){status.textContent='至少选两张';return;}comparing=true;render();});
    btn(strip,'返回结果',()=>{comparing=false;render();});
    for(const n of [1,2,4])btn(strip,n+'×',()=>{zoom=n;pan=[50,50];paint();});
    for(const row of (comparing?picks.slice(0,4):hits.slice(0,shown))){
      const {a,t}=row,card=node('article'),stage=node('div','js-image'),bar=node('div','js-row');
      card.append(stage,node('div','js-name',a.name+(a.kind==='video'?' · '+t.toFixed(1)+'s':'')),bar);results.append(card);
      const i=node('img');i.draggable=false;stage.append(i);
      if(a.kind==='video')studioImage(a,t,signal).then(im=>{i.replaceWith(im);im.draggable=false;paint();}).catch(()=>stage.textContent='无法取帧');
      else i.src=assetURL(comparing?'board-image':'thumbnail',a);
      let drag;
      stage.onpointerdown=e=>{drag=[e.clientX,e.clientY,...pan];stage.setPointerCapture(e.pointerId);};
      stage.onpointermove=e=>{if(!drag)return;pan=[0,1].map(j=>Math.max(0,Math.min(100,drag[j+2]+((j?e.clientY:e.clientX)-drag[j])*100/(j?stage.clientHeight:stage.clientWidth))));paint();};
      stage.onpointerup=stage.onpointercancel=()=>{drag=null;};
      const picked=picks.find(x=>x.a.id===a.id);
      btn(bar,picked?'移除':'选入',()=>{if(picked)picks=picks.filter(x=>x!==picked);else if(picks.length<60)picks.push(row);else status.textContent='每批最多 60 张';render();});
      btn(bar,'参考',()=>addRef(row));
      btn(bar,'打开',()=>{dialog.close();if(a.kind==='video')window.setJianCangVideoTime(a.id,t);openViewer(a,continuous.focus(a.id));});
      if(comparing){
        btn(bar,'置顶',()=>{picks=[row,...picks.filter(r=>r!==row)];render();});
        btn(bar,'收藏',()=>toggleFavoriteAsset(a));
        select(bar,'评分',[String(a.rating||0),1,2,3,4,5,0],e=>setAssetRating(a,+e.target.value));
        card.append(node('small','',(a.width||'?')+' × '+(a.height||'?')+' · '+Math.round((a.size||a.byteCount||0)/1024)+' KB'));
        if(a.kind==='image')card.append(inspectorHistogram(a),inspectorPalette(a,[]));
      }
    }
    if(!comparing&&hits.length>shown)btn(results,'显示更多',()=>{shown+=48;render();});
    results.scrollTop=top;paint();
  }
  const title=input(options,'样张标题','选片样张'),mark=input(options,'水印',''),cols=select(options,'列数',['3','2','4','5']),gap=select(options,'间距',['12','0','24']),bg=select(options,'背景',['浅色','深色']);
  try{const pref=JSON.parse(localStorage.getItem('jc.visual.layout'));if(pref){for(const el of [cols,gap,bg])if([...el.options].some(o=>o.value===pref[el.ariaLabel]))el.value=pref[el.ariaLabel];}}catch{}
  for(const format of ['png','pdf'])btn(options,'导出 '+format.toUpperCase(),async e=>{
    if(!picks.length){status.textContent='请先选择素材';return;}
    const button=e.currentTarget;button.disabled=true;
    try{
      localStorage.setItem('jc.visual.layout',JSON.stringify(Object.fromEntries([cols,gap,bg].map(el=>[el.getAttribute('aria-label'),el.value]))));
      status.textContent='正在生成样张…';
      const payload=await studioSheet([...picks],{title:title.value.trim()||'选片样张',mark:mark.value,cols:+cols.value,gap:+gap.value,dark:bg.value==='深色'},format,signal);
      const r=await bridge.exportBoard(payload);status.textContent=r?.ok||r===true?'已导出':r?.cancelled?'已取消':'导出失败';
    }catch(e){status.textContent=e.message;}finally{button.disabled=false;}
  });
  dialog.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.key==='Enter'&&event.target===text)scan(true);
    if(event.target===dialog||event.target.tagName==='BUTTON'){
      if(event.key==='+'||event.key==='-'){zoom=Math.min(4,Math.max(1,zoom*(event.key==='+'?2:.5)));paint();}
    }
  });
  dialog.append(head,filters,refs,status,strip,results,options);
  dialog.onclose=()=>{run++;signalOwner.abort();dialog.remove();};document.body.append(dialog);dialog.showModal();
  picks=initial.map(a=>assetById.get(a.id)).filter(a=>pool.includes(a)).slice(0,60).map(a=>({a,t:0}));
  for(const r of picks.slice(0,4))addRef(r);
  hits=pool.slice(0,48).map(a=>({a,t:0}));render();
  status.textContent='拖动参考图框选 · 每次分析当前范围 200 项 · 视频按时长取三帧';
}

function inspectorHistogram(asset, frame) {
  const panel = node('details', 'tone-histogram');
  const status = node('div');
  status.setAttribute('role', 'status');
  const placeholder = node('div', 'tone-placeholder');
  placeholder.setAttribute('aria-hidden', 'true');
  const canvas = node('canvas');
  canvas.width = 768;
  canvas.height = 144;
  canvas.setAttribute('role', 'img');
  const ctx = canvas.getContext('2d');
  const paths = new Map();
  const {keys, colors} = inspectorColorMotion;
  let result, loading = false;
  const labels = ['红色','绿色','蓝色','亮度'];
  const controls = node('div', 'tone-channels');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', '独显通道，再点恢复 RGB');
  const mode = node('select');
  mode.setAttribute('aria-label', '直方图通道');
  mode.append(new Option('RGB', 'rgb'), ...keys.map((key, i) => new Option(labels[i], key)));
  mode.value = frame?.mode || 'rgb';
  function selectChannel(key) {
    mode.value = mode.value === key ? 'rgb' : key;
    mode.onchange();
  }
  const dots = keys.slice(0,3).map((key, i) => {
    const dot = node('button', 'tone-dot');
    dot.type = 'button';
    dot.dataset.channel = key;
    dot.style.setProperty('--tone', colors[i]);
    dot.setAttribute('aria-label', '独显' + labels[i] + '通道');
    dot.onclick = () => selectChannel(key);
    return dot;
  });
  controls.append(...dots, mode);
  // Hit the actual filled paths in canvas coordinates, including at non-integer DPI.
  function channelAt(event) {
    if (!result) return null;
    if (mode.value !== 'rgb') return 'rgb';
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * canvas.width / rect.width;
    const y = (event.clientY - rect.top) * canvas.height / rect.height;
    let best = null, top = -1;
    for (const [key, path] of paths) {
      if (!ctx.isPointInPath(path, x, y)) continue;
      // At an overlap choose the closest upper edge above the pointer.
      let low = 0, high = y;
      while (high - low > .125) {
        const mid = (low + high) / 2;
        if (ctx.isPointInPath(path, x, mid)) high = mid;
        else low = mid;
      }
      if (high > top) { best = key; top = high; }
    }
    return best;
  }
  canvas.onclick = event => {
    const key = channelAt(event);
    if (key) selectChannel(key);
  };
  canvas.onpointermove = event => {
    const key = channelAt(event);
    canvas.style.cursor = key ? 'pointer' : 'default';
    canvas.title = !key ? '' : key === 'rgb' ? '恢复 RGB' : '独显' + labels[keys.indexOf(key)] + '通道';
  };

  function setMode() {
    dots.forEach((dot, i) => {
      const active = keys[i] === mode.value;
      dot.setAttribute('aria-pressed', String(active));
      dot.title = active ? '恢复 RGB' : dot.getAttribute('aria-label');
    });
    const rgb = mode.value === 'rgb';
    canvas.setAttribute('aria-label', mode.selectedOptions[0].text + '分布');
    canvas.title = rgb ? '点击色块独显通道' : '恢复 RGB';
    canvas.style.cursor = rgb ? 'default' : 'pointer';

    if (result) inspectorColorMotion.draw(panel,ctx,paths,inspectorColorMotion.plotFor(result.bins, mode.value));
  }
  mode.onchange = setMode;
  const summary = node('summary', '', '直方图');
  let expanded = true;
  try { expanded = localStorage.getItem('jc.histogram') !== 'closed'; } catch {}
  panel.open = expanded;
  if (expanded && frame?.plot) {
    panel.classList.add('has-color-frame');
    panel.setAttribute('aria-busy', 'true');
    controls.inert = true;
    canvas.setAttribute('aria-hidden', 'true');
    status.setAttribute('aria-hidden', 'true');
    if (frame.plotAlpha < 1) canvas.style.opacity = status.style.opacity = frame.plotAlpha;
    status.append(...frame.stats.map(text => node('span', '', text)));
    setMode();
    inspectorColorMotion.draw(panel,ctx,paths,frame.plot);
    panel.append(summary, controls, canvas, status);
  } else panel.append(summary, placeholder, status);

  function unavailable(message) {
    inspectorColorMotion.discard(panel);
    panel.classList.remove('has-color-frame');
    panel.removeAttribute('aria-busy');
    controls.remove();
    canvas.remove();
    summary.after(placeholder);
    status.removeAttribute('aria-hidden');
    status.style.removeProperty('opacity');
    status.textContent = message;
  }
  panel.ontoggle = async () => {
    if (!panel.isConnected) return;
    try { localStorage.setItem('jc.histogram',panel.open?'open':'closed'); } catch {}
    if (!panel.open || loading || result) return;
    loading = true;
    panel.setAttribute('aria-busy', 'true');
    try {
      const key = assetURL('palette-image', asset);
      let value = inspectorHistogramCache.get(key);
      if (!value) {
        const image = await inspectorColorImage(key);
        if (!panel.isConnected || !panel.open) return;
        value = sampleInspectorHistogram(image);
        if (inspectorHistogramCache.size >= 64) inspectorHistogramCache.delete(inspectorHistogramCache.keys().next().value);
        inspectorHistogramCache.set(key,value);
      }
      const {weight, sum, dark, light} = value;
      if (!weight) { unavailable('图片完全透明'); return; }
      result = value;
      if (placeholder.parentNode) placeholder.replaceWith(controls, canvas);
      if (panel.classList.contains('has-color-frame')) inspectorColorMotion.resume(panel, canvas, status);
      controls.inert = false;
      canvas.removeAttribute('aria-hidden');
      status.removeAttribute('aria-hidden');
      panel.removeAttribute('aria-busy');
      setMode();
      const percentage = value => {
        const percent = 100 * value / weight;
        return percent > 0 && percent < .1 ? '<0.1%' : percent.toFixed(1) + '%';
      };
      status.replaceChildren(
        node('span', '', '平均亮度 ' + Math.round(sum/weight)),
        node('span', '', '暗部 ' + percentage(dark)),
        node('span', '', '高光 ' + percentage(light))
      );
      status.title = '按全图缩略图估算 · 暗部 0–63，高光 192–255';
      panel.append(node('small', '', status.title));
    } catch {
      if (panel.isConnected) unavailable('无法读取图片，收起后可重试');
    } finally {
      loading = false;
    }
  };
  return panel;
}

// Only compact measurements survive a read. Both panels can use the same
// in-flight decoded image; no bitmap or full-resolution source is cached.
const inspectorHistogramCache = new Map();
const pendingColorImages = new Map();
function inspectorColorImage(key) {
  if (pendingColorImages.has(key)) return pendingColorImages.get(key);
  const image = makePhoto('');
  image.crossOrigin = 'anonymous';
  image.src = key;
  const read = image.decode().then(() => image).finally(() => {
    if (pendingColorImages.get(key) === read) pendingColorImages.delete(key);
  });
  if (pendingColorImages.size >= 64) pendingColorImages.delete(pendingColorImages.keys().next().value);
  pendingColorImages.set(key, read);
  return read;
}

function sampleInspectorHistogram(image) {
  const scale = Math.min(1, 160 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = node('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const bins = Array.from({length: 4}, () => new Float64Array(64));
  let weight = 0, sum = 0, dark = 0, light = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3] / 255;
    if (!a) continue;
    // Quantize once so the two tail percentages agree with the outer 16 luma bins.
    const y = Math.floor((pixels[i]*2126 + pixels[i+1]*7152 + pixels[i+2]*722 + 5000) / 10000);
    for (let c = 0; c < 3; c++) bins[c][pixels[i+c] >> 2] += a;
    bins[3][y >> 2] += a;
    weight += a;
    sum += a * y;
    if (y <= 63) dark += a;
    if (y >= 192) light += a;
  }
  return {bins, weight, sum, dark, light};
}

function inspectorPalette(asset, indexed, frame) {
  const swatches = node('div', 'inspector-palette');
  swatches.setAttribute('role', 'group');
  swatches.setAttribute('aria-label', '图片色板');
  swatches.hidden = true;
  function show(colors) {
    const valid = colors.filter(color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)).slice(0, 5);
    const alpha = inspectorColorMotion.opacity(swatches.querySelector('.inspector-color-seed'));
    swatches.removeAttribute('aria-busy');
    if (!valid.length) {
      if (!swatches.hidden) swatches.replaceChildren(node('span','inspector-color-label','取色盘'), node('span','palette-state','暂不可用'));
      return;
    }
    swatches.replaceChildren(...valid.map(color => {
      const swatch = node('button', 'inspector-swatch');
      swatch.type = 'button';
      swatch.title = `使用参考色 ${color.toUpperCase()}`;
      swatch.setAttribute('aria-label', swatch.title);
      swatch.setAttribute('aria-haspopup', 'dialog');
      swatch.style.backgroundColor = color;
      swatch.addEventListener('click', () => { if (swatch.isConnected) void visual.openColor(color); });
      return swatch;
    }));
    const menu = node('div', 'collection-menu inspector-palette-menu');
    menu.setAttribute('popover', 'auto');
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', '复制色板格式');
    const copy = makeButton('取色盘', 'copy', 'inspector-palette-copy', () => {
      if (!copy.isConnected) return;
      if (menu.matches(':popover-open')) {
        menu.hidePopover();
        return;
      }
      closeWorkspaceMenus();
      const box = copy.getBoundingClientRect();
      menu.showPopover({ source: copy });
      menu.style.left = `${clamp(box.right - menu.offsetWidth, 8, innerWidth - menu.offsetWidth - 8)}px`;
      menu.style.top = `${clamp(box.bottom + 4, 8, innerHeight - menu.offsetHeight - 8)}px`;
      menu.firstElementChild.focus({ preventScroll: true });
    });
    copy.title = '复制色板';
    copy.setAttribute('aria-expanded', 'false');
    menu.addEventListener('toggle', event => copy.setAttribute('aria-expanded', String(event.newState === 'open')));
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      copy.focus({ preventScroll: true });
    });
    for (const [format, label, confirmation] of [
      ['hex', '复制全部 HEX 色值', '色值已复制'],
      ['png', '复制色板图片', '色板图片已复制'],
    ]) {
      menu.append(makeButton(label, null, '', async () => {
        if (!copy.isConnected) return;
        menu.hidePopover();
        copy.focus({ preventScroll: true });
        try {
          const result = await bridge.copyVisualPalette(valid, format);
          showToast(result?.ok ? confirmation : (result?.message || '色板复制失败，请重试。'));
        } catch {
          showToast('色板复制失败，请重试。');
        }
      }));
    }
    swatches.append(copy, menu);
    inspectorColorMotion.colorize(swatches, frame?.swatches, alpha);
    swatches.hidden = false;
  }
  if (indexed?.length) show(indexed);
  else if ((asset.kind === 'image' || asset.extension === 'livp') && (asset.available || asset.thumbnailAvailable)) {
    swatches.hidden = false;
    swatches.setAttribute('aria-busy', 'true');
    swatches.append(node('span','inspector-color-label','取色盘'));
    inspectorColorMotion.holdSwatches(swatches, frame?.swatches || [], frame?.swatchAlpha);
    void cachedPalette(asset).then(colors => {
      if (swatches.isConnected) show(colors);
    });
  }
  return swatches;
}

// The inspector and comparison share a bounded, in-flight thumbnail decode.
function cachedPalette(asset) {
  const key = assetURL('palette-image', asset);
  if (!inspectorPalettes.has(key)) {
    const colors = inspectorColorImage(key).then(sampleInspectorColors).catch(() => []);
    if (inspectorPalettes.size >= 64) inspectorPalettes.delete(inspectorPalettes.keys().next().value);
    inspectorPalettes.set(key, colors);
    void colors.then(value => {
      if (!value.length && inspectorPalettes.get(key) === colors) inspectorPalettes.delete(key);
    });
  }
  return inspectorPalettes.get(key);
}

function sampleInspectorColors(image) {
  const canvas = node('canvas');
  const scale = Math.min(1, 48 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const buckets = new Map();
  for (let pixel = 0; pixel < data.length; pixel += 4) {
    const alpha = data[pixel + 3] / 255;
    if (alpha < .18) continue;
    const r = data[pixel], g = data[pixel + 1], b = data[pixel + 2];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = buckets.get(key) || [0, 0, 0, 0];
    bucket[0] += alpha;
    bucket[1] += r * alpha;
    bucket[2] += g * alpha;
    bucket[3] += b * alpha;
    buckets.set(key, bucket);
  }
  const colors = [];
  for (const [weight, ...sum] of [...buckets.values()].sort((a, b) => b[0] - a[0])) {
    const color = sum.map(value => Math.round(value / weight));
    if (colors.some(previous => Math.hypot(...color.map((value, channel) => value - previous[channel])) < 47)) continue;
    colors.push(color);
    if (colors.length === 5) break;
  }
  return colors.map(color => '#' + color.map(channel => channel.toString(16).padStart(2, '0')).join(''));
}

function inspectorEditGate(asset) {
  if (asset.trashed) return { text: '从回收站恢复后可编辑资料。' };
  const entry = state.libraries.find(item => item.id === asset.sourceLibraryId);
  if (!entry || entry.status === 'unavailable') return { text: '素材库暂未连接。' };
  if (entry.kind === 'eagle') return entry.eagleWritable ? null : {
    label: '开启双向同步',
    text: '请先在 Eagle 中打开同一个库，然后开启双向同步。',
    open: () => void configureEagleWrite(entry.id, true),
    enableFromTags: false,
  };
  if (entry.kind !== 'jiancang') return isWritable(entry) ? null : { text: '此素材库暂不可编辑。' };
  const sync = (label, text) => ({ label, text, open: () => openSyncPanel(entry.id) });
  if (!entry.format) return sync('查看同步状态', '等待读取同步库格式。');
  if (entry.format !== 6) return sync('查看同步状态',
    '请在 iPhone 或 iPad 的见藏中打开「多端同步 → 原件与云端空间」，点「升级到格式 6」。');
  if (!entry.syncWritable) return sync('开启双向同步', '开启 Windows 写入后可直接编辑这份同步库的资料。');
  const catalog = catalogEntries().find(item => item.libraryId === entry.id)?.library;
  if (catalog?.logIncomplete) return sync('查看同步状态', '等 iCloud 同步完整的变更记录后即可编辑。');
  return null;
}

function inspectorTagField(asset, editor, gate, saving, onChange) {
  const field = node('div', 'inspector-field inspector-field-tags');
  field.dataset.inspectorField = 'tags';
  field.setAttribute('role', 'group');
  field.setAttribute('aria-labelledby', 'inspector-tags-label');
  const label = node('span', '', '标签');
  label.id = 'inspector-tags-label';
  const chips = node('div', 'inspector-tags');
  field.append(label, chips);
  function chipFor(tag) {
    const chip = node('span', 'inspector-tag');
    chip.append(node('span', 'inspector-tag-text', tag));
    return chip;
  }
  function addButton(onClick, title = '添加标签') {
    const button = makeButton('', 'plus', 'inspector-tag-add', onClick);
    button.dataset.quickAction = 'add-tag';
    button.setAttribute('aria-label', title);
    button.title = title;
    button.disabled = saving;
    return button;
  }
  if (gate) {
    if (asset.tags.length) chips.append(...asset.tags.map(chipFor));
    else chips.append(node('span', 'inspector-empty', '未添加标签'));
    if (gate.open && gate.enableFromTags !== false) chips.append(addButton(gate.open, `${gate.label}以添加标签`));
    return { field };
  }

  const { fields } = editor;
  const autosave = !!editor.composing;
  const tagKey = tag => tag.normalize('NFC').toLowerCase();
  const base = new Set(asset.tags.map(tagKey));
  const entry = node('div', 'inspector-tag-entry');
  entry.id = 'inspector-tag-entry';
  const input = node('input', 'inspector-tag-input');
  input.id = 'inspector-tags';
  input.dataset.quickAction = 'new-tag';
  input.setAttribute('aria-label', '新标签');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('autocomplete', 'off');
  input.placeholder = '输入标签';
  input.disabled = saving;
  input.value = editor.newTag ?? '';
  const message = node('p', 'inspector-tag-error');
  message.id = 'inspector-tag-error';
  message.setAttribute('role', 'alert');
  message.hidden = true;
  input.setAttribute('aria-describedby', message.id);
  const options = node('ul', 'inspector-tag-options');
  options.id = 'inspector-tag-options';
  options.setAttribute('role', 'listbox');
  options.setAttribute('aria-label', '已有标签');
  input.setAttribute('aria-controls', options.id);
  let matches = [];
  let activeOption = -1;

  const add = addButton(() => {
    if (entry.hidden) {
      editor.newTag = '';
      updateEntry();
      onChange();
      input.focus();
    } else closeEntry(true);
  });
  add.setAttribute('aria-controls', entry.id);
  const confirm = makeButton('', 'check', 'inspector-tag-confirm', () => commit(true));
  confirm.setAttribute('aria-label', '确认添加标签');
  confirm.title = '确认添加标签';

  function updateEntry() {
    entry.hidden = editor.newTag === undefined;
    add.setAttribute('aria-expanded', String(!entry.hidden));
    confirm.disabled = saving || !input.value.trim();
    renderOptions();
  }

  function closeEntry(restoreFocus) {
    delete editor.newTag;
    input.value = '';
    message.hidden = true;
    input.removeAttribute('aria-invalid');
    updateEntry();
    onChange();
    if (restoreFocus) add.focus();
  }

  function visibleTags() {
    if (autosave) return inspectorFieldValue(editor, 'tags');
    const removed = new Set((fields.removeTags ?? []).map(tagKey));
    const tags = asset.tags.filter(tag => !removed.has(tagKey(tag)));
    const keys = new Set(tags.map(tagKey));
    return tags.concat((fields.addTags ?? []).filter(tag => !keys.has(tagKey(tag))));
  }

  function highlightOption(index) {
    activeOption = index;
    for (const [position, option] of [...options.children].entries()) option.setAttribute('aria-selected', String(position === index));
    if (index >= 0) input.setAttribute('aria-activedescendant', options.children[index].id);
    else input.removeAttribute('aria-activedescendant');
  }

  function useOption(tag) {
    if (input.disabled) return;
    input.value = editor.newTag = tag;
    commit(true);
  }

  function renderOptions() {
    matches = !entry.hidden && !input.disabled && document.activeElement === input
      ? tags.suggestions(asset.sourceLibraryId, input.value, visibleTags()) : [];
    options.replaceChildren(...matches.map((tag, index) => {
      const choice = node('li', 'inspector-tag-option', tag);
      choice.id = `inspector-tag-option-${index}`;
      choice.title = tag;
      choice.setAttribute('role', 'option');
      choice.addEventListener('pointerdown', event => event.preventDefault());
      choice.addEventListener('click', () => useOption(tag));
      return choice;
    }));
    options.hidden = matches.length === 0;
    input.setAttribute('aria-expanded', String(!options.hidden));
    highlightOption(-1);
  }

  function setTag(tag, included) {
    const key = tagKey(tag);
    if (autosave) {
      const next = visibleTags().filter(value => tagKey(value) !== key);
      if (included) next.push(tag);
      changeInspectorField(editor, 'tags', next);
      renderChips();
      return;
    }
    for (const [fieldName, keep] of [['addTags', included && !base.has(key)], ['removeTags', !included && base.has(key)]]) {
      const values = (fields[fieldName] ?? []).filter(value => tagKey(value) !== key);
      if (keep) values.push(tag);
      if (values.length) fields[fieldName] = values;
      else delete fields[fieldName];
    }
    renderChips();
    onChange();
  }

  function renderChips() {
    const before=window.jcInteractions.tagsBefore(chips);
    const tags = visibleTags().map(tag => {
      const chip = chipFor(tag);
      const remove = makeButton('', 'close', 'inspector-tag-remove', () => {
        const next = chip.nextElementSibling?.querySelector('button') ?? add;
        const action = next.dataset.quickAction;
        setTag(tag, false);
        [...chips.querySelectorAll('button')].find(button => button.dataset.quickAction === action)?.focus();
      });
      remove.dataset.quickAction = `remove-tag:${tag}`;
      remove.setAttribute('aria-label', `移除标签：${tag}`);
      remove.title = `移除标签：${tag}`;
      remove.disabled = saving;
      chip.append(remove);
      return chip;
    });
    chips.replaceChildren(...tags, add);
    window.jcInteractions.tagsAfter(chips,before);
  }

  function commit(restoreFocus = false, focusInvalid = true) {
    if (entry.hidden || !input.value.trim()) return true;
    if (autosave && editor.composing.has('new-tag')) return false;
    const tag = input.value.replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim().normalize('NFC');
    const limit = asset.sourceKind === 'local' || asset.sourceKind === 'eagle' ? 256 : 4096;
    const tags = visibleTags();
    let error = '';
    if (!tag || Array.from(tag).length > 128) error = '标签须为 1 到 128 个字符。';
    else if (tags.some(value => tagKey(value) === tagKey(tag))) error = '这个标签已存在。';
    else if (tags.length >= limit) error = `每份素材最多添加 ${limit} 个标签。`;
    if (error) {
      input.setAttribute('aria-invalid', 'true');
      message.textContent = error;
      message.hidden = false;
      if (focusInvalid) input.focus();
      return false;
    }
    setTag(tag, true);
    closeEntry(restoreFocus);
    return true;
  }

  input.addEventListener('input', () => {
    editor.newTag = input.value;
    input.removeAttribute('aria-invalid');
    message.hidden = true;
    updateEntry();
    onChange();
  });
  input.addEventListener('focus', renderOptions);
  input.addEventListener('blur', event => {
    renderOptions();
    if (autosave && !entry.contains(event.relatedTarget) && event.relatedTarget !== add) commit(false, false);
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeEntry(true);
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (activeOption >= 0) useOption(matches[activeOption]);
      else commit(true);
    } else if (matches.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? (activeOption + 1) % matches.length :
        activeOption <= 0 ? matches.length - 1 : activeOption - 1;
      highlightOption(next);
    }
  });
  entry.append(input, confirm, options, message);
  field.append(entry);
  updateEntry();
  renderChips();
  return { field, commit };
}

const inspectorCollectionPickers = new WeakMap();

function inspectorCollectionChoices(libraryId, collections, selected, title, previous) {
  const choices = organizer.collectionChoices(libraryId, orderedCollectionsForLibrary(libraryId, collections), selected, title,
    { filters: true, viewState: previous?.pickers.get(libraryId) });
  choices.group.dataset.inspectorCollectionLibrary = libraryId;
  inspectorCollectionPickers.set(choices.group, {
    refresh: () => choices.reorder(orderedCollectionsForLibrary(libraryId, localCollections(libraryId))),
    readViewState: choices.readViewState,
  });
  return choices;
}

function refreshInspectorCollectionOrder() {
  for (const group of preview.querySelectorAll('[data-inspector-collection-library]')) {
    inspectorCollectionPickers.get(group)?.refresh();
  }
}

function inspectorCollectionView(container) {
  const disclosure = container?.querySelector('.inspector-collections');
  if (!disclosure) return null;
  const pickers = new Map([...disclosure.querySelectorAll('[data-inspector-collection-library]')].map(group =>
    [group.dataset.inspectorCollectionLibrary, inspectorCollectionPickers.get(group)?.readViewState()]));
  return { open: disclosure.open, pickers };
}

function mountInspectorCollectionDisclosure(disclosure, previous, populate) {
  const fill = () => {
    if (disclosure.open && disclosure.childElementCount === 1) populate();
  };
  disclosure.addEventListener('toggle', fill);
  if (!previous?.open) return;
  disclosure.open = true;
  fill();
}

function inspectorEditor(asset, collections, gate, previousCollections) {
  const form = node('form', 'inspector-editor');
  form.dataset.readonly = String(Boolean(gate));
  const libraryId = asset.sourceLibraryId;
  const prefix = libraryId + ':';
  const base = inspectorValues(asset);
  const existing = inspectorDrafts.get(asset.id) ?? mountedInspectorEditor?.editor;
  const editor = existing?.asset.id === asset.id ? existing : { asset, fields: {}, base, composing: new Set(),
    libraryIdentity: state.libraries.find(entry => entry.id === libraryId)?.libraryId };
  if (editor.asset.sourceRevision !== asset.sourceRevision) {
    for (const field of Object.keys(base)) {
      if (!(field in editor.fields) && !Object.hasOwn(editor.submitted ?? {}, field) && !Object.hasOwn(editor.queued ?? {}, field)) {
        editor.base[field] = base[field];
      }
    }
    editor.asset = asset;
  }
  const footer = node('div', 'inspector-editor-actions inspector-autosave');
  const status = node('p', 'inspector-save-status');
  status.setAttribute('role', 'status');
  const retry = makeButton('重试保存', null, 'status-button', () => {
    editor.error = '';
    updateInspectorDraft(editor);
    scheduleInspectorSave(editor, true);
  });
  footer.append(status, retry);
  function updateActions() {
    const invalid = Object.entries(editor.fields).map(([field, value]) => inspectorFieldError(editor, field, value)).find(Boolean);
    const statusText = editor.error || (editor.submitted ? '正在保存…' :
      editor.queued ? '已加入 iCloud 同步队列' : invalid ||
      (Object.keys(editor.fields).length ? '等待自动保存…' : editor.saved ? '已保存' : ''));
    footer.hidden = !statusText;
    retry.hidden = !editor.error || Boolean(gate);
    status.textContent = statusText;
    status.classList.toggle('is-error', Boolean(editor.error || invalid && !editor.submitted && !editor.queued));
    form.setAttribute('aria-busy', String(Boolean(editor.submitted)));
  }
  editor.refresh = updateActions;

  function addField(title, field, control, { parse = value => value, placeholder = '', limit } = {}) {
    if (limit) control.maxLength = limit;
    control.id = `inspector-${field}`;
    control.name = field;
    control.dataset.quickAction = field;
    control.readOnly = Boolean(gate);
    if (placeholder) control.placeholder = placeholder;
    control.value = gate ? base[field] : inspectorFieldValue(editor, field);
    const label = node('label', `inspector-field inspector-field-${field}`);
    label.append(node('span', '', title), control);
    control.addEventListener('input', event => {
      if (gate) return;
      if (!event.isComposing) editor.composing.delete(field);
      changeInspectorField(editor, field, parse(control.value));
    });
    control.addEventListener('blur', () => scheduleInspectorSave(editor, true));
    form.append(label);
  }
  const name = node('textarea');
  name.rows = 1;
  addField('素材名称', 'name', name, { placeholder: '未命名素材',
    limit: 180, parse: value => value.replace(/[\r\n]/g, '').trim() });
  const tags = inspectorTagField(asset, editor, gate, false, () => updateInspectorDraft(editor));
  form.append(tags.field);
  if (gate) {
    const note = node('div', 'inspector-field inspector-field-note');
    const content = node('p', asset.note ? 'inspector-note-text' : 'inspector-empty', asset.note || '暂无备注');
    content.id = 'inspector-note';
    content.dataset.inspectorField = 'note';
    note.append(node('span', '', '备注'), content);
    form.append(note);
  } else {
    const note = node('textarea', 'inspector-note-text');
    note.rows = 1;
    note.dataset.inspectorField = 'note';
    addField('备注', 'note', note, { placeholder: '添加备注', limit: 12288 });
  }
  const link = inspectorSourceField();
  addField('来源网址', 'sourceURL', link, { placeholder: gate ? '未设置网址' : 'https://',
    limit: asset.sourceKind === 'eagle' ? 4096 : 16384, parse: value => value.trim() });

  const linkTools=node('div','source-tools');
  const copy=makeButton('复制',null,'',async()=>{
    try {await navigator.clipboard.writeText(link.value.trim());showToast('网址已复制');}
    catch {link.focus();link.select();showToast('已选中网址，可按 Ctrl+C 复制');}
  });
  const visit=makeButton('打开',null,'',()=>void perform('openLink',assetById.get(asset.id)||asset,'已打开来源'));
  const site = makeButton('', null, 'inspector-site', () => {
    const current = assetById.get(asset.id);
    if (!current || current.sourceURL !== link.value.trim()) return;
    if (canReturnFromSite(window.jiancangSourceSite(current.sourceURL))) goFromNavigationHistory('back');
    else findSourceSite(current);
  });
  function sourceTools() {
    const url = link.value.trim();
    const saved = (assetById.get(asset.id) || asset).sourceURL;
    linkTools.hidden = !url;
    visit.disabled = !validInspectorURL(url) || url !== saved;
    const hostname = !visit.disabled && window.jiancangSourceSite(url);
    site.hidden = !hostname;
    if (!hostname) return;
    const back = canReturnFromSite(hostname);
    const label = back ? '返回先前的浏览位置' : `查找来自 ${hostname} 的素材`;
    if (site.title === label) return;
    site.title = label;
    site.setAttribute('aria-label', label);
    site.classList.toggle('is-return', back);
    site.replaceChildren(glyph(back ? 'back' : 'search'), back ? '返回' : '同站');
    motion(site, [{opacity:.5, transform:'translateY(2px)'}, {opacity:1, transform:'none'}]);
  }
  linkTools.append(site,copy,visit); link.parentElement.append(linkTools);
  link.addEventListener('input',sourceTools);
  link.refreshTools=sourceTools;
  sourceTools();
  const details = node('details', 'inspector-collections');
  const summary = node('summary');
  summary.dataset.quickAction = 'collections';
  const names = new Map(collections.map(item => [item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id, item.name]));
  const membershipText = node('span', 'inspector-membership');
  function updateMembership() {
    const memberships = gate ? base.collectionIds : inspectorFieldValue(editor, 'collectionIds');
    membershipText.textContent = memberships.map(id => names.get(id)).filter(Boolean).join('、') || '未分类';
    membershipText.title = membershipText.textContent;
  }
  summary.append(node('span', 'inspector-collection-label', '集合'), membershipText);
  details.append(summary);
  mountInspectorCollectionDisclosure(details, previousCollections, () => {
    if (gate) {
      details.append(node('p', 'inspector-membership-readonly', membershipText.textContent));
      return;
    }
    const choices = inspectorCollectionChoices(libraryId, collections, inspectorFieldValue(editor, 'collectionIds'),
      '更改所属集合', previousCollections);
    choices.group.addEventListener('change', () => {
      changeInspectorField(editor, 'collectionIds', choices.value().sort());
      updateMembership();
    });
    details.append(choices.group);
  });
  updateMembership();
  if (gate && !base.collectionIds.length) {
    summary.setAttribute('aria-disabled', 'true');
    summary.addEventListener('click', event => event.preventDefault());
  }
  form.append(details, footer);
  if (gate) {
    const notice = node('div', 'inspector-write-gate');
    notice.append(node('p', '', gate.text));
    if (gate.open) {
      const enable = makeButton(gate.label, 'cloud', 'outline-button', gate.open);
      enable.dataset.quickAction = 'enable-write';
      notice.append(enable);
    }
    form.append(notice);
  } else if (asset.sourceKind === 'eagle') {
    const notice = node('div', 'inspector-write-gate');
    notice.append(makeButton('暂停双向同步', 'cloud', 'status-button', () => {
      scheduleInspectorSave(editor, true);
      void configureEagleWrite(libraryId, false);
    }));
    form.append(notice);
  }
  mountedInspectorEditor = { editor, form, flushTag: () => tags.commit?.(false, false) };
  updateActions();

  form.addEventListener('compositionstart', event => {
    const field = event.target.dataset.quickAction;
    if (field) editor.composing.add(field);
  });
  form.addEventListener('compositionend', event => {
    editor.composing.delete(event.target.dataset.quickAction);
    scheduleInspectorSave(editor);
  });
  form.addEventListener('focusout', event => {
    if (form.contains(event.relatedTarget)) return;
    scheduleInspectorSave(editor, true);
    setTimeout(() => {
      if (mountedInspectorEditor?.form !== form || form.contains(document.activeElement) || editor.composing.size) return;
      renderInspector();
    }, 0);
  });
  form.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter' || event.defaultPrevented) return;
    if (event.target !== name && event.target !== link && !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (tags.commit?.() !== false) scheduleInspectorSave(editor, true);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (tags.commit?.() !== false) scheduleInspectorSave(editor, true);
  });
  return form;
}

function validInspectorURL(value) {
  const url = URL.parse(value);
  return !value || (url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !/[\r\n\u0000]/u.test(value));
}

function inspectorSourceField() {
  const field = node('textarea', 'inspector-source-url');
  field.rows = 1;
  field.wrap='off';
  field.inputMode = 'url';
  field.spellcheck = false;
  field.addEventListener('input', () => field.setCustomValidity(validInspectorURL(field.value.trim())
    ? '' : '请输入有效的 HTTP 或 HTTPS 网页网址。'));
  return field;
}

function makeBatchInspector() {
  delete preview.dataset.inspectedAsset;
  disposeInspectorAudio();
  disposeDocumentPreview(preview.querySelector('.preview-stage'));
  const header = node('div', 'preview-head');
  const close = makeButton('', 'close', 'icon-button', toggleInspector);
  close.id = 'close-preview-button';
  close.setAttribute('aria-label', '收起详情栏');
  const actions = node('div', 'preview-head-actions');
  const menu = makeButton('', 'more', 'icon-button inspector-selection-menu', event => showBatchMenu(event.currentTarget));
  menu.setAttribute('aria-label', '所选素材操作');
  menu.setAttribute('aria-haspopup', 'menu');
  actions.append(menu, close);
  header.append(node('h2', '', '素材详情'), actions);

  const selection = node('div', 'inspector-body inspector-selection');
  const stack = node('div', 'inspector-selection-stack');
  stack.setAttribute('aria-hidden', 'true');
  const title = node('h3', 'inspector-selection-count');
  title.setAttribute('aria-live', 'polite');
  const size = node('p', 'inspector-selection-size');
  const details = node('div', 'inspector-batch-details');
  const tools = node('div', 'inspector-selection-actions');
  tools.append(makeButton('对照', 'compare', 'outline-button inspector-batch-compare', compareSelectedImages));
  const exportButton = makeButton('导出原件', 'export', 'outline-button', () => void exportSelectedAssets());
  exportButton.id = 'inspector-batch-export';
  tools.append(exportButton);
  selection.append(stack, title, size, details, tools);
  preview.replaceChildren(header, selection);
  preview.scrollTop = 0;
  return selection;
}

function updateBatchCovers(stack, assets) {
  const previous = new Map([...stack.children].map(cover => [cover.dataset.coverKey, cover]));
  const visible = assets.slice(-7);
  stack.hidden = !visible.length;
  stack.dataset.count = visible.length;
  const covers = visible.map((asset, index) => {
    const key = JSON.stringify([asset.id, assetContentRevision(asset), asset.thumbnailAvailable, asset.available]);
    let cover = previous.get(key);
    if (!cover) {
      cover = node('div', 'inspector-selection-card');
      cover.dataset.coverKey = key;
      const icon = glyph(kindIcon(asset.kind));
      const settle = surface => motion(surface, [
        { opacity: 0, transform: 'translate(13px,-12px) rotate(5deg) scale(.94)' },
        { opacity: 1, transform: 'none' },
      ], 210);
      cover.append(icon);
      const canUseOriginal = asset.available && (asset.kind === 'image' || asset.extension === 'livp');
      if (asset.thumbnailAvailable || canUseOriginal) {
        const image = node('img');
        image.alt = '';
        image.decoding = 'async';
        image.draggable = false;
        cover.classList.add('is-image');
        loadThumbnail(image, asset, canUseOriginal, {
          decoded: true,
          loaded() {
            const ratio = image.naturalWidth / image.naturalHeight;
            image.style.width = `${Math.min(144, 122 * ratio)}px`;
            image.style.height = `${Math.min(122, 144 / ratio)}px`;
            settle(image);
          },
          failed: () => { image.remove(); cover.classList.remove('is-image'); settle(icon); },
        });
        cover.append(image);
      } else settle(icon);
    }
    const distance = visible.length - index - 1;
    const offset = Math.ceil(distance / 2) * (distance % 2 ? -1 : 1);
    cover.style.zIndex = index;
    cover.style.setProperty('--stack-offset', `${offset * 7}px`);
    cover.style.setProperty('--stack-angle', `${offset * 3}deg`);
    return cover;
  });
  const kept = new Set(covers);
  for (const cover of previous.values()) if (!kept.has(cover)) cover.remove();
  covers.forEach((cover, index) => {
    if (stack.children[index] !== cover) stack.insertBefore(cover, stack.children[index] || null);
  });
}

function sharedItems(assets, field, key = value => value) {
  let shared = new Map((assets[0]?.[field] ?? []).map(value => [key(value), value]));
  for (const asset of assets.slice(1)) {
    if (!shared.size) break;
    const own = new Set(asset[field].map(key));
    shared = new Map([...shared].filter(([id]) => own.has(id)));
  }
  return [...shared.values()];
}

function sharedValue(assets, field, fallback) {
  const first = assets[0]?.[field] ?? fallback;
  return assets.every(asset => (asset[field] ?? fallback) === first) ? first : null;
}

function batchMetadata(assets) {
  const libraries = new Map(state.libraries.map(entry => [entry.id, entry]));
  const byLibrary = new Map();
  for (const asset of assets) {
    const registrationId = asset.sourceLibraryId;
    const library = libraries.get(registrationId);
    if (asset.trashed || !(isWritable(library) || eagleMetadataWritable(library)) || library.syncLogIncomplete ||
        library.kind === 'jiancang' && (!Number.isInteger(library.writeStatus?.pending) ||
        catalogEntries().find(entry => entry.libraryId === registrationId)?.library.logIncomplete)) continue;
    if (!byLibrary.has(registrationId)) byLibrary.set(registrationId, []);
    byLibrary.get(registrationId).push(asset);
  }
  const editable = [...byLibrary.values()].flat();
  const groups = selectedLibraryGroups(editable).map(group => {
    const members = byLibrary.get(group.id);
    const prefix = `${group.id}:`;
    return { ...group, collections: localCollections(group.id),
      memberships: sharedItems(members, 'collectionIds').map(id => id.startsWith(prefix) ? id.slice(prefix.length) : id) };
  });
  return { editable, groups, tags: sharedItems(assets, 'tags', tag => tag.normalize('NFC').toLowerCase()),
    memberships: sharedItems(assets, 'collectionIds').map(id => directories.get(id)?.name).filter(Boolean),
    note: sharedValue(assets, 'note', ''), sourceURL: sharedValue(assets, 'sourceURL', ''), rating: sharedValue(assets, 'rating', 0) };
}

function batchInspectorEditor(assets, model, editor, previousCollections) {
  const { editable, groups } = model;
  const readonly = !editable.length;
  const form = node('form', 'inspector-editor inspector-batch-editor');
  const fields = node('fieldset', 'inspector-batch-fields');
  const footer = node('div', 'inspector-editor-actions');
  const error = node('p', 'inspector-editor-error');
  error.setAttribute('role', 'alert');
  const submit = node('button', 'primary-button', '保存资料');
  submit.type = 'submit';
  const cancel = makeButton('取消', null, 'status-button', () => {
    batchInspectorDraft = undefined;
    form.parentElement.dataset.editorKey = '';
    renderInspector();
  });
  const feedback = node('p', 'inspector-empty');
  if (editable.length < assets.length) {
    feedback.textContent = readonly ? '所选素材为只读。' : `修改将应用到 ${counts.format(editable.length)} 项可编辑素材。`;
    fields.append(feedback);
  }
  footer.append(error, cancel, submit);

  function update() {
    const dirty = Object.keys(editor.fields).length || editor.collections.size || editor.newTag?.trim();
    submit.disabled = readonly || editor.saving || !dirty;
    cancel.hidden = readonly || !dirty;
    cancel.disabled = editor.saving;
    submit.textContent = editor.saving ? '正在保存…' : '保存资料';
    fields.disabled = editor.saving;
    error.textContent = editor.error || '';
    error.hidden = !editor.error;
    form.setAttribute('aria-busy', String(editor.saving));
  }

  function changed() {
    editor.error = '';
    editor.saved.clear();
    editor.failed.clear();
    update();
  }

  function setField(key, value) {
    if (value === model[key]) delete editor.fields[key];
    else editor.fields[key] = value;
    changed();
  }

  function textField(label, key, control, limit, placeholder) {
    control.name = key;
    control.maxLength = limit;
    control.readOnly = readonly;
    control.value = editor.fields[key] ?? model[key] ?? '';
    control.placeholder = model[key] === null ? `多种${label}` : placeholder;
    control.addEventListener('input', () => setField(key, key === 'sourceURL' ? control.value.trim() : control.value));
    const row = node('div', 'inspector-field');
    const caption = node('label', 'inspector-batch-text-label');
    caption.htmlFor = control.id = `inspector-batch-${key}`;
    caption.textContent = label;
    const head = node('div', 'inspector-batch-field-head');
    head.append(caption);
    if (!readonly && model[key] === null) head.append(makeButton('清空', null, 'status-button', () => {
      control.value = '';
      control.dispatchEvent(new Event('input'));
    }));
    row.append(head, control);
    fields.append(row);
  }

  const tags = inspectorTagField({ tags: model.tags, sourceLibraryId: groups.length === 1 ? groups[0].id : null,
    sourceKind: editable.some(asset => asset.sourceKind === 'local') ? 'local' : 'jiancang' }, editor, readonly, editor.saving, changed);
  fields.append(tags.field);

  const collections = node('details', 'inspector-collections');
  const collectionsTitle = node('summary');
  const membershipText = model.memberships.join('、') || '无共同集合';
  const membership = node('span', 'inspector-membership', membershipText);
  membership.title = membershipText;
  collectionsTitle.append(node('span', 'inspector-collection-label', '集合'), membership);
  collections.append(collectionsTitle);
  mountInspectorCollectionDisclosure(collections, previousCollections, () => {
    if (readonly) {
      collections.append(node('p', 'inspector-membership-readonly', membershipText));
      return;
    }
    for (const group of groups) {
      const base = new Set(group.memberships);
      const existing = editor.collections.get(group.id);
      const selected = group.memberships.filter(id => !existing?.removeCollectionIds.includes(id)).concat(existing?.addCollectionIds || []);
      const choices = inspectorCollectionChoices(group.id, group.collections, selected,
        groups.length > 1 ? group.name : '更改共同集合', previousCollections);
      choices.group.addEventListener('change', () => {
        const next = new Set(choices.value());
        const addCollectionIds = [...next].filter(id => !base.has(id));
        const removeCollectionIds = [...base].filter(id => !next.has(id));
        if (addCollectionIds.length || removeCollectionIds.length) editor.collections.set(group.id, { addCollectionIds, removeCollectionIds });
        else editor.collections.delete(group.id);
        changed();
      });
      collections.append(choices.group);
    }
  });
  fields.append(collections);

  const rating = node('select');
  rating.name = 'rating';
  rating.disabled = readonly;
  if (model.rating === null) rating.append(new Option('多种评分', ''));
  for (let value = 0; value <= 5; value++) rating.append(new Option(value ? '★'.repeat(value) : '未评分', String(value)));
  rating.value = editor.fields.rating ?? model.rating ?? '';
  rating.addEventListener('change', () => {
    if (!rating.value) {
      delete editor.fields.rating;
      changed();
    } else setField('rating', Number(rating.value));
  });
  const ratingLabel = node('label', 'inspector-field');
  ratingLabel.append(node('span', '', '评分'), rating);
  fields.append(ratingLabel);
  const note = node('textarea', 'inspector-note-text');
  note.rows = 1;
  textField('备注', 'note', note, 12288, readonly ? '暂无备注' : '添加共同备注');
  const link = inspectorSourceField();
  textField('来源网址', 'sourceURL', link, 16384, 'https://');
  if (readonly) footer.hidden = true;
  form.append(fields, footer);
  update();

  form.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        (event.target !== link && !(event.ctrlKey || event.metaKey))) return;
    event.preventDefault();
    if (!submit.disabled) form.requestSubmit(submit);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (readonly || editor.saving || batchWorking || crossLibraryWrite || !tags.commit()) return;
    const patch = { ...editor.fields };
    if ('sourceURL' in patch) patch.sourceURL ||= null;
    const jobs = groups.filter(group => !editor.saved.has(group.id) &&
      (Object.keys(patch).length || editor.collections.has(group.id)));
    if (!jobs.length) return;
    editor.saving = batchWorking = true;
    editor.error = '';
    update();
    updateBatchActions();
    setCrossLibraryWrite(true);
    let written = 0;
    const failures = [];
    try {
      for (const group of jobs) {
        try {
          const target = editor.failed.get(group.id) ?? group;
          const result = await mutateLocal(group.id, { action: 'edit', ids: target.ids,
            ...(target.expected && { expected: target.expected }), ...patch, ...editor.collections.get(group.id) });
          if (!result?.ok) throw new Error(result?.message || '请重试。');
          written += result.count ?? target.ids.length;
          if (result.failed?.length) {
            editor.failed.set(group.id, { ...target, ids: result.failed.map(item => item.id) });
            failures.push(...result.failed.map(item => `${group.name} · ${item.name}：${item.message}`));
            continue;
          }
          editor.saved.add(group.id);
          editor.failed.delete(group.id);
        } catch (error) { failures.push(`${group.name}：${error?.message || '保存失败。'}`); }
      }
      if (failures.length) editor.error = failures.join('\n');
      else if (batchInspectorDraft === editor) batchInspectorDraft = undefined;
      if (written || !failures.length) showToast(written ? `已保存 ${counts.format(written)} 项素材的资料。` : '资料已是最新。');
    } finally {
      editor.saving = batchWorking = false;
      const panel = form.parentElement;
      if (panel) panel.dataset.editorKey = '';
      setCrossLibraryWrite(false);
      if (panel && preview.contains(panel)) renderInspector();
      else if (failures.length) showToast(failures.join('\n'));
      updateBatchActions();
    }
  });
  return form;
}

function renderBatchInspector() {
  const provisional = marqueeSelection !== null;
  const assets = provisional ? [...marqueeSelection].map(id => assetById.get(id)).filter(Boolean) : selectedBatchAssets();
  const selection = preview.querySelector('.inspector-selection') ?? makeBatchInspector();
  selectionKey = 'batch';
  const before = selection.dataset.provisional === 'true';
  selection.dataset.provisional = String(provisional);
  if (provisional && !before) preview.scrollTop = 0;
  updateBatchCovers(selection.querySelector('.inspector-selection-stack'), assets);
  const count = selection.querySelector('.inspector-selection-count');
  count.setAttribute('aria-live', provisional ? 'off' : 'polite');
  count.textContent = `已选 ${counts.format(assets.length)} 项素材`;
  const known = assets.filter(asset => Number.isFinite(asset.byteCount) && asset.byteCount >= 0);
  const total = formatBytes(known.reduce((bytes, asset) => bytes + asset.byteCount, 0));
  const size = selection.querySelector('.inspector-selection-size');
  size.textContent = assets.length === known.length ? `总大小 ${total}` : known.length ? `已知大小 ${total}` : '素材大小暂不可用';
  size.hidden = !assets.length;
  let kinds = selection.querySelector('.selection-kinds');
  if (!kinds) { kinds = node('div', 'selection-kinds'); size.after(kinds); }
  kinds.replaceChildren();
  if (!provisional) {
    const groups = new Map();
    for (const { kind } of assets) groups.set(kind, (groups.get(kind) || 0) + 1);
    for (const [kind, amount] of groups) {
      const name = ({ image: '图片', video: '视频', audio: '音频', document: '文档', pdf: 'PDF' })[kind] || kind;
      const chip = node('button', '', name + ' · ' + counts.format(amount));
      chip.type = 'button';
      chip.disabled = groups.size < 2 || batchWorking;
      chip.title = '仅保留选中的' + name;
      chip.onclick = () => {
        if (batchWorking) return;
        const ids = assets.filter(item => item.kind === kind).map(item => item.id);
        applyAssetSelection(new Set(ids), ids[0]);
      };
      kinds.append(chip);
    }
  }
  preview.querySelector('.inspector-selection-menu').hidden = provisional;
  selection.querySelector('.inspector-selection-actions').hidden = provisional;
  const details = selection.querySelector('.inspector-batch-details');
  details.hidden = provisional;
  if (provisional) return;
  selection.querySelector('.inspector-batch-compare').hidden = !canCompareImages(assets);
  selection.querySelector('#inspector-batch-export').disabled = batchWorking;

  const selectedKey = JSON.stringify(assets.map(asset => asset.id).sort());
  if (batchInspectorDraft?.key !== selectedKey) {
    batchInspectorDraft = { key: selectedKey, fields: {}, collections: new Map(), saved: new Set(), failed: new Map(), saving: false };
  }
  const model = batchMetadata(assets);
  const { editable, ...summary } = model;
  const editorKey = JSON.stringify([selectedKey, editable.map(asset => asset.id), summary]);
  if (details.dataset.editorKey === editorKey || batchInspectorDraft.saving && details.firstChild) return;
  const previousCollections = details.dataset.selectionKey === selectedKey ? inspectorCollectionView(details) : null;
  details.dataset.editorKey = editorKey;
  details.dataset.selectionKey = selectedKey;
  details.replaceChildren(batchInspectorEditor(assets, model, batchInspectorDraft, previousCollections));
}

function inspectorDimensions(asset, image) {
  if (mediaRatio(asset.width, asset.height)) return `${asset.width} × ${asset.height}`;
  if (image?.dataset.previewOriginal && image.dataset.previewPhotoId === asset.id && image.naturalWidth && image.naturalHeight) {
    return `${image.naturalWidth} × ${image.naturalHeight}`;
  }
  return '';
}

function updateInspectorDimensions(asset, image) {
  if (preview.dataset.inspectedAsset !== asset.id || mediaRatio(asset.width, asset.height)) return;
  const field = byId('inspector-dimensions');
  const value = inspectorDimensions(asset, image);
  if (!field || !value) return;
  if (field.textContent !== value) {
    field.textContent = value;
    window.inspectorContinuity.changed(field);
  }
  field.hidden = field.previousElementSibling.hidden = false;
}

const inspectorVideoMetadata = new Map();
const videoNumbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, useGrouping: false });

// The player and inspector share a single metadata request per source revision.
function videoInfoFor(asset, key = JSON.stringify([asset.id, assetContentRevision(asset), asset.sourceRevision])) {
    if (!asset.sourceRevision || !bridge.getVideoMetadata) return null;
    let pending = inspectorVideoMetadata.get(key);
    if (!pending) {
      pending = bridge.getVideoMetadata({ id: asset.sourceAssetId, registrationId: asset.sourceLibraryId,
        revision: asset.sourceRevision }).catch(() => null).then(info => {
        if (!info && inspectorVideoMetadata.get(key) === pending) inspectorVideoMetadata.delete(key);
        return info;
      });
      if (inspectorVideoMetadata.size >= 64) inspectorVideoMetadata.delete(inspectorVideoMetadata.keys().next().value);
      inspectorVideoMetadata.set(key, pending);
    }
    return pending;
}

async function nudgeVideo(asset, player, direction) {
  player.pause();
  const rate = asset.frameRate || (await videoInfoFor(asset))?.frameRate;
  if (viewer?.player !== player || currentViewerAsset()?.id !== asset.id) return;
  if (Number.isFinite(rate) && rate > 0) player.seekBy(direction / rate);
  else showToast('未读取到帧率，请使用进度条微调');
}

function updateInspectorVideoMetadata() {
  const dimensions = byId('inspector-dimensions');
  const frameRate = byId('inspector-frame-rate');
  const bitrate = byId('inspector-bitrate');
  const asset = assetById.get(viewer?.assetId ?? selectedId);
  if (preview.hidden || !frameRate || !bitrate || !asset?.sourceRevision || !asset.available ||
      asset.kind !== 'video' || asset.extension === 'livp' || !bridge.getVideoMetadata) return;
  const key = JSON.stringify([asset.id, assetContentRevision(asset), asset.sourceRevision]);
  if (frameRate.dataset.probe === key) return;
  frameRate.dataset.probe = key;

  const current = () => {
    if (!frameRate.isConnected || frameRate.dataset.probe !== key) return false;
    const active = assetById.get(viewer?.assetId ?? selectedId);
    return active?.id === asset.id && active.sourceRevision === asset.sourceRevision &&
      assetContentRevision(active) === assetContentRevision(asset);
  };
  setTimeout(async () => {
    if (preview.hidden || !current()) {
      if (frameRate.dataset.probe === key) delete frameRate.dataset.probe;
      return;
    }
    const info = await videoInfoFor(asset, key);
    if (!info || !current()) return;
    const set = (row, value) => {
      row.textContent = value;
      row.hidden = row.previousElementSibling.hidden = !value;
    };
    if (dimensions && !inspectorDimensions(asset) && mediaRatio(info.width, info.height)) {
      set(dimensions, `${info.width} × ${info.height}`);
    }
    if (Number.isFinite(info.frameRate) && info.frameRate > 0) set(frameRate, `${videoNumbers.format(info.frameRate)} fps`);
    if (Number.isFinite(info.bitrate) && info.bitrate > 0) {
      const mbps = info.bitrate >= 1_000_000;
      set(bitrate, `${videoNumbers.format(info.bitrate / (mbps ? 1_000_000 : 1000))} ${mbps ? 'Mbps' : 'kbps'}`);
    }
  }, 140);
}

function fitInspectorPreview(stage, media) {
  const cover = media?.closest('.live-photo')?.querySelector('img:not([hidden]), canvas[data-preview-seed]:not([hidden])');
  const size = window.previewTransitions.imageSize(cover || media);
  const ratio = mediaRatio(size?.width ?? media?.videoWidth, size?.height ?? media?.videoHeight);
  stage.classList.toggle('is-fitted', ratio !== null);
  if (ratio === null) stage.style.removeProperty('--preview-ratio');
  else stage.style.setProperty('--preview-ratio', ratio);
}

let inspectorStructure;
function renderInspector() {
  const asset = assetById.get(viewer?.assetId ?? selectedId);
  updateInspectorVisibility();
  const showBatch = !viewer && (batchMode || marqueeSelection);
  leaveInspectorEditor(showBatch ? null : asset?.id);
  if (showBatch) { renderBatchInspector(); return; }
  batchInspectorDraft = undefined;
  if (!asset) {
    const first = previewableAssets[0];
    const viewName = byId('gallery-title').textContent;
    const summaryKey = JSON.stringify([viewName, visibleAssets.length, first?.id]);
    if (selectionKey || preview.querySelector('.library-summary')?.dataset.key !== summaryKey) {
      disposeInspectorAudio();
      disposeDocumentPreview(preview.querySelector('.preview-stage'));
      const panel = node('section', 'library-summary');
      panel.dataset.key = summaryKey;
      panel.append(node('small', '', viewName), node('h2', '', counts.format(visibleAssets.length) + ' 项素材'));
      if (first) {
        const id = first.id;
        const open = makeButton('开始浏览', 'image', 'text-button summary-open', () => {
          if (visiblePositions.has(id)) openViewer(assetById.get(id), continuous.focus(id));
        });
        panel.append(open);
      }
      panel.append(node('p', '', '选择素材查看详情'));
      preview.replaceChildren(panel);
    }
    selectionKey = '';
    delete preview.dataset.inspectedAsset;
    return;
  }
  const gate = inspectorEditGate(asset);
  const canQuickEdit = !gate;
  const collections = localCollections(asset.sourceLibraryId);
  const memberships = asset.collectionIds.map(id => directories.get(id)?.name).filter(Boolean);
  const { sourceRevision, ...metadata } = asset;
  const stageHidden = asset.kind === 'audio' && !!viewer;
  const stageKey = JSON.stringify([previewKey(asset), stageHidden]);
  const matchedPdfPage = pdfTextIndex.match(asset)?.page;
  const copies = assetLocations(asset);
  if (scopeId === null && locationHistory.size && !importFocus && section !== 'trash') {
    const hash = window.JianCangLibraryCopies.contentHash(asset);
    if (hash) for (const record of locationHistory.values()) for (const entry of record.byHash.get(hash) || []) {
      if (entry.hash !== hash || entry.size !== asset.byteCount || entry.owner === asset.sourceLibraryId) continue;
      const existing = copies.find(item => item.id === entry.id);
      if (existing) { existing.checked = entry.checked; continue; }
      if (!copies.length) copies.push({ id:asset.id, label:asset.sourceName, name:asset.name,
        owner:asset.sourceLibraryId, sourceId:asset.sourceAssetId, current:true });
      copies.push(entry);
    }
  }
  const key = JSON.stringify([metadata, memberships, collections, stageKey, copies, matchedPdfPage, scopeId === null, gate?.text, gate?.label]);
  if (key === selectionKey) {
    mountedInspectorEditor?.form.elements.namedItem("sourceURL")?.refreshTools?.();
    updateInspectorVideoMetadata();
    return;
  }
  const editing = mountedInspectorEditor?.form;
  if (mountedInspectorEditor?.editor.asset.id === asset.id &&
      editing.dataset.readonly === String(Boolean(gate)) && editing.contains(document.activeElement)) return;
  // A successful autosave must not unmount the editor or repaint the media.
  const structure=JSON.stringify([stageKey,asset.tags,memberships,collections,copies,matchedPdfPage,scopeId===null,gate?.text,gate?.label,asset.trashed,asset.sourceKind,asset.duration,asset.frameRate,visual.record(asset)?.primaryColor,visual.record(asset)?.text]);
  if(!gate && structure===inspectorStructure && editing?.isConnected &&
     mountedInspectorEditor.editor.asset.id===asset.id && preview.dataset.inspectedAsset===asset.id) {
    const editor=mountedInspectorEditor.editor;
    const base=inspectorValues(asset);
    editor.asset=asset;
    for(const field of ['name','note','sourceURL']) {
      const input=editing.elements.namedItem(field);
      if(!input || editor.composing.has(field) || field in editor.fields || field in (editor.submitted || {}) || field in (editor.queued || {})) continue;
      editor.base[field]=base[field];
      if(input.value!==base[field] && document.activeElement!==input)input.value=base[field];
    }
    editing.elements.namedItem('sourceURL')?.refreshTools?.();
    const fav=editing.querySelector('#inspector-quick-favorite');
    if(fav)updateFavoriteButton(fav,asset);
    const rating=editing.querySelector('.inspector-rating');
    if(rating && Number(rating.dataset.value)!==Number(asset.rating||0)){
      const nextRating=inspectorRating(asset);
      rating.replaceWith(nextRating);
      window.jcInteractions.rating(nextRating,Number(rating.dataset.value),Number(asset.rating||0));
    }
    selectionKey=key;
    updateInspectorVideoMetadata();
    return;
  }
  inspectorStructure=structure;
  const previousStage = preview.querySelector('.preview-stage');
  const previousMedia = mediaLoads.get(previousStage);
  const sameStageKey = previousStage?.dataset.previewKey === stageKey;
  // Tag and collection edits do not replace the photo or reset its channel.
  const sameLibrary = previousStage?.dataset.previewLibrary === asset.sourceLibraryId;
  const previousFrame = window.inspectorContinuity.capture(preview, asset.id,
    sameLibrary && previousMedia?.photo && asset.available && isStillPhoto(asset));
  const colorFrame = captureInspectorColors(preview, sameLibrary && !sameStageKey);
  const previousHistogram = sameStageKey && preview.querySelector('.tone-histogram');
  const previousPalette = sameStageKey && preview.querySelector('.inspector-palette');
  const refreshPhoto = !sameStageKey && isStillPhoto(asset) && previousMedia?.photo;
  const reuseStage = sameStageKey || refreshPhoto;
  if (!reuseStage) {
    disposeInspectorAudio();
    disposeDocumentPreview(previousStage);
  }
  selectionKey = key;
  const sameAsset = preview.dataset.inspectedAsset === asset.id;
  const previousCollections = sameAsset ? inspectorCollectionView(preview) : null;
  const scrollTop = sameAsset ? preview.scrollTop : 0;
  const focusedElement = sameAsset && preview.contains(document.activeElement) ? document.activeElement : null;
  const focused = focusedElement?.dataset?.quickAction;
  const cursor = typeof focusedElement?.selectionStart === 'number' ? [focusedElement.selectionStart, focusedElement.selectionEnd] : null;
  preview.dataset.inspectedAsset = asset.id;

  const header = node('div', 'preview-head');
  const title = node('h2', '', '素材详情');
  if (gate) title.append(node('span', 'inspector-access-badge', '只读'));
  const close = makeButton('', 'close', 'icon-button', toggleInspector);
  close.id = 'close-preview-button';
  close.setAttribute('aria-label', '收起详情栏');
  const headerActions = node('div', 'preview-head-actions');
  if (canQuickEdit && asset.sourceKind !== 'eagle') {
    const favorite = makeButton('', 'star', 'icon-button quick-favorite', () => toggleFavoriteAsset(assetById.get(asset.id) || asset));
    favorite.id = 'inspector-quick-favorite';
    favorite.dataset.quickAction = 'favorite';
    favorite.setAttribute('aria-label', '收藏');
    updateFavoriteButton(favorite, asset);
    headerActions.append(favorite);
  }
  const openMore = event => void showAssetMenu(asset, null, null, event);
  const more = makeButton('', 'adjust', 'icon-button', openMore);
  more.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) openMore(event);
  });
  more.setAttribute('aria-label', '素材操作');
  more.setAttribute('aria-haspopup', 'menu');
  more.title = '素材操作 · 快捷操作 '+(desktopWorkspace?.actionKey?.() || 'Ctrl+K');
  headerActions.append(more);
  headerActions.append(close);
  header.append(title, headerActions);
  const stage = reuseStage ? previousStage : node('div', 'preview-stage');
  stage.dataset.previewAssetId = asset.id;
  stage.dataset.previewKey = stageKey;
  stage.dataset.previewLibrary = asset.sourceLibraryId;
  if (canDragInspectorPreview(asset)) stage.title = asset.available ? '也可以从这里拖出图片副本' : '';
  if (!reuseStage) {
    stage.hidden = stageHidden;
    const getAsset = () => mediaLoads.get(stage)?.loadingPrevious ? null : assetById.get(stage.dataset.previewAssetId);
    if (canDragInspectorPreview(asset)) bindAssetDrag(stage, asset, { getAsset });
    stage.addEventListener('contextmenu', event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const current = getAsset();
      if (current) void showAssetMenu(current, null, stage, event);
    });
    if (canDragInspectorPreview(asset)) {
      stage.addEventListener('dblclick', event => {
        if (event.target.closest('button, video')) return;
        const current = getAsset();
        if (!viewer && current && canPreview(current)) openViewer(current);
      });
    }
  }
  if (!sameStageKey && !stage.hidden) {
    fitInspectorPreview(stage, null);
    mountMedia(stage, asset, media => fitInspectorPreview(stage, media));
  }
  if (!mediaLoads.get(stage)?.loadingPrevious) {
    const image = stage.querySelector('img');
    if (image) image.alt = asset.kind === 'video' ? `${asset.name} · 视频封面` : asset.name;
  }

  const recognition = visual.record(asset);
  const previousInfoOpen = preview.querySelector('details.info')?.open;
  const body = reuseStage ? stage.parentElement : node('div', 'inspector-body');
  if (reuseStage) {
    while (stage.nextSibling) stage.nextSibling.remove();
  } else body.append(stage);
  if (['image','video'].includes(asset.kind) && !asset.trashed) {
    const studioButton = makeIconAction('视觉选片', 'multiselect', 'studio-open');
    studioButton.onclick = () => openStudio([asset]);
    body.append(studioButton);
  }
  const colors = recognition?.palette ?? (recognition?.primaryColor ? [recognition.primaryColor] : []);
  const paletteKey = JSON.stringify(colors);
  const palette = previousPalette && previousPalette.dataset.colors === paletteKey
    ? previousPalette : inspectorPalette(asset, colors, colorFrame);
  palette.dataset.colors = paletteKey;
  body.append(palette);
  if ((asset.kind === 'image' || asset.extension === 'livp') && (asset.available || asset.thumbnailAvailable)) {
    body.append(previousHistogram || inspectorHistogram(asset, colorFrame));
  }
  body.append(inspectorEditor(asset, collections, gate, previousCollections));

  const info = node('details', 'info');
  info.open = !!(sameAsset && previousInfoOpen);
  const params = node('dl');
  const addParam = (label, value) => { if (value) params.append(node('dt', '', label), node('dd', '', value)); };
  addParam('类型', asset.extension === 'livp' ? '实况照片' : (asset.extension || labels[asset.kind]));
  addParam('大小', formatBytes(asset.byteCount));
  if (asset.sourceKind === 'jiancang' && asset.kind !== 'link') {
    const state = asset.importing ? '正在写入' : asset.originalHealth === 'mismatch' ? '内容不符' :
      asset.originalHealth === 'cloud' ? '云端占位' : asset.available ? '原件可用' :
      asset.thumbnailAvailable ? '仅有预览' : '原件待取回';
    const cell = node('dd');
    cell.append(makeButton(state, null, 'status-button', () => openSyncPanel(asset.sourceLibraryId)));
    params.append(node('dt', '', '同步状态'),cell);
  }
  if (matchedPdfPage) {
    const jump = makeButton(`第 ${matchedPdfPage} 页`, null, 'outline-button', () => {
      const control = pdfPreviews.get(viewer?.assetId === asset.id ? viewerMedia : stage);
      if (!control?.goTo(matchedPdfPage) && !viewer) openViewer(asset);
    });
    jump.setAttribute('aria-label', `跳到 PDF 正文命中的第 ${matchedPdfPage} 页`);
    const pageCell = node('dd');
    pageCell.append(jump);
    params.append(node('dt', '', '正文命中'), pageCell);
  }
  const original = stage.querySelector('img[data-preview-original]') ||
    (viewer?.assetId === asset.id ? viewerMedia.querySelector('img[data-preview-original]') : null);
  const dimensions = inspectorDimensions(asset, original);
  const isVideo = asset.kind === 'video' && asset.extension !== 'livp';
  if (dimensions || isStillPhoto(asset) || isVideo) {
    const label = node('dt', '', '尺寸');
    const value = node('dd', '', dimensions || '—');
    value.id = 'inspector-dimensions';
    params.append(label, value);
  }
  addParam('时长', formatDuration(asset.duration));
  if (isVideo) {
    for (const [name, id] of [['帧率', 'inspector-frame-rate'], ['码率', 'inspector-bitrate']]) {
      const title = node('dt', '', name);
      const rate = id === 'inspector-frame-rate' && Number.isFinite(asset.frameRate) && asset.frameRate > 0;
      const value = node('dd', '', rate ? videoNumbers.format(asset.frameRate) + ' fps' : '—');
      value.id = id;
      params.append(title, value);
    }
  }
  addParam('添加', formatDate(asset.importedAt));
  if (canQuickEdit) params.append(node('dt', 'inspector-rating-label', '评分'), inspectorRating(asset));
  else addParam('评分', asset.rating ? `${asset.rating} / 5` : '');
  if (copies.length > 1) {
    const locations = node('details', 'info copy-locations');
    const libraryCount = new Set(copies.map(item => item.owner)).size;
    const places = node('dl', params.className);
    locations.append(node('summary', '', '存放于 ' + libraryCount + ' 个库'), places);
    body.append(locations);
    for (const item of copies) {
      const cell = node('dd');
      const open = makeButton(item.status ? item.label + ' · ' + item.status : item.label, null, 'text-button', () => {
        const result = locateReadingAsset(item.owner, item.sourceId);
        if (!result.ok) showToast(result.message);
      });
      open.disabled = item.status === '离线';
      open.title = [item.root, item.name, item.status].filter(Boolean).join(' · ');
      open.setAttribute('aria-label', '在此素材库中查看 ' + open.title);
      cell.append(open);
      const origin = state.libraries.find(entry => entry.id === item.owner);
      const hint = [origin?.name !== item.label ? origin?.name : '', !isWritable(origin) ? '只读' : '',
        item.status === '离线' && item.checked ? '断开于 ' + new Date(item.checked).toLocaleString('zh-CN') : ''].filter(Boolean).join(' · ');
      if (hint) cell.append(node('small', '', hint));
      places.append(node('dt', '', item.current ? '预览来源' : '其他位置'), cell);
    }
  } else if (scopeId === null) addParam('素材库', asset.sourceName);
  if (asset.favorite && (!canQuickEdit || asset.sourceKind === 'eagle')) addParam('收藏', '已收藏');
  info.append(node('summary', '', '更多信息'), params);
  if (recognition?.text) {
    const details = node('details', 'visual-ocr-details');
    details.append(node('summary', '', '图片文字'), node('p', '', recognition.text),
      makeButton('复制文字', null, 'outline-button', async () => {
        try {
          const result = await bridge.copyOCRText(visualReference(asset));
          showToast(result?.ok ? '已复制图片文字。' : result?.message);
        } catch { showToast('无法复制图片文字。'); }
      }));
    info.append(details);
  }
  body.append(info);
  a2.formatInspector(body, params, header);
  if (reuseStage) preview.firstElementChild.replaceWith(header);
  else preview.replaceChildren(header, body);
  updateInspectorVideoMetadata();
  preview.scrollTop = scrollTop;
  if (previousFrame) window.inspectorContinuity.apply(preview,body,previousFrame);
  else if (!sameAsset && !preview.hidden) window.inspectorContinuity.changed(body.querySelector('#inspector-name'));
  if (focused) {
    const button = [...preview.querySelectorAll('[data-quick-action]')].find(control => control.dataset.quickAction === focused);
    (button ?? params.querySelector('.inspector-star'))?.focus({ preventScroll: true });
    if (cursor) button?.setSelectionRange?.(...cursor);
  }
}

function resetGallery() {
  leaveImportedBatch();
  closeViewer({ restore: false });
  scrollingGallery.scrollTop = 0;
  renderGallery();
}

function updateInspectorVisibility() {
  const showing = preferences.inspector && !viewer?.focus;
  const revealed = showing && preview.hidden;
  workspace.classList.toggle('has-preview', showing);
  preview.hidden = !showing;
  preview.inert = !showing;
  inspectorHandle.hidden = !showing;
  byId('toggle-inspector').setAttribute('aria-pressed', String(showing));
  byId('toggle-inspector').title = showing ? '收起详情栏' : '显示详情栏';
  byId('viewer-inspector').setAttribute('aria-pressed', String(showing));
  if (!showing) preview.querySelector('video, audio')?.pause();
  if (revealed) updateInspectorVideoMetadata();
  syncPanelWidths();
}

function toggleInspector() {
  const fromInspector = preview.contains(document.activeElement);
  a2.changeLayout(preview, () => {
    if (viewer?.focus) {
      preferences.inspector = true;
      toggleViewerFocus();
    } else {
      preferences.inspector = !preferences.inspector;
      updateInspectorVisibility();
    }
  });
  savePreferences();
  if (fromInspector) byId(viewer ? 'viewer-inspector' : 'toggle-inspector').focus();
}

function inspectorMaxWidth() {
  const available = workspace.clientWidth - (librarySidebar.inert ? 0 : librarySidebar.offsetWidth);
  return Math.round(clamp(available * 0.43, 228, 520));
}

function sidebarMaxWidth() {
  return Math.round(clamp(workspace.clientWidth * 0.34, 152, 420));
}

function syncPanelWidths() {
  if (!workspace.clientWidth) return;
  const sidebarMax = sidebarMaxWidth();
  if (preferences.sidebarWidth && workspace.clientWidth > 725) {
    workspace.style.setProperty('--rail-width', `${clamp(preferences.sidebarWidth, 152, sidebarMax)}px`);
  } else workspace.style.removeProperty('--rail-width');
  const inspectorMax = inspectorMaxWidth();
  const inspectorWidth = clamp(preferences.inspectorWidth, 228, inspectorMax);
  workspace.style.setProperty('--preview-width', `${inspectorWidth}px`);
  if (windowsCaption) viewerToolbar.style.setProperty('--viewer-sidebar-width', `${librarySidebar.inert ? 0 : librarySidebar.offsetWidth}px`);
  for (const [handle, value, min, max] of [
    [sidebarHandle, librarySidebar.offsetWidth, 152, sidebarMax],
    [inspectorHandle, inspectorWidth, 228, inspectorMax],
  ]) {
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(clamp(Math.round(value), min, max)));
  }
}

function bindPanelResize(handle, element, preference, min, getMaximum, direction) {
  let drag;
  const resize = width => {
    preferences[preference] = clamp(width, min, getMaximum());
    syncPanelWidths();
  };
  handle.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, width: element.offsetWidth };
    handle.setPointerCapture(event.pointerId);
    workspace.classList.add('is-resizing');
    handle.classList.add('is-dragging');
  });
  // High-polling mice can emit several moves in a single frame. Commit
  // the final width and relayout the gallery together, without a second
  // ResizeObserver frame or a new transition for each intermediate value.
  const commitWidth = () => {
    if (!drag) return;
    drag.frame = 0;
    if (viewer) resize(drag.pendingWidth);
    else continuous.resizePanels(() => resize(drag.pendingWidth), false);
  };
  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    drag.pendingWidth = drag.width + (event.clientX - drag.x) * direction;
    if (!drag.frame) drag.frame = requestAnimationFrame(commitWidth);
  });
  handle.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    if (drag.frame) { cancelAnimationFrame(drag.frame); commitWidth(); }
    drag = null;
    workspace.classList.remove('is-resizing');
    handle.classList.remove('is-dragging');
    savePreferences();
  });
  handle.addEventListener('keydown', event => {
    const width = element.offsetWidth;
    const sizes = { ArrowLeft: width - 16 * direction, ArrowRight: width + 16 * direction, Home: min, End: getMaximum() };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    resize(sizes[event.key]);
    savePreferences();
  });
}

bindPanelResize(sidebarHandle, librarySidebar, 'sidebarWidth', 152, sidebarMaxWidth, 1);
bindPanelResize(inspectorHandle, preview, 'inspectorWidth', 228, inspectorMaxWidth, -1);
new ResizeObserver(syncPanelWidths).observe(workspace);

function rateFocusedAsset(event) {
  const target = event.target;
  const activeViewer = viewer;
  const card = target.closest?.('.asset-card');
  if (activeViewer) {
    if (activeViewer.closing || !viewerViewport.contains(target) ||
        target.closest('button, .desktop-video-controls, .desktop-video-notes')) return;
  } else if (!card || !gallery.contains(card) || batchMode || selectedId !== card.dataset.assetId) return;

  const asset = assetById.get(activeViewer ? activeViewer.assetId : card.dataset.assetId);
  if (!asset) return;
  event.preventDefault();
  if (event.repeat || busy || batchWorking || crossLibraryWrite || keyboardRatingPending || organizer.immediatePending) return;
  const gate = inspectorEditGate(asset);
  if (gate) { showToast(gate.text); return; }

  const queue = activeViewer ? previewableAssets : visibleAssets;
  const index = queue.findIndex(item => item.id === asset.id);
  const nextId = preferences.autoAdvanceRating && index >= 0 ? queue[index + 1]?.id : null;
  const onSaved = () => {
    if (!nextId || !preferences.autoAdvanceRating || viewer !== activeViewer || document.activeElement !== target ||
        document.querySelector('dialog[open], [popover]:popover-open')) return;
    if (activeViewer) {
      const next = previewableAssets[previewIndices.get(nextId)];
      if (activeViewer.assetId === asset.id && !activeViewer.closing && next) showViewerAsset(next, 1);
    } else if (!batchMode && selectedId === asset.id) {
      const next = continuous.focus(nextId);
      if (next) selectAsset(nextId, next);
    }
  };
  // The bridge can publish the changed catalogue before the rating response.
  // Move within the visible order before refreshing the rating sort or filter.
  keyboardRatingPending = true;
  void setAssetRating(asset, Number(event.key), { onSaved }).finally(() => {
    keyboardRatingPending = false;
    flushDeferredLibraryState();
  });
}

gallery.addEventListener('keydown', event => {
  if (event.altKey) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) return;
  const target = event.target.closest('.asset-card');
  if (!target) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    const id = continuous.neighbor(target.dataset.assetId, event.key);
    if (id || scrollingGallery.dataset.layout !== 'list') event.preventDefault();
    if (id) {
      const next = continuous.focus(id);
      if (event.shiftKey) selectAssetRange(id, target.dataset.assetId, event.ctrlKey || event.metaKey);
      else selectAsset(id, next);
    }
  }
  if (event.key === 'Home' || event.key === 'End') {
    const asset = event.key === 'Home' ? visibleAssets[0] : visibleAssets.at(-1);
    if (asset) {
      event.preventDefault();
      const next = continuous.focus(asset.id);
      if (event.shiftKey) selectAssetRange(asset.id, target.dataset.assetId, event.ctrlKey || event.metaKey);
      else selectAsset(asset.id, next);
    }
  }
  if (event.key === 'Enter' || event.code === 'Space') {
    const asset = assetById.get(target.dataset.assetId);
    if (!asset) return;
    event.preventDefault();
    if (event.repeat) return;
    if (event.code === 'Space' && (event.ctrlKey || event.metaKey)) toggleBatchItem(asset.id);
    else if (canPreview(asset)) {
      openViewer(asset, target);
    }
  }
});

document.addEventListener('keydown', event => {
  if (event.isComposing || document.querySelector('dialog[open]')) return;
  const shortcut = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (document.querySelector('#a2-display:popover-open, #a2-viewer-actions:popover-open')) return;
  if (appMenu.matches(':popover-open')) {
    if (event.key === 'Escape') return;
    if (appMenu.contains(event.target)) {
      if (event.target.closest('input, select, textarea') ||
          !(shortcut && (key === 'l' || key === 'i') || !shortcut && !event.altKey && event.key === 'F1')) return;
      appMenu.hidePopover();
    }
  }
  if (!shortcut && !event.altKey && event.key === 'F1') { event.preventDefault(); void openHelp(); return; }
  if (desktopWorkspace?.shortcut(event)) return;
  if (shortcut && key === 'l') { event.preventDefault(); openLibraryManager(); return; }
  if (!browseCatalog || event.defaultPrevented) return;
  if (event.altKey && !shortcut && !event.shiftKey && (key === 'arrowleft' || key === 'arrowright')) {
    event.preventDefault();
    goFromNavigationHistory(key === 'arrowleft' ? 'back' : 'forward');
    return;
  }
  if (assetSearch.isOpen && event.key === 'Escape') return;
  if (assetFilters.isOpen && event.key === 'Escape') {
    assetFilters.close();
    return;
  }
  if (event.key === 'Escape' && cancelMarquee()) { event.preventDefault(); return; }
  const formFocused = event.target.closest?.('input, select, textarea, [contenteditable], audio, video, [role="separator"], .inspector-field-tags button');
  if (!formFocused && !shortcut && !event.altKey && !event.shiftKey && event.keyCode !== 229 && /^[0-5]$/.test(key) &&
      !assetSearch.isOpen && !assetFilters.isOpen && !document.fullscreenElement && !document.querySelector('[popover]:popover-open')) {
    rateFocusedAsset(event);
    return;
  }
  if (!viewer && shortcut && !event.altKey && key === 'a' && !formFocused) {
    event.preventDefault();
    selectAllVisibleAssets();
    return;
  }
  if (batchMode && event.key === 'Escape' && !formFocused) {
    event.preventDefault();
    endBatchSelection();
    return;
  }
  if (shortcut && event.shiftKey && !event.altKey && key === 'f') {
    event.preventDefault();
    collectionFinder.open();
    return;
  }
  if ((shortcut && key === 'f') || (!shortcut && !formFocused && !event.altKey && key === '/')) {
    event.preventDefault();
    closeViewer();
    assetSearch.close();
    searchInput.focus();
    searchInput.select();
    return;
  }
  if (shortcut && key === 'i' && writableLibraries().length) {
    event.preventDefault();
    void intake.open();
    return;
  }
  if (viewer && !formFocused && !shortcut && !event.altKey && !event.repeat && key === 't') {
    event.preventDefault(); byId('a2-film-toggle').click(); return;
  }
  if (viewer && event.key === 'Escape') {
    event.preventDefault();
    if (!viewer.player?.dismissOverlay()) closeViewer();
    return;
  }
  if (!formFocused && !shortcut && !event.altKey && !event.repeat && event.key === 'F2' && section !== 'trash') {
    if (batchMode && batchAssetAction('renameAssets')) { event.preventDefault(); return; }
    if (!batchMode) {
      const asset = currentViewerAsset() || assetById.get(selectedId);
      if (writableAsset(asset)) {
        event.preventDefault();
        void stackEditTargets(asset, '名称').then(targets => {
          if (targets.length) organizer.renameAssets(asset.sourceLibraryId, targets);
        });
        return;
      }
      if (asset && selectedMetadataAssets([asset]).length) {
        event.preventDefault();
        void stackEditTargets(asset, '名称').then(targets => {
          if (targets.length) organizer.renameAcrossLibraries(selectedLibraryGroups(targets), targets, 0);
        });
        return;
      }
    }
  }
  if (!formFocused && shortcut && !event.altKey && (key === 'z' || key === 'y' && !event.shiftKey)) {
    const action = key === 'y' || event.shiftKey ? 'redo' : 'undo';
    if (runLocalHistory(action)) { event.preventDefault(); return; }
  }
  if (!formFocused && !shortcut && !event.repeat && event.key === 'Delete') {
    const preview = currentViewerAsset();
    const asset = preview || assetById.get(selectedId);
    if (section === 'trash' || preview?.trashed) {
      if (event.altKey || event.shiftKey || document.querySelector('[popover]:popover-open')) return;
      const selected = !preview && batchMode ? selectedBatchAssets() : asset ? [asset] : [];
      if (purgeSelectedTrash(selected)) event.preventDefault();
      return;
    }
    if (batchMode) {
      event.preventDefault();
      batchAssetAction('trash');
      return;
    }
    if (writableAsset(asset)) { event.preventDefault(); organizer.trash(asset.sourceLibraryId, [asset]); return; }
  }
  if (viewer && event.code === 'Space' && !event.repeat && !shortcut && !formFocused && !event.target.closest('button')) {
    event.preventDefault();
    if (viewer.player) viewer.player.togglePlayback();
    else closeViewer();
    return;
  }
  if (viewer && !shortcut && !event.altKey && !formFocused) {
    if (!event.shiftKey && (event.code === 'Comma' || event.code === 'Period') &&
        viewer.player && currentViewerAsset()?.kind === 'video' && !document.querySelector('[popover]:popover-open')) {
      event.preventDefault();
      void nudgeVideo(currentViewerAsset(), viewer.player, event.code === 'Comma' ? -1 : 1);
      return;
    }
    if (key === 'j' || key === 'k' || key === 'l') {
      const kind = currentViewerAsset()?.kind;
      const player = viewer.player;
      const videoShortcut = kind === 'video' && !event.shiftKey && !document.querySelector('[popover]:popover-open');
      if (key === 'k' && videoShortcut && player) {
        event.preventDefault();
        player.pause();
        return;
      }
      if (key !== 'k' && (kind === 'audio' || videoShortcut) && player?.seekBy(key === 'j' ? -5 : 5)) {
        event.preventDefault();
        return;
      }
    }
    if ((event.key === 'PageUp' || event.key === 'PageDown') &&
        pdfPreviews.get(viewerMedia)?.move(event.key === 'PageUp' ? -1 : 1)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      moveViewer(event.key === 'ArrowLeft' ? -1 : 1);
    }
    if (key === 'f') { event.preventDefault(); toggleViewerFocus(); }
  }
  if (!viewer && event.code === 'Space' && !event.repeat && !shortcut && !formFocused && !event.target.closest('button')) {
    const asset = assetById.get(selectedId);
    if (asset && canPreview(asset)) {
      event.preventDefault();
      openViewer(asset);
    }
  }
  if (event.key === 'Escape') {
    if (!viewer && leaveImportedBatch(true)) { event.preventDefault(); return; }
    if (document.activeElement === searchInput && searchInput.value) {
      assetSearch.restore('', assetSearch.field);
      resetSearchGallery();
    } else if (selectedId !== null) clearSelection();
  }
});

function openLibraryManager() {
  renderLibraries();
  renderStatus();
  if (!librariesDialog.open) librariesDialog.showModal();
}

function openHelp() {
  if (!shortcutDialog.open) shortcutDialog.showModal();
}

function mergeLegacyPresets(storage, presets) {
  let added = 0;
  let existing = 0;
  let skipped = 0;
  const limits = {
    'jiancang-rename-presets-v1': 256,
    'jiancang-export-presets-v1:originals': 64,
    'jiancang-export-presets-v1:conversion': 64,
  };
  const nameKey = row => typeof row?.name === 'string' ? row.name.trim().normalize().toLowerCase() : '';
  for (const [key, limit] of Object.entries(limits)) {
    const incoming = presets?.[key];
    if (!Array.isArray(incoming) || !incoming.length) continue;
    let notHandled = incoming.length;
    try {
      const raw = storage.getItem(key);
      const saved = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(saved)) throw new Error('预设格式无效。');
      const names = new Set(saved.map(nameKey));
      const additions = new Map();
      for (const row of incoming) {
        const name = nameKey(row);
        if (name && names.has(name)) {
          existing++;
          notHandled--;
        } else if (name && saved.length + additions.size < limit && !additions.has(name)) {
          additions.set(name, row);
        }
      }
      if (additions.size) {
        storage.setItem(key, JSON.stringify([...saved, ...additions.values()]));
        added += additions.size;
        notHandled -= additions.size;
      }
    } catch { /* Leave the current presets alone if storage cannot be read or written. */ }
    skipped += notHandled;
  }
  return { added, existing, skipped };
}

async function importLegacyPresets(event) {
  const button = event.currentTarget;
  const status = byId('help-preset-result');
  button.disabled = true;
  status.textContent = '正在读取见藏旧版预设…';
  try {
    const { presets, skipped: invalid = 0 } = await bridge.importLegacyPresets();
    const { added, existing, skipped } = mergeLegacyPresets(localStorage, presets);
    const messages = [];
    if (added) messages.push(`已导入 ${added} 个预设。`);
    if (existing) messages.push(`已保留 ${existing} 个同名预设。`);
    if (skipped + invalid) messages.push(`有 ${skipped + invalid} 项无法导入。`);
    status.textContent = messages.join('') || '未找到见藏旧版预设。';
  } catch (error) {
    status.textContent = error.message || '无法导入旧版预设。';
  } finally {
    button.disabled = false;
  }
}

const appMenuTriggers = [...document.querySelectorAll('[data-app-menu-trigger]')];
const appMenuCommands = [...appMenu.querySelectorAll('[data-app-command]')];
let appMenuTrigger;

function positionAppMenu() {
  const bounds = appMenuTrigger?.getBoundingClientRect();
  if (!bounds?.height) return;
  appMenu.style.setProperty('--app-menu-left', `${Math.max(8, bounds.left)}px`);
  appMenu.style.setProperty('--app-menu-top', `${bounds.bottom + 5}px`);
}

function refreshAppMenu() {
  for (const command of appMenuCommands) {
    const control = byId(command.dataset.appCommand);
    command.disabled = control.hidden || control.disabled;
    if (control.title && command.hasAttribute('data-app-command-title')) {
      command.querySelector('[data-app-command-label]').textContent = control.title;
    }
  }
}

for (const trigger of appMenuTriggers) {
  trigger.addEventListener('click', () => { appMenuTrigger = trigger; });
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (!appMenu.matches(':popover-open')) trigger.click();
  });
}

appMenu.addEventListener('beforetoggle', event => {
  const opening = event.newState === 'open';
  if (opening) {
    appMenuTrigger = event.source || appMenuTrigger || appMenuTriggers.find(trigger => trigger.offsetHeight);
    refreshAppMenu();
    positionAppMenu();
  }
  for (const trigger of appMenuTriggers) {
    trigger.setAttribute('aria-expanded', String(opening && trigger === appMenuTrigger));
  }
});

for (const command of appMenuCommands) {
  command.addEventListener('click', () => {
    const control = byId(command.dataset.appCommand);
    if (control.disabled || control.hidden) return;
    const themeOrigin = control.id === 'theme-button' ? command.getBoundingClientRect() : null;
    appMenu.hidePopover();
    if (themeOrigin) window.jiancangAppearance.toggle(themeOrigin);
    else control.click();
  });
}

byId('browse-handoff').addEventListener('click', () => {
  appMenu.hidePopover();
  browseHandoff.show();
});
byId('open-browser-capture').addEventListener('click', () => {
  appMenu.hidePopover();
  void browserCaptureTools.open();
});

appMenu.addEventListener('keydown', event => {
  if (!event.target.matches('.app-menu-command') || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const available = [...appMenu.querySelectorAll('.app-menu-command')]
    .filter(command => !command.disabled && command.getClientRects().length);
  const current = available.indexOf(event.target);
  if (event.key === 'Home') available[0]?.focus();
  else if (event.key === 'End') available.at(-1)?.focus();
  else {
    const step = event.key === 'ArrowUp' ? -1 : 1;
    available[(current + step + available.length) % available.length]?.focus();
  }
});

document.addEventListener('focusin', event => {
  if (appMenu.matches(':popover-open') && !appMenu.contains(event.target) && !appMenuTriggers.includes(event.target)) {
    appMenu.hidePopover();
  }
});

window.addEventListener('resize', () => {
  if (appMenu.matches(':popover-open')) positionAppMenu();
});

function applyTheme(theme, following) {
  const dark = theme === 'dark';
  for (const id of ['theme-button', 'viewer-theme']) {
    const button = byId(id);
    button.replaceChildren(glyph(dark ? 'sun' : 'moon'));
    button.setAttribute('aria-pressed', String(dark));
    button.title = dark ? '切换到浅色主题' : '切换到深色主题';
    button.setAttribute('aria-label', button.title);
  }
  for (const control of document.querySelectorAll('[data-follow-system-theme]')) {
    control.setAttribute('aria-checked', String(following));
  }
  const selector = byId('manual-theme');
  if (selector) {
    selector.value = theme;
    selector.disabled = following;
  }
  appMenu.querySelector('[data-app-command="theme-button"] [data-icon]')?.replaceChildren(glyph(dark ? 'sun' : 'moon'));
  if (appMenu.matches(':popover-open')) refreshAppMenu();
}

function toggleTheme(event) {
  window.jiancangAppearance.toggle(event.currentTarget.getBoundingClientRect());
  motion(event.currentTarget, [{ transform: 'scale(.86)' }, { transform: 'scale(1)' }], 155);
}

function currentViewerAsset() { return assetById.get(viewer?.assetId); }

scrollingGallery.addEventListener('scroll', () => {
  clearTimeout(workspaceSaveTimer);
  workspaceSaveTimer = setTimeout(rememberWorkspace, 180);
  scheduleSessionSave();
}, { passive: true });
byId('collection-tree').addEventListener('click', event => {
  if (event.target.closest('button.collection-toggle')) rememberWorkspace();
});
window.addEventListener('pagehide', rememberWorkspace);
window.addEventListener('pagehide', saveLastSession);
window.addEventListener('blur', saveLastSession);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveLastSession(); });
byId('collection-tree').addEventListener('click', scheduleSessionSave);
byId('shortcut-help').addEventListener('click', openHelp);
byId('shortcut-close').addEventListener('click', () => shortcutDialog.close());
const ratingAutoAdvance = byId('keyboard-rating-auto-advance');
ratingAutoAdvance.checked = preferences.autoAdvanceRating;
ratingAutoAdvance.addEventListener('change', () => {
  preferences.autoAdvanceRating = ratingAutoAdvance.checked;
  savePreferences();
});
if (typeof bridge.importLegacyPresets === 'function') {
  byId('help-preset-migration').hidden = false;
  byId('help-import-presets').addEventListener('click', importLegacyPresets);
}

byId('connect-button').addEventListener('click', () => requestState('chooseDirectory'));
for (const button of document.querySelectorAll('[data-library-open-action]')) {
  button.addEventListener('click', async () => {
    try {
      if (button.dataset.libraryOpenAction === 'cancel') await bridge.cancelLibraryOpen();
      else {
        const result = await bridge.revealLibraryOpenFolder();
        if (!result?.ok) showToast(result?.message || '暂时无法打开素材库文件夹。');
      }
    } catch { showToast('素材库操作未完成，请重试。'); }
  });
}
byId('refresh-button').addEventListener('click', () => scopeId === null ? requestState('refreshAll') : requestState('refresh', scopeId));
byId('manage-libraries-button').addEventListener('click', openLibraryManager);
byId('recover-libraries-button').addEventListener('click', openLibraryManager);
byId('close-libraries-button').addEventListener('click', () => librariesDialog.close());
byId('add-sync-library').addEventListener('click', () => requestState('chooseDirectory', 'jiancang'));
byId('open-local-library').addEventListener('click', () => requestState('chooseDirectory', 'local'));
byId('connect-create-local').addEventListener('click', intake.create);
byId('connect-restore-backup').addEventListener('click', () => backupTools.open());
byId('create-local-library').addEventListener('click', intake.create);
byId('local-backup-button').addEventListener('click', () => {
  librariesDialog.close();
  backupTools.open(scopeId);
});
byId('storage-management-button').addEventListener('click', () => {
  librariesDialog.close();
  storageTools.open();
});
byId('local-import-button').addEventListener('click', () => void intake.open());
byId('cloud-originals-button').addEventListener('click', () => {
  librariesDialog.close();
  cloudTools.open(scopeId);
});
byId('project-boards-button').addEventListener('click', () => boards.open());
byId('picking-shortlists-button').addEventListener('click', () => {
  const selection = currentSelectionIds();
  const ids = selection.size ? selection : stashOriginals;
  pickingShortlists.open([...ids].map(id => assetById.get(id)).filter(Boolean));
});
byId('tag-manager-button').addEventListener('click', () => visual.openCuration('tags'));
byId('curation-button').addEventListener('click', () => visual.openCuration());
byId('duplicate-review-button').addEventListener('click', () => duplicates.open());
byId('folder-inbox-button').addEventListener('click', () => inboxTools.open());
byId('save-smart-collection').addEventListener('click', smart.create);
byId('suggestions-settings-button').addEventListener('click', () => suggestionTools.settings());
function filterHealthRows() {
  syncAffectedLimit = 40;
  const entry = state.libraries.find(item => item.id === syncPanelId);
  if (entry) renderSyncDiagnostics(entry, catalogEntries().find(item => item.libraryId === syncPanelId)?.library);
}
byId('sync-health-filter').addEventListener('change', filterHealthRows);
byId('sync-health-search').addEventListener('input', filterHealthRows);
byId('sync-health-copy').addEventListener('click', async () => {
  const library = catalogEntries().find(item => item.libraryId === syncPanelId)?.library;
  const lines = window.syncHealthTools.problems(healthMatches(syncHealthSummary(library)));
  if (!lines.length) return;
  try {
    await navigator.clipboard.writeText(lines.join('\r\n'));
    byId('sync-health-filter-note').textContent = `已复制 ${lines.length} 项原件异常。`;
  } catch { byId('sync-health-filter-note').textContent = '无法写入剪贴板，请重试。'; }
});
byId('sync-health-run').addEventListener('click', async () => {
  const id = syncPanelId;
  if (syncPanelBusy || syncHealthChecking || !id) return;
  syncHealthChecking = id;
  syncPanelError = null;
  renderSyncPanel();
  try {
    const result = await window.jiancangTauriPlatform.checkSyncOriginals(id);
    if (!result?.ok || !result.state) throw new Error(result?.message || '未完成校验，请重试。');
    setState(result.state);
    const summary = syncHealthSummary(result.state.catalogs.find(item => item.libraryId === id)?.library);
    const audit = result.audit ? '新校验 ' + result.audit.checked + ' 份，复用 ' + result.audit.reused + ' 份。' : '';
    showToast(audit + `已校验 ${summary.matched} / ${summary.total} 份，自动重连 ${summary.reconnected} 份。`);
  } catch (error) {
    const message = error.message || '原件检查失败，请重试。';
    if (syncPanelId === id && byId('sync-write-dialog').open) syncPanelError = message;
    else showToast(message);
  } finally {
    syncHealthChecking = null;
    if (byId('sync-write-dialog').open) renderSyncPanel();
  }
});
byId('sync-status-button').addEventListener('click', () => openSyncPanel(scopeId));
byId('sync-write-close').addEventListener('click', () => byId('sync-write-dialog').close());
byId('sync-write-dialog').addEventListener('close', () => clearTimeout(syncBackfillTimer));
byId('sync-write-affected-more').addEventListener('click', () => {
  syncAffectedLimit += 40;
  renderSyncPanel();
});
byId('sync-write-backfill-toggle').addEventListener('click', () =>
  void refreshSyncBackfill(syncBackfillJob?.active ? 'pause' : 'start'));
byId('sync-write-toggle').addEventListener('click', () => void applySyncAction('toggle'));
byId('sync-write-retry').addEventListener('click', () => void applySyncAction('retry'));
byId('sync-write-reveal-folder').addEventListener('click', () => void revealSyncLocation('revealLibrary'));
byId('sync-write-reveal-latest').addEventListener('click', () => void revealSyncLocation('revealLatestSyncRecord'));
byId('sync-write-originals').addEventListener('click', () => {
  const id = syncPanelId;
  byId('sync-write-dialog').close();
  if (id) cloudTools.open(id);
});
byId('sync-write-conflicts').addEventListener('click', () => {
  const entry = state.libraries.find(item => item.id === syncPanelId && item.kind === 'jiancang' && item.format);
  if (entry) void syncConflicts.open({ id: entry.id, name: libraryName(entry), writable: entry.syncWritable });
});
byId('local-undo-button').addEventListener('click', () => runLocalHistory('undo'));
byId('local-redo-button').addEventListener('click', () => runLocalHistory('redo'));
byId('new-local-collection').addEventListener('click', () => {
  const target = localTarget();
  if (target) organizer.collection(target.id, localCollections(target.id), { parentId: target.collection });
});
byId('collection-menu').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.stopPropagation();
    return;
  }
  const sideways = ['ArrowLeft', 'ArrowRight'].includes(event.key);
  if (sideways && !document.activeElement?.matches('.collection-color-swatch')) return;
  if (!sideways && !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const selector = sideways ? '.collection-color-swatch' : 'button';
  const choices = [...event.currentTarget.querySelectorAll(`${selector}:not(:disabled)`)].filter(button => !button.closest('[hidden]'));
  const index = choices.indexOf(document.activeElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
    : (index + (event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1) + choices.length) % choices.length;
  choices[next]?.focus();
});
byId('add-eagle-library').addEventListener('click', () => requestState('chooseDirectory', 'eagle'));
byId('toggle-inspector').addEventListener('click', toggleInspector);
byId('viewer-inspector').addEventListener('click', toggleInspector);
byId('theme-button').addEventListener('click', toggleTheme);
byId('browse-back').addEventListener('click', () => goFromNavigationHistory('back'));
byId('browse-forward').addEventListener('click', () => goFromNavigationHistory('forward'));
byId('find-collection').addEventListener('click', () => collectionFinder.open());
byId('clear-selection-stash').addEventListener('click', () => {
  if (section !== 'stash') return;
  pickingTray.confirmClear();
});
byId('empty-local-trash').addEventListener('click', () => {
  const catalog = visibleLocalTrash();
  if (!catalog) return;
  confirmTrashPurge(catalog.libraryId, trashTargets(catalog.libraryId), { all: true });
});
byId('retry-local-trash').addEventListener('click', () => {
  const catalog = visibleLocalTrash();
  if (catalog?.library.pendingPurge) void organizer.retryPurge(catalog.libraryId, catalog.revision);
});
byId('viewer-local-trash').addEventListener('click', () => {
  const asset = currentViewerAsset();
  if (writableAsset(asset) && !asset.trashed) organizer.trash(asset.sourceLibraryId, [asset]);
});
byId('viewer-quick-favorite').addEventListener('click', () => {
  const asset = currentViewerAsset();
  toggleFavoriteAsset(asset);
});
byId('viewer-image-tools').addEventListener('click', () => {
  const asset = currentViewerAsset();
  if (canEditImage(asset)) void imageTools.open(asset);
});
byId('viewer-video-trim').addEventListener('click', () => openVideoTrim(currentViewerAsset()));
byId('close-export-results').addEventListener('click', () => exportDialog.close());
byId('close-compare').addEventListener('click', () => compareDialog.close());
compareDialog.addEventListener('close', () => {
  if (compareDialog.open) return;
  comparison?.dispose();
  comparison = null;
  byId('compare-content').replaceChildren();
});
byId('viewer-theme').addEventListener('click', toggleTheme);
byId('viewer-export').addEventListener('click', event => {
  const asset = currentViewerAsset();
  if (asset) perform('exportAsset', asset, '已导出原件。', event.currentTarget);
});
byId('viewer-reveal').addEventListener('click', event => {
  const asset = currentViewerAsset();
  if (asset) perform('revealAsset', asset, '', event.currentTarget);
});
byId('viewer-close').addEventListener('click', () => closeViewer());
viewerViewport.addEventListener('contextmenu', event => {
  const asset = currentViewerAsset();
  if (!asset || event.defaultPrevented || event.target.closest('input, textarea, button, select')) return;
  event.preventDefault();
  void showAssetMenu(asset, null, viewerMedia, event);
});
byId('viewer-previous').addEventListener('click', () => moveViewer(-1));
byId('viewer-next').addEventListener('click', () => moveViewer(1));
byId('viewer-fit').addEventListener('click', () => setViewerMode('fit'));
byId('viewer-actual').addEventListener('click', () => setViewerMode('actual'));
byId('viewer-focus').addEventListener('click', toggleViewerFocus);
byId('viewer-zoom').addEventListener('input', event => {
  const geometry = viewer?.geometry;
  if (!geometry) return;
  const { minimum, maximum } = geometry;
  setViewerScale(minimum * Math.pow(maximum / minimum, event.currentTarget.valueAsNumber / 100));
});
const corners = byId('square-corners');
try { corners.checked = localStorage.getItem('jc.square') === 'true'; } catch {}
document.documentElement.classList.toggle('square-tiles', corners.checked);
corners.addEventListener('change', () => {
  document.documentElement.classList.toggle('square-tiles', corners.checked);
  try { localStorage.setItem('jc.square', String(corners.checked)); } catch {}
});
byId('tile-gap').addEventListener('input', event => {
  const gap = event.target.valueAsNumber;
  byId('gap-value').value = gap;
  applyGalleryLayout({ gap });
});
preferredSize.addEventListener('input', () => applyGalleryLayout({ tileSize: preferredSize.valueAsNumber }, false));
preferredSize.addEventListener('change', () => { collectionLayouts.save(); savePreferences(); });
layoutSelect.addEventListener('change', () => {
  if (layoutSelect.value === 'default') {
    collectionLayouts.clear(collectionLayoutKey());
    const layout = galleryLayout();
    syncGalleryLayout(layout);
    continuous.relayout({ ...projectedLayout(layout), animate: true });
  } else applyGalleryLayout({ layout: layoutSelect.value });
});
listHeader.addEventListener('click', event => {
  const column = event.target.closest('button[data-list-sort]');
  if (!column || !browseCatalog || visual.comparison) return;
  const field = listSortKey(column.dataset.listSort);
  const alreadySorted = sortSelect.value === field || column.dataset.listSort === 'date' && sortSelect.value === 'date';
  reverseSort = alreadySorted ? !reverseSort : false;
  sortSelect.value = field;
  renderGallery({ animate: false });
});
byId('card-density').onchange=e=>{
  preferences.compact=e.target.value==='compact';
  applyGalleryLayout({captions:e.target.value!=='none'});
  savePreferences();
};
const captionsButton = byId('toggle-captions');
syncGalleryLayout();
captionsButton.addEventListener('click', () => applyGalleryLayout({ captions: !galleryLayout().captions }));
sortSelect.addEventListener('change', () => {
  reverseSort = false;
  resetGallery();
});
byId('close-warnings-button').addEventListener('click', () => warningsDialog.close());
byId('warnings-button').addEventListener('click', () => readingDiagnostics.open());

window.jiancangAppearance.bind({
  render: applyTheme,
  save: savePreferences,
  setNative(override) {
    if (window.jiancangTauriPlatform || (windowsCaption && override !== null)) {
      return window.jiancang.setWindowAppearance(override);
    }
  },
});
byId('advanced-filter-slot').append(assetFilters.element);
// Conditions stay in the search control. Nothing is inserted into the grid toolbar.
searchInput.after(visual.chips);
visual.chips.classList.add('search-tokens');
for (const [control, icon, label] of [[naturalSearch, 'sparkle', '按描述找图与视频']]) {
  control.className = 'icon-button search-image-drop';
  control.replaceChildren(glyph(icon));
  control.setAttribute('aria-label', label);
  control.title = label;
  byId('search-key').before(control);
}
const a2 = createA2Workspace();
desktopWorkspace = window.createDesktopWorkspace();
smart.render();
const searchShell = byId('search-shell');
const indexText = byId('search-index-text');
indexText.onclick = () => visual.indexText();
byId('search-options').addEventListener('toggle', () => visual.indexStatus());
let searchIndexTimer;
searchInput.addEventListener('input', event => {
  clearTimeout(searchIndexTimer);
  if (!event.isComposing) searchIndexTimer = setTimeout(() => {
    if (['all','ocr'].includes(assetSearch.field) && searchInput.value.trim().length >= 2) visual.indexText(true);
  }, 700);
});
const referencePicker = node('input');
referencePicker.type='file';
referencePicker.multiple=true;
referencePicker.accept='image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp';
referencePicker.hidden=true;
referencePicker.onchange=()=>{const files=[...referencePicker.files];referencePicker.value='';if(files.length)beginVisualDrop(files);};
function makeIconAction(title, icon, extra = '') {
  const button = node('button', 'icon-button ' + extra);
  button.type = 'button';
  button.title = title;
  button.setAttribute('aria-label', title);
  button.append(glyph(icon));
  return button;
}
const pickImageButton = makeIconAction('以图搜图', 'image', 'search-image-drop');
pickImageButton.type='button';
pickImageButton.title='以图搜图 · 选择参考图和区域';
const imageOptions = node('div','image-options');
imageOptions.popover = 'auto';
imageOptions.id = 'image-options';
pickImageButton.popoverTargetElement = imageOptions;
pickImageButton.setAttribute('aria-controls',imageOptions.id);
const chooseImages = makeButton('选择 1–4 张图片', 'image', 'outline-button', () => referencePicker.click());
imageOptions.append(visual.referenceRegion,...visual.matchControls,chooseImages);
imageOptions.addEventListener('beforetoggle',e=>{
  const opening = e.newState === 'open';
  pickImageButton.setAttribute('aria-expanded',String(opening));
  if (opening) closeSearchTool();
});
function placeImageOptions() {
  if (!imageOptions.matches(':popover-open')) return;
  const box = pickImageButton.getBoundingClientRect();
  imageOptions.style.left = Math.max(8,Math.min(innerWidth-8,box.right)-imageOptions.offsetWidth)+'px';
  imageOptions.style.top = box.bottom+9+'px';
}
imageOptions.addEventListener('toggle',placeImageOptions);
window.addEventListener('resize',placeImageOptions);
byId('search-key').before(pickImageButton);
document.body.append(referencePicker,imageOptions);

// Non-modal, anchored to the search field. Keep the native close event for
// cancelling local jobs, with external service consent still strictly modal.
let activeSearchTool;
function closeSearchTool() {
  if (activeSearchTool?.panel.open) activeSearchTool.panel.close();
  activeSearchTool?.button.setAttribute('aria-expanded', 'false');
  activeSearchTool = null;
}
function placeSearchTool() {
  if (!activeSearchTool) return;
  const {panel} = activeSearchTool;
  const box = searchShell.getBoundingClientRect();
  panel.style.width = Math.min(innerWidth - 16, Math.max(360, box.width)) + 'px';
  panel.style.left = Math.max(8, Math.min(box.left, innerWidth - panel.offsetWidth - 8)) + 'px';
  panel.style.top = box.bottom + 6 + 'px';
  panel.style.maxHeight = Math.max(0, innerHeight - box.bottom - 16) + 'px';
}
window.showJianCangSearchTool = (panel, button) => {
  closeSearchTool();
  assetSearch.close();
  const palette = byId('quick-palette');
  if (palette?.matches(':popover-open')) palette.hidePopover();
  if (imageOptions.matches(':popover-open')) imageOptions.hidePopover();
  panel.classList.add('search-tool-surface');
  activeSearchTool = {panel, button};
  button.setAttribute('aria-expanded', 'true');
  panel.addEventListener('close', () => {
    if (!panel.open && activeSearchTool?.panel === panel) closeSearchTool();
  }, {once:true});
  panel.show();
  placeSearchTool();
  // CSS owns both directions so a second click can reverse the transition.
};
for (const control of [naturalSearch]) control.addEventListener('click', event => {
  if (activeSearchTool?.button === control) { event.stopImmediatePropagation(); closeSearchTool(); }
}, true);
window.addEventListener('resize', placeSearchTool);
new ResizeObserver(placeSearchTool).observe(searchShell);
document.addEventListener('pointerdown', event => {
  const active = activeSearchTool;
  if (!active || active.panel.contains(event.target) || active.button.contains(event.target) ||
      event.target.closest('dialog:modal') || event.target === searchInput) return;
  closeSearchTool();
},true);
document.addEventListener('keydown', event => {
  if (!activeSearchTool || event.key !== 'Escape' || event.isComposing || document.querySelector('dialog:modal')) return;
  event.preventDefault(); event.stopImmediatePropagation();
  const {button} = activeSearchTool;
  closeSearchTool();
  button.focus({preventScroll:true});
},true);

// Quick colour lookup shares the detailed search's current filters, local
// index and bounded recent colours. No secondary copy of the search state.
function installQuickPalette() {
  const button = makeIconAction('按颜色查找', 'palette', 'search-image-drop');
  const popup = node('div', 'quick-palette');
  button.id = 'color-search-button';
  popup.id = 'quick-palette';
  popup.popover = 'auto';
  popup.setAttribute('role', 'region');
  popup.setAttribute('aria-label', '按颜色查找');
  button.popoverTargetElement = popup;
  button.setAttribute('aria-controls', popup.id);
  button.setAttribute('aria-expanded', 'false');
  pickImageButton.before(button);
  document.body.append(popup);
  const hues = node('div', 'quick-hues');
  const tones = node('div', 'quick-tones');
  const bottom = node('div', 'quick-bottom');
  const recent = node('div', 'quick-recent');
  const hex = node('input');
  hex.placeholder = '#RRGGBB';
  hex.setAttribute('aria-label', '十六进制色值');
  hex.autocomplete = 'off';
  hex.maxLength = 7;
  hex.spellcheck = false;
  const indexAction = node('button', 'quick-index', '尚无颜色索引，前往分析图片');
  indexAction.type = 'button';
  indexAction.hidden = true;
  const facets = node('div','palette-options');
  function menu(label, choices) {
    const select = node('select');
    select.setAttribute('aria-label',label);
    select.title = label;
    for (const [key,text] of choices) select.add(new Option(text,key));
    facets.append(select);
    return select;
  }
  const match = menu('匹配方式', [['hex','色值'],['primary','主色'],['any','任一色'],['all','全部色']]);
  const tolerance = menu('接近程度', [['strict','精确'],['standard','适中'],['broad','宽松']]);
  const share = menu('颜色最低占比', [['0','不限面积'],['5','≥ 5%'],['10','≥ 10%'],['20','≥ 20%'],['35','≥ 35%'],['50','≥ 50%'],['75','≥ 75%']]);
  const clearColor = makeIconAction('清除颜色条件','close');
  const names = ['red','orange','yellow','green','cyan','blue','purple','pink','brown','white','gray','black'];
  const selectedNames = new Set();
  let selected = '';
  const selection = () => ({ color:match.value === 'hex' ? selected : '', colors:[...selectedNames],
      colorMatch:match.value, tolerance:tolerance.value, minimumShare:Number(share.value) });
  function commitColor() {
    const ok = visual.setPalette(selection());
    indexAction.hidden = ok;
    indexAction.textContent = Number(share.value) ? '缺少面积数据，点此补建图片索引' : '尚无颜色索引，点此分析图片';
    refresh(selected);
  }
  clearColor.onclick = () => { selected=''; selectedNames.clear(); share.value='0'; commitColor(); };
  facets.append(clearColor);
  share.onchange = tolerance.onchange = commitColor;
  match.onchange = () => {
    const i=colors.findIndex(v=>v.toUpperCase()===selected);
    if (match.value==='hex') {
      selected = colors[names.indexOf([...selectedNames][0])]?.toUpperCase() || selected;
      selectedNames.clear();
    } else {
      if (i>=0) selectedNames.add(names[i]);
      selected='';
    }
    commitColor();
  };
  indexAction.onclick = () => {
    popup.hidePopover();
    visual.openAnalysis(selection());
  };
  function refresh(color) {
    selected = color.toUpperCase();
    hex.value = selected;
    tolerance.disabled = match.value !== 'hex';
    clearColor.disabled = !selected && !selectedNames.size;
    button.classList.toggle('search-active',!clearColor.disabled);
    hex.setCustomValidity('');
    const keepFocus = recent.contains(document.activeElement);
    const entries = visual.recentColors().slice(0, 6);
    recent.replaceChildren(glyph('history'), ...entries.map(dot));
    if (!entries.length) recent.append(node('span', '', '最近使用'));
    for (const swatch of popup.querySelectorAll('[data-swatch]')) {
      swatch.setAttribute('aria-pressed', String(swatch.dataset.swatch === selected || selectedNames.has(swatch.dataset.hue)));
    }
    if (keepFocus) recent.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  }
  function choose(color) {
    match.value='hex';
    selectedNames.clear();
    selected=color.toUpperCase();
    commitColor();
    place();
  }
  function dot(value) {
    const control = node('button');
    control.type = 'button';
    const label = value.toUpperCase();
    control.setAttribute('aria-label', '查找 ' + label);
    control.title = label;
    control.dataset.swatch = label;
    control.style.backgroundColor = value;
    control.onclick = () => choose(value);
    return control;
  }
  const colors = ['#e64537','#f58e31','#f3cb38','#5eae56','#2cb6ba','#3588dc','#8956be','#db639f','#87543b','#ffffff','#939393','#191919'];
  hues.append(...colors.map((value,i) => {
    const swatch=dot(value);
    swatch.dataset.hue=names[i];
    swatch.onclick=event=>{
      if (match.value==='hex' && !event.shiftKey) { choose(value); return; }
      if (match.value==='hex') {
        match.value='any';
        const prev=colors.findIndex(v=>v.toUpperCase()===selected);
        if (prev>=0) selectedNames.add(names[prev]);
      }
      selected='';
      if (!selectedNames.delete(names[i])) selectedNames.add(names[i]);
      commitColor();
    };
    return swatch;
  }));
  for (const [tint, mix] of [[255,.70],[255,.33],[0,.07],[0,.42]]) {
    for (const value of colors.slice(0,9).concat('#dfdfdf','#939393','#303030')) {
      const tone = value.replace(/[a-f0-9]{2}/gi, channel =>
        Math.round(parseInt(channel, 16) * (1 - mix) + tint * mix).toString(16).padStart(2, '0'));
      tones.append(dot(tone));
    }
  }
  const submit = makeIconAction('应用色值', 'check');
  submit.onclick = () => {
    const value = hex.value.trim().replace(/^#/, '');
    if (/^[a-f0-9]{6}$/i.test(value)) choose('#' + value);
    else {
      hex.setCustomValidity('请输入六位 HEX 色值');
      hex.reportValidity();
    }
  };
  hex.oninput = () => hex.setCustomValidity('');
  hex.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); submit.click(); }
  };
  bottom.append(recent, hex, submit);
  popup.append(hues, tones, bottom, facets, indexAction);
  function place() {
    if (!popup.matches(':popover-open')) return;
    const anchor = button.getBoundingClientRect();
    popup.style.left = Math.max(8, Math.min(innerWidth - popup.offsetWidth - 8, anchor.right - popup.offsetWidth)) + 'px';
    popup.style.top = anchor.bottom + 9 + 'px';
  }
  popup.addEventListener('beforetoggle', event => {
    const open = event.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (!open) return;
    indexAction.hidden = true;
    closeSearchTool();
    const state = visual.snapshot();
    const current = state.color;
    const exact = /^#[0-9a-f]{6}$/i.test(current);
    match.value = !current || exact ? 'hex' : state.colorMatch || 'primary';
    selectedNames.clear();
    if (current && !exact) for (const c of state.colors || [current]) selectedNames.add(c);
    share.value = String(state.minimumShare || 0);
    tolerance.value = state.tolerance || 'standard';
    refresh(exact ? current : '');
  });
  popup.addEventListener('toggle', () => {
    if (!popup.matches(':popover-open')) return;
    place();
    motion(popup, [{opacity: 0, transform: 'translateY(-5px)'}, {opacity: 1, transform: 'none'}], 145);
  });
  window.addEventListener('resize', place);
  window.openJianCangPalette = value => {
    if (!popup.matches(':popover-open')) popup.showPopover();
    if (value) choose(value);
  };
}
installQuickPalette();

const dragCue = node('span', 'search-drag-cue', '放进来，找相似的');
dragCue.prepend(glyph('image'));
searchShell.append(dragCue);
let arriving;
function flyReference(source, origin) {
  if (!origin || !source || reduceMotion.matches || !searchShell.clientWidth) return;
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  if (!width || !height) return;
  const tile = node('canvas','search-arrival');
  tile.setAttribute('aria-hidden', 'true');
  tile.width = tile.height = 144;
  const side = Math.min(width, height);
  const ctx = tile.getContext('2d');
  if (!ctx) return;
  try { ctx.drawImage(source,(width-side)/2,(height-side)/2,side,side,0,0,144,144); }
  catch { return; }
  const target = searchInput.getBoundingClientRect();
  const x = byId('query-sample')?.getBoundingClientRect().left ?? target.left;
  const deltaX = x + 13 - origin.x, deltaY = target.top + target.height / 2 - origin.y;
  tile.style.left = origin.x - 36 + 'px';
  tile.style.top = origin.y - 36 + 'px';
  arriving?.cancel();
  document.body.append(tile);
  arriving = tile.animate([
    { transform: 'rotate(-6deg) scale(.95)' },
    { transform: 'translate(' + deltaX*.58 + 'px,' + (deltaY*.58 - 10) + 'px) rotate(-3deg) scale(.72)', offset: .48 },
    { transform: 'translate(' + deltaX + 'px,' + deltaY + 'px) scale(.36)' },
  ], {duration: 285, easing: 'cubic-bezier(.23,.72,.22,1)'});
  const remove = () => tile.remove();
  void arriving.finished.then(remove, remove);
}
function beginVisualDrop(files, asset, origin, refs) {
  closeSearchTool();
  if (imageOptions.matches(':popover-open')) imageOptions.hidePopover();
  if (byId('quick-palette')?.matches(':popover-open')) byId('quick-palette').hidePopover();
  if (viewer) closeViewer({restore:false});
  if (asset?.kind === 'image') {
    const references = refs || [asset];
    if (references.length <= 4 && references.every(a => a.kind === 'image' && !a.trashed)) {
      flyReference(cardImage(asset.id) || displayedPhoto(preview), origin);
    }
    return visual.dropAssets(references);
  }
  if (!files.length) { showToast('请拖入本地图片或图库中的图片'); return; }
  void visual.dropImages(files, canvas => flyReference(canvas, origin));
}
function endSearchDrag() {
  searchShell.classList.remove('search-drop','search-receptive');
  pickingTray.drag(false);
}
for (const name of ['dragenter','dragover','drop']) {
  window.addEventListener(name,event => {
    const dt = event.dataTransfer;
    if (!dt || (!dt.types.includes('Files') && !collectionDrag && !nativeDrag)) return;
    const trayTarget = pickingTray.accepts(event.target);
    if (collectionDrag || nativeDrag) pickingTray.drag(true, trayTarget);
    if (name === 'drop') endSearchDrag();
    if (trayTarget) {
      event.stopImmediatePropagation();
      event.preventDefault();
      window.dispatchEvent(new Event('jc-search-clear-import'));
      const active = nativeDrag && dragSource(nativeDrag);
      dt.dropEffect = active || collectionDrag ? 'copy' : 'none';
      if (name === 'drop') {
        setCollectionDropRow(null);
        const items = active ? [pickableAsset(active.id)] : collectionDrag?.references.map(pickableAsset);
        if (items?.length && items.every(Boolean)) updateSelectionStash(items, 'add');
        else showToast('请拖入当前图库中可用的素材。');
      }
      return;
    }
    else searchShell.classList.add('search-receptive');
    const target = event.target;
    if (!(searchShell.contains(target) || imageOptions.contains(target)) || target.closest?.('#search-options')) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    window.dispatchEvent(new Event('jc-search-clear-import'));
    dt.dropEffect = 'copy';
    if (name !== 'drop') { searchShell.classList.add('search-drop'); return; }
    const active = nativeDrag && dragSource(nativeDrag);
    if (nativeDrag && !active) return;
    const refs = collectionDrag?.references.map(id => assetById.get(id)).filter(Boolean);
    const source = active || refs?.[0];
    (collectionDrag || nativeDrag)?.phase?.('search');
    beginVisualDrop([...dt.files], source, { x:event.clientX, y:event.clientY }, refs);
  },true);
}
searchShell.addEventListener('dragleave',e=>{ if (!searchShell.contains(e.relatedTarget)) searchShell.classList.remove('search-drop'); });
window.addEventListener('dragleave', e => { if (!e.relatedTarget && !document.elementFromPoint(e.clientX,e.clientY)) endSearchDrag(); });
window.addEventListener('dragend',endSearchDrag);
window.addEventListener('blur',endSearchDrag);
searchInput.placeholder='搜索素材，或拖入图片找相似';
const quickBar=node('div','viewer-direct');
for(const [title,icon,action] of [
  ['找相似','search',a=>beginVisualDrop([],a)],
  ['选片','multiselect',a=>openStudio([a])],
  ['编辑','edit',a=>byId(a.kind==='video'?'viewer-video-trim':'viewer-image-tools').click()],
  ['导出','export',()=>byId('viewer-export').click()]
]){
  const b = makeIconAction(title, icon);
  b.onclick=()=>{const a=assetById.get(viewer?.assetId);if(a)action(a);};
  quickBar.append(b);
}
byId('a2-viewer-name').parentElement.after(quickBar);
function pickableAsset(id) {
  const asset = assetById.get(id);
  return browseCatalog && asset && !asset.trashed && !asset.importing && !trashWrites.has(id) ? asset : null;
}
function resolvePick(id) {
  const shot = pickSheet.parseFrame(id);
  if (!shot) return pickableAsset(id);
  const a = pickableAsset(shot.id);
  return a?.kind === 'video' && assetContentRevision(a) === shot.revision ? a : null;
}
function presentReadOnly(items) {
  viewer?.player?.pause();
  window.presentSelection({
    items, button:makeIconAction,
    source:a => directlyPreviewableVideo.has(a.extension) && assetURL('video',a,{playback:true}),
    still:({asset:a,frame},signal) => {
      if (frame) return studioImage(a,frame.seconds,signal);
      const sources = [
        isProjectImage(a) && a.available && assetURL('board-image',a),
        a.thumbnailAvailable && assetURL('thumbnail',a)
      ].filter(Boolean);
      if (!sources.length) return null;
      return new Promise(resolve => {
        const image = new Image();
        const cancel = () => { image.removeAttribute('src'); resolve(null); };
        const done = result => { signal.removeEventListener('abort',cancel); resolve(result); };
        signal.addEventListener('abort',cancel,{once:true});
        loadImageSources(image,sources,{loaded:done,failed:() => done(null),decoded:true});
      });
    }
  });
}
function openPickSheet(ids) {
  viewer?.player?.pause();
  pickSheet.open({
    ids, lookup:pickableAsset, revision:assetContentRevision, load:studioImage, button:makeIconAction,
    replaceFrame(index, from, to) {
      const order = [...selectionStash];
      if (order[index] !== from || order.includes(to)) return false;
      order[index] = to;
      return updateSelectionStash([], 'replaceFrame', order);
    },
    source:a => assetURL('video', a, { playback:true }), save:payload => bridge.exportBoard(payload)
  });
}
const pickingTray = window.createJianCangPickingTray({
  browser, gallery, glyph, button:makeIconAction, stash:selectionStash,
  lookup:resolvePick, image:isProjectImage, current:() => viewer?.assetId,
  openSheet:openPickSheet, frameImage:studioImage,
  present:ids => presentReadOnly(ids.map(id => ({asset:resolvePick(id),frame:pickSheet.parseFrame(id)}))),
  thumbnail:(img, asset) => loadThumbnail(img, asset, false, { failed:() => img.remove() }),
  preview:(img, asset, failed) => loadImageSources(img, [
    isProjectImage(asset) && asset.available && assetURL('original', asset), assetURL('thumbnail', asset)
  ], { failed }),
  selected:() => viewer ? [viewer.assetId] : [...currentSelectionIds()],
  collectionTarget:(target, asset) => {
    const dest = dragTarget(target, asset);
    setCollectionDropRow(dest?.row || null);
    return dest?.row ? dest : null;
  },
  hasCollections:() => directories.size > 0,
  destinations:ids => pickDestinations([...new Set(ids.map(id => resolvePick(id)?.id || id))]),
  collect:(dest, members) => {
    const assets = [...new Set(members.map(resolvePick))];
    if (assets.some(asset => !asset || asset.sourceLibraryId !== dest.registrationId || !writableAsset(asset))) {
      showToast('暂存选片已变化，请重新选择。');
      return;
    }
    void addAssetsToCollection(dest.registrationId, dest.item,
      assets.map(asset => asset.sourceAssetId), { fromTray:true });
  },
  update:updateSelectionStash, openStash:() => selectView('stash'),
  compare:assets => openImageComparison(assets, { fromStash:true }),
  board:assets => boards.createFromSelection(assets, pickableAsset), notify:showToast,
});
byId('a2-view').before(pickingTray.triggers[0]);
quickBar.append(pickingTray.viewerAdd, pickingTray.triggers[1]);
function refreshDirectActions(a){
  const [similar,study,edit,save]=quickBar.children;
  similar.hidden=a.kind!=='image'||a.trashed;
  study.hidden=!['image','video'].includes(a.kind)||a.trashed;
  edit.hidden=!(canEditImage(a)||canTrimVideo(a));
  save.hidden=!a.available;
}

function concludeNativeDrag(token, status) {
  if (nativeDrag?.token !== token) return;
  nativeDrag.phase?.(status);
  nativeDrag.restore(status);
  nativeDrag = null;
  if (waitingDrag) {
    // Tauri can deliver drag-unavailable just before freeing the transfer slot.
    // Let that microtask finish first. dispatch rechecks capture, source and owner.
    const next = waitingDrag;
    setTimeout(() => { if (waitingDrag === next) next.resume(); }, 0);
    return;
  }
  if (collectionDrag) return;
  endSearchDrag();
  setCollectionDropRow(null);
  if (status === 'failed') showToast('拖出副本不可用，请重试。');
  if (status === 'released') showToast('松手时拖动尚未开始，可在右键菜单先选「准备拖出副本」。');
}
bridge.onDragUnavailable?.(token => concludeNativeDrag(token, 'failed'));
bridge.onDragConcluded?.(concludeNativeDrag);
window.addEventListener('blur', clearCollectionDrag);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    waitingDrag?.cancel();
    clearCollectionDrag();
    endSearchDrag();
  }
});
for (const name of ['dragenter', 'dragover', 'drop']) {
  document.addEventListener(name, event => {
    if (!nativeDrag || waitingDrag || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const asset = dragSource(nativeDrag);
    const dest = dragTarget(event.target, asset);
    event.dataTransfer.dropEffect = dest ? 'copy' : 'none';
    if (name === 'drop') {
      setCollectionDropRow(null);
      if (dest) dropInLibrary(dest, asset, event);
    } else showDragTarget(dest);
  }, true);
}
bridge.onStateChange?.(next => {
  // A startup notification can arrive before the registered libraries have finished loading.
  if (!startupPage.hidden && (!next?.libraries?.length || (!next.library && !next.catalogs?.length))) return;
  if (crossLibraryWrite || keyboardRatingPending) deferredLibraryState = next;
  else setState(next);
});
retryStartup.addEventListener('click', () => void requestState('getState'));
requestState('getState');
