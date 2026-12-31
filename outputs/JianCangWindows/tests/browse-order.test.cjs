'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function gallery(entries) {
  const src = fs.readFileSync(path.join(__dirname, '../ui/renderer.js'), 'utf8');
  // Mirror rebuildNavigation() on catalog replacement. The renderer resolves
  // sorted IDs against this map to avoid reusing stale asset snapshots.
  const assetById = new Map();
  const browseCatalog = {
    get assets() { return entries; },
    set assets(rows) {
      entries = rows;
      assetById.clear();
      for (const row of rows) assetById.set(row.id, row);
    }
  };
  browseCatalog.assets = entries;
  const scope = { browseCatalog, assetById, libraryCopies: null, assetFilters: { kind: 'all', matches: () => true },
    assetSearch: { matcher: () => null, pdfTerms: () => null }, smart: { matcher: () => null },
    section: 'all', collectionId: null, directories: {}, insideView: () => true, visual: { matches: () => true },
    pdfTextIndex: { update() {} }, sortSelect: { value: 'name' }, recentlyViewed: new Map(), reverseSort: false,
    collator: new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }) };
  return Object.assign(scope, { query: Function('scope', 'with(scope){'+src.slice(src.indexOf('let browseOrder ='),src.indexOf('function formatBytes('))+';return browseAssets}')(scope) });
}
test('ordering reuses only immutable catalog order, respects transient filters and rank overrides', () => {
  const data = ['春季10','夏','春季2','春季2'].map((name,id) => ({ id, name, importedAt: String(id), rating: id }));
  const scope = gallery(data);
  const ids = () => scope.query().map(x => x.id);
  assert.deepEqual(ids(), [3,2,0,1]);
  scope.query().reverse();
  scope.assetSearch.matcher = () => a => a.name.startsWith('春');
  assert.deepEqual(ids(), [3,2,0]);
  scope.reverseSort = true;
  assert.deepEqual(ids(), [0,3,2]);
  scope.assetSearch.matcher = () => null;
  scope.reverseSort = false;
  scope.visual.comparison = {ranks:new Map([[0,0],[1,1],[2,2],[3,3]])};
  assert.deepEqual(ids(), [0,1,2,3]);
  scope.visual.comparison = null;
  scope.sortSelect.value = 'rating';
  assert.deepEqual(ids(), [3,2,1,0]);
  scope.browseCatalog.assets = [{...data[0],rating:5},...data.slice(1)];
  assert.deepEqual(ids(), [0,3,2,1]);
  scope.section = scope.sortSelect.value = 'recent';
  scope.recentlyViewed = new Map([[1,5],[2,10],[3,1],[0,2]]);
  assert.deepEqual(ids(), [2,1,0,3]);
  scope.recentlyViewed.set(0,99);
  assert.deepEqual(ids(), [0,2,1,3]);
  assert.deepEqual(data.map(x => x.id),[0,1,2,3]);
});

test('metadata edits retain sorted order but ranked views use only current catalog rows', () => {
  const rows = ['c', 'b', 'a'].map((name, id) => ({ id, name }));
  const scope = gallery(rows);
  assert.deepEqual(scope.query().map(row => row.id), [2, 1, 0]);
  const edited = { ...rows[1], notes: 'updated' };
  scope.browseCatalog.assets = [rows[0], edited, rows[2]];
  assert.equal(scope.query()[1], edited);
  scope.visual.comparison = { ranks: new Map([[1,0],[9,1],[2,2]]) };
  assert.deepEqual(scope.query(), [edited, rows[2]]);
  scope.browseCatalog.assets = [rows[0], rows[2]];
  assert.deepEqual(scope.query(), [rows[2]]);
  assert.deepEqual(scope.query({ withoutSearch:true }), [rows[2], rows[0]]);
});

test('metadata-only refresh uses one dirty search row without rebuilding media or navigation',()=>{
  const src=fs.readFileSync(path.join(__dirname,'../ui/renderer.js'),'utf8');
  const delta=Function(src.slice(src.indexOf('function metadataDelta('),src.indexOf('function updateProjectedAssets('))+';return metadataDelta')();
  const old=Array.from({length:20},(_,id)=>({id,tags:[],collectionIds:['a'],name:String(id)}));
  const next=old.slice();
  next[8]={...old[8],note:'new',favorite:true};
  assert.deepEqual(delta(old,next),{changed:[8],favorite:1,untagged:0,tags:false});
  next[9]={...old[9],tags:['tag']};
  assert.equal(delta(old,next).untagged,-1);
  for(const edit of [{trashed:true},{collectionIds:[]},{mediaRevision:'changed'},{id:'moved'}]){
    next[9]={...old[9],...edit};
    assert.equal(delta(old,next),null);
  }
});

test('one-library and merged catalog edits resolve the same local ID in the correct library only',()=>{
  const src=fs.readFileSync(path.join(__dirname,'../ui/renderer.js'),'utf8');
  const block=(a,b)=>src.slice(src.indexOf('function '+a+'('),src.indexOf('function '+b+'('));
  const code=block('catalogKey','boardAsset')+block('buildBrowseCatalog','assetURL')+block('projectMetadataEdit','setState');
  const win={JianCangLibraryCopies:require('../ui/library-copies.js')};
  Function('window',fs.readFileSync(path.join(__dirname,'../ui/catalog-edit-preview.js'),'utf8'))(win);
  for(const ids of [['two'], ['one','two']]){
    const catalogs=ids.map(id=>({libraryId:id,revision:1,library:{libraryId:id,kind:'local',
      assets:['a','b'].map(id=>({id,tags:[],favorite:false,collectionIds:[]})),collections:[]}}));
    const snapshot={libraries:ids.map(id=>({id,kind:'local',libraryId:id})),catalogs};
    const scope={catalogEntries:()=>catalogs,catalogProjection:new Map(),catalogEdits:win.createJianCangCatalogEdits(()=>{}),
      libraryCopies:null,archivePlan:undefined,state:snapshot,window:win,
      scopeId:null,browseCatalog:null,assetById:new Map(),totals:new Map([['favorites',0],['untagged',ids.length*2]]),
      trashWrites:new Map(),assetFilters:{updateAssets(){}},assetSearch:{setAssets(){}},navigationShapeKey:null};
    const api=Function('scope','with(scope){'+code+';return {projectMetadataEdit,updateProjectedAssets,buildBrowseCatalog}}')(scope);
    const before=scope.browseCatalog=api.buildBrowseCatalog(catalogs);
    scope.navigationShapeKey=JSON.stringify([ids,before.collections]);
    for (const row of before.assets)scope.assetById.set(row.id,row);
    for(const favorite of [true,false]){
      const write=scope.catalogEdits.prepare('two',{action:'edit',ids:['b'],favorite},snapshot);
      const patch=api.projectMetadataEdit('two',write.ids);
      assert.deepEqual(patch.ordinals,[before.assets.length-1]);
      api.updateProjectedAssets(patch.catalog,ids,true,false,patch.ordinals);
      assert.equal(scope.assetById.get('two:b').favorite,favorite);
      assert.equal(scope.totals.get('favorites'),+favorite);
      assert(!before.assets.some(r=>r.favorite));
      assert(!scope.assetById.get('one:b')?.favorite);
    }
    scope.assetById.clear();
    const write=scope.catalogEdits.prepare('two',{action:'edit',ids:['b'],rating:3},snapshot);
    assert.equal(api.projectMetadataEdit('two',write.ids),null);
  }
});
