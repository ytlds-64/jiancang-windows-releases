'use strict';

// Commands are resolved against the current selection twice. A library change
// while a menu is open must not retarget the user's action to different files.
function selectionCommands(assets) {
  const [first] = assets;
  if (!first || assets.some(a => a.trashed || a.importing)) return [];
  const one = assets.length === 1;
  const allPicked = assets.every(a => selectionStash.has(a.id));
  const commands = [];
  const add = (action,label,icon,run) => commands.push({action,label,icon,run});
  if (one && first.kind === 'image' && first.available) {
    add('find-similar','查找相似图片','search',()=>beginVisualDrop([],first));
  }
  if (canCompareImages(assets)) add('compare','对照','compare',()=>openImageComparison(assets));
  if (one && first.kind === 'video' && canTrimVideo(first)) {
    add('video-trim','裁剪视频…','trim',()=>openVideoTrim(first));
  }
  if (!one && assets.every(a => (isProjectImage(a) || a.kind === 'video') && (a.available || a.thumbnailAvailable))) {
    add('present','按选择顺序演示','slidePlay',()=>presentReadOnly(assets.map(asset=>({asset}))));
  }
  if (pickableAsset(first.id) && assets.every(a => pickableAsset(a.id))) {
    add(allPicked?'stash-remove':'stash-add',allPicked?'移出暂存选片':'加入暂存选片','tray',
      ()=>updateSelectionStash(assets,allPicked?'remove':'add'));
  }
  if (one && isProjectImage(first) && (first.available || first.thumbnailAvailable)) {
    add('copy-primary','复制主色 HEX','palette',async()=>{
      const record=visual.record(first);
      const colors=record?.palette?.length ? record.palette : record?.primaryColor ? [record.primaryColor] : await cachedPalette(first);
      if (assetById.get(first.id)!==first) return;
      const color=colors.find(c=>/^#[0-9a-f]{6}$/i.test(c))?.toUpperCase();
      if (!color) return showToast('暂时没有可复制的主色。');
      const result=await bridge.copyVisualColor(color);
      showToast(result?.ok?'已复制 '+color:'无法复制主色。');
    });
  }
  if (selectedLocalAssets(assets).length && localCollections(first.sourceLibraryId).length) {
    add('add-collections-local','加入集合…','folder',async()=>{
      const targets=one ? await stackEditTargets(first,'集合') : assets;
      if (!targets.length) return;
      const shared=first.collectionIds.filter(id=>targets.every(a=>a.collectionIds.includes(id)));
      organizer.addToCollections({...first,collectionIds:shared},localCollections(first.sourceLibraryId),targets);
    });
  }
  if (!one) add('export','导出原件…','export',exportSelectedAssets);
  return commands;
}

function commandTargets() {
  if (viewer) return [currentViewerAsset()].filter(Boolean);
  return batchMode ? selectedBatchAssets() : [assetById.get(selectedId)].filter(Boolean);
}

async function runSelectionCommand(id, snapshot) {
  const assets=commandTargets();
  if (assets.length!==snapshot.length || assets.some((a,i)=>a.id!==snapshot[i].id) || batchWorking) return;
  const command=selectionCommands(assets).find(c=>c.action===id);
  if (!command) return;
  try { await command.run(); }
  catch { showToast('素材状态已更新，请重新选择后再试。'); }
}

async function openSelectionCommands() {
  if (batchWorking || viewer?.closing) return;
  const assets=commandTargets();
  if (!assets.length) return showToast('请先选择素材。');
  const commands=selectionCommands(assets);
  if (!commands.length) return showToast('当前选择暂无快捷操作。');
  const anchor=viewer ? viewerToolbar : browser.querySelector('.gallery-toolbar');
  const bounds=anchor.getBoundingClientRect();
  const action=await window.jiancangAssetContextMenu.showMenu(commands,
    {x:Math.max(bounds.left+8,bounds.right-260),y:bounds.bottom+3},'快捷操作',
    {heading:assets.length===1 ? assets[0].name : '已选 '+counts.format(assets.length)+' 项'});
  if (action) await runSelectionCommand(action,assets);
}
