'use strict';

(() => {
  const key = name => name.normalize('NFKC').trim().toLowerCase();
  const groups = new Map();
  const loading = new Set();
  const recent = new Map();
  function store(id, memory) {
    if (!memory || memory.ok === false) throw new Error(memory?.message || '无法读取标签记忆。');
    const terms = new Map();
    for (const { from,to } of memory.resolved) {
      const name = key(to);
      if (!terms.has(name)) terms.set(name, new Set([to]));
      terms.get(name).add(from);
    }
    const index = new Map();
    for (const set of terms.values()) {
      const text = [...set].join('\0');
      for (const tag of set) index.set(key(tag), text);
    }
    groups.set(id,index);
    recent.set(id,Date.now());
    return memory;
  }
  async function read(id, action) {
    return store(id,await window.jiancang.tagMemory(id,action));
  }
  async function load(libraries) {
    if (!window.jiancang?.tagMemory || !Array.isArray(libraries)) return;
    for (const entry of libraries) {
      const { id } = entry;
      if (!id || entry.kind === 'eagle' || loading.has(id) || Date.now()-(recent.get(id)||0)<30000) continue;
      loading.add(id);
      try { await read(id); } catch { groups.delete(id); }
      finally { loading.delete(id); }
    }
  }
  function searchText(asset,id = asset.sourceLibraryId ?? asset.registrationId) {
    const words = groups.get(id);
    if (!words?.size || !asset.tags?.length) return '';
    return asset.tags.map(name => words.get(key(name))).filter(Boolean).join('\0');
  }
  function suggestions(source, memory) {
    if (!memory) return source;
    const exclusions = new Set(memory.excludedPairs.map(e=>JSON.stringify([key(e.left),key(e.right)].sort())));
    const aliases = new Map(memory.resolved.map(e=>[key(e.from),key(e.to)]));
    return source.filter(group=>!group.tags.some((tag,i)=>group.tags.slice(i+1).some(other=>
      exclusions.has(JSON.stringify([key(tag),key(other)].sort()))))).map(group=>{
      const terms = group.tags.map(key);
      const selected = terms.map(t=>terms.indexOf(aliases.get(t))).find(i=>i>=0);
      return selected == null ? group : {...group,target:group.tags[selected],source:'memory'};
    });
  }

  function manage({entry,element,button,dialogHeader,refresh}) {
    const dialog = element('dialog','tag-cleanup tag-memory');
    function finish() {
      if (busy || !dialog.open) return;
      dialog.close();
      dialog.remove();
      refresh();
    }
    const {header,close} = dialogHeader(dialog,'tag-memory-heading','标签记忆与导入规则',finish);
    const status = element('p','tag-cleanup-status');
    const body = element('div','tag-cleanup-list');
    const done = button('完成','primary-button',finish);
    const footer = element('footer','tag-cleanup-footer');
    footer.append(status,done);
    const intro = element('div','tag-cleanup-intro',entry.name+' · 别名用于搜索和整理。同步库的别名与例外会跨设备共享，导入规则只在本机生效。');
    dialog.append(header,intro,body,footer);
    let busy = false, memory;
    async function save(action) {
      if (busy) return;
      busy = close.disabled = done.disabled = body.inert = true;
      try {
        memory = await read(entry.id,action);
        render();
        status.textContent = memory.warning || (action ? '已保存' : '');
      } catch (error) { status.textContent = error.message; }
      finally { busy = close.disabled = done.disabled = body.inert = false; }
    }
    function row(...nodes) {
      const field = element('div','tag-memory-row');
      field.append(...nodes);
      body.append(field);
    }
    function input(placeholder) {
      const node = element('input');
      node.placeholder = placeholder;
      node.setAttribute('aria-label',placeholder);
      node.maxLength = 128;
      return node;
    }
    function render() {
      body.replaceChildren();
      const aliases = memory.aliases;
      const change = patch => save({type:'change',...patch});
      const prefs = patch => save({type:'preferences',routes:memory.routes,normalize:memory.normalize,...patch});
      body.append(element('h3','','别名 · '+aliases.length));
      const from = input('原标签，如白裙子'),to = input('保留词，如白裙');
      row(from,to,button('添加别名','outline-button',()=>change({aliases:[{from:from.value,to:to.value}]})));
      for (const alias of aliases) {
        row(element('span','',alias.from+' → '+alias.to),button('移除','outline-button',()=>change({aliases:[{from:alias.from,to:''}]})));
      }
      body.append(element('h3','','不再合并 · '+memory.excludedPairs.length));
      const left = input('第一个标签'),right = input('第二个标签');
      row(left,right,button('添加例外','outline-button',()=>change({excludedPairs:[{left:left.value,right:right.value,ignored:true}]})));
      for (const pair of memory.excludedPairs) {
        row(element('span','',pair.left+'、'+pair.right),button('恢复建议','outline-button',()=>change({excludedPairs:[{...pair,ignored:false}]})));
      }
      body.append(element('h3','','新素材导入'));
      const checkbox = element('input');
      checkbox.type='checkbox';
      checkbox.checked=memory.normalize;
      checkbox.onchange=()=>void prefs({normalize:checkbox.checked});
      const toggle = element('label');
      toggle.append(checkbox,' 按别名自动统一导入的标签');
      body.append(toggle,element('p','','未指定集合时，按顺序使用首条命中的归档规则。不会移动已有素材。'));
      const fields = {name:'名称包含',tag:'含标签',host:'来源域名',format:'文件格式'};
      const field = element('select'), value = input('关键词'), collection = element('select');
      field.setAttribute('aria-label','条件');
      collection.setAttribute('aria-label','目标集合');
      for (const key of Object.keys(fields)) field.add(new Option(fields[key],key));
      for (const c of memory.collections) collection.add(new Option(c.name,c.id));
      const create = button('添加规则','outline-button',()=>prefs({routes:[...memory.routes,{field:field.value,value:value.value,collectionId:collection.value}]}));
      create.disabled=!collection.options.length;
      if (create.disabled) collection.add(new Option('请先建立集合',''));
      row(field,value,collection,create);
      memory.routes.forEach((route,i)=>{
        const target = memory.collections.find(c=>c.id===route.collectionId);
        row(element('span','',fields[route.field]+' '+route.value+' → '+(target?.name||'集合已失效')),
          button('移除','outline-button',()=>prefs({routes:memory.routes.filter((_,n)=>n!==i)})));
      });
    }
    dialog.onkeydown = event=>event.stopPropagation();
    dialog.oncancel = event=>{event.preventDefault();finish();};
    document.body.append(dialog);
    dialog.showModal();
    void save();
  }
  window.tagMemory={load,searchText,suggestions,manage,read};
})();
