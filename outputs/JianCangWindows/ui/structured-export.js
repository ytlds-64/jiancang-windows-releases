'use strict';

(() => {
  const counts = new Intl.NumberFormat('zh-CN');

  // Keep a resumed checkpoint bound to its original job. The native layer
  // compares the full directory fingerprint before opening any output files.
  function validateRecovery(id, pending) {
    if (!id || id !== pending?.id || !Array.isArray(pending.refs) || !pending.refs.length)
      throw Error('交付记录已变化，请重新打开后台任务。');
    const target = pending.target;
    if (target != null && (typeof target.leaf !== 'string' || !target.leaf.startsWith('见藏导出') ||
        /[\\/:\x00-\x1f\x7f]/.test(target.leaf) || !/^[a-f0-9]{64}$/i.test(target.digest)))
      throw Error('原交付位置记录异常，已停止恢复。请先核对原目录，避免重复导出。');
  }

  function recoveryAdvice(failed) {
    let changed = 0, space = 0;
    for (const file of failed) {
      if (file.message?.includes('变化，未覆盖')) changed++;
      if (file.message?.includes('目标空间不足')) space++;
    }
    return [
      changed && counts.format(changed) + ' 份文件有变更，已跳过。请先备份并核对两版，确认原件和交付文件后再继续。',
      space && '目标空间不足，请先释放空间，再从后台任务继续。',
    ].filter(Boolean).join('');
  }

  if (typeof window === 'undefined') {
    if (typeof module !== 'undefined') module.exports = { validateRecovery, recoveryAdvice };
    return;
  }

  function element(tag, className, label) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  }

  function button(label, className, action) {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function layoutChoice(value, title, detail, onChange) {
    const label = element('label', 'structured-export-choice');
    const input = element('input');
    input.type = 'radio';
    input.name = 'structured-export-layout';
    input.value = value;
    input.checked = value === 'flat';
    input.addEventListener('change', onChange);
    const description = element('div');
    description.append(element('strong', '', title), element('span', '', detail));
    label.append(input, description);
    return { label, input };
  }

  window.createJianCangExportPresets = ({ scope, title, readSettings, applySettings, normalizeSettings, shortcuts = [] }) => {
    const storageKey = `jiancang-export-presets-v1:${scope}`;
    const maxPresets = 64;
    let presets = [];
    let blocked = false;

    const panel = element('fieldset', 'export-presets');
    const select = element('select');
    select.setAttribute('aria-label', title);
    const saveAs = button('保存为预设', 'outline-button', () => {
      editor.hidden = false;
      name.value = '';
      showMessage();
      name.focus();
    });
    const update = button('更新预设', 'outline-button', () => {
      const settings = normalizeSettings(readSettings());
      if (!settings || !select.value) return;
      persist(presets.map(item => item.name === select.value ? { ...item, settings } : item), select.value, '已更新预设。');
    });
    const remove = button('删除预设', 'outline-button', () => {
      if (!select.value) return;
      persist(presets.filter(item => item.name !== select.value), '', '已删除预设。');
      select.focus();
    });
    const row = element('div', 'export-presets-row');
    row.append(select, saveAs, update, remove);

    const editor = element('div', 'export-presets-row');
    const name = element('input');
    name.type = 'text';
    name.maxLength = 64;
    name.placeholder = '输入预设名称';
    name.setAttribute('aria-label', '预设名称');
    const save = button('保存', 'outline-button', savePreset);
    const cancel = button('取消', 'outline-button', () => {
      editor.hidden = true;
      showMessage();
      saveAs.focus();
    });
    editor.append(name, save, cancel);
    editor.hidden = true;
    const message = element('p', 'structured-export-secondary');
    message.setAttribute('role', 'status');
    panel.append(element('legend', '', title), row, editor, message);

    function showMessage(text = '') {
      message.textContent = text;
      message.hidden = !text;
    }

    function renderSelection(selected = '') {
      select.replaceChildren(new Option(presets.length || shortcuts.length ? '选择预设' : '暂无预设', ''),
        ...shortcuts.map(item => new Option(item.title, '')),
        ...presets.map(item => new Option(item.name, item.name)));
      select.value = selected;
      setDisabled(blocked);
    }

    function setDisabled(disabled) {
      blocked = disabled;
      panel.disabled = disabled;
      const current = normalizeSettings(readSettings());
      update.hidden = remove.hidden = !select.value;
      update.disabled = save.disabled = saveAs.disabled = !current;
    }

    function persist(next, selected, text) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)); }
      catch { showMessage('无法保存预设，请检查应用数据目录。'); return false; }
      presets = next;
      renderSelection(selected);
      showMessage(text);
      return true;
    }

    function savePreset() {
      if (blocked) return;
      const settings = normalizeSettings(readSettings());
      const label = name.value.trim().normalize();
      if (!settings) { showMessage('请先填写有效的导出设置。'); return; }
      if (!label || label.length > 64) { showMessage('请输入 1 到 64 个字符的预设名称。'); name.focus(); return; }
      if (presets.some(item => item.name.toLowerCase() === label.toLowerCase())) {
        showMessage('已有同名预设。可以选择该预设后点击更新。');
        name.focus();
        return;
      }
      if (presets.length >= maxPresets) { showMessage('最多保存 64 个预设，请先删除一个。'); return; }
      if (persist([...presets, { name: label, settings }], label, '已保存预设。')) {
        editor.hidden = true;
        select.focus();
      }
    }

    select.addEventListener('change', () => {
      const shortcut = shortcuts[select.selectedIndex - 1];
      const selected = presets.find(item => item.name === select.value);
      if (shortcut) shortcut.apply();
      editor.hidden = true;
      showMessage();
      if (selected) applySettings(selected.settings);
      setDisabled(blocked);
    });
    name.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      savePreset();
    });

    return {
      panel,
      setDisabled,
      reset() {
        presets = [];
        try {
          const stored = JSON.parse(localStorage.getItem(storageKey));
          if (Array.isArray(stored)) {
            for (const item of stored.slice(0, maxPresets)) {
              const label = typeof item?.name === 'string' ? item.name.trim().normalize() : '';
              const settings = normalizeSettings(item?.settings);
              if (label && label.length <= 64 && settings &&
                !presets.some(preset => preset.name.toLowerCase() === label.toLowerCase())) {
                presets.push({ name: label, settings });
              }
            }
          }
        } catch { /* Use an empty list when no profile settings can be read. */ }
        editor.hidden = true;
        showMessage();
        renderSelection();
      },
    };
  };

  window.createJianCangStructuredExport = ({ bridge, notify = () => {} }) => {
    let references = [];
    let destination = null;
    let plan = null;
    let busy = false;
    let choosing = false;
    let rechecking = false;
    let previewGeneration = 0;
    let result = null;
    let previousDirectory = '';
    let resumeID, pausing=false, bound=false;
    function reviewSummary() {
      const review = window.jianCangArtworkReview;
      if (!review?.tracked || !review?.finals) return { pending:0, finals:[] };
      const assets = references.map(ref => ({sourceLibraryId:ref.registrationId, sourceAssetId:ref.id, ref}));
      const tracked = review.tracked(assets);
      const finals = review.finals(tracked);
      return { pending:tracked.length-finals.length, finals:finals.map(row=>row.ref) };
    }

    const dialog = element('dialog', 'local-intake-dialog structured-export-dialog');
    dialog.id = 'structured-export-dialog';
    dialog.setAttribute('aria-labelledby', 'structured-export-title');
    const title = element('h2', '', '结构化导出');
    title.id = 'structured-export-title';
    const header = element('div', 'dialog-head');
    const close = button('×', 'icon-button', () => dialog.close());
    close.setAttribute('aria-label', '关闭导出');
    header.append(title, close);

    const body = element('div', 'structured-export-body');
    const setup = element('div', 'structured-export-setup');
    const layout = element('fieldset', 'structured-export-layout');
    layout.append(element('legend', '', '保存方式'));
    const flat = layoutChoice('flat', '平铺', '把所选原件保存到同一个文件夹。', () => void refreshPlan());
    const collections = layoutChoice('collections', '保留集合层级', '按素材库和子集合保存。素材属于多个集合时，放入其中层级最深的一个。', () => void refreshPlan());
    layout.append(flat.label, collections.label);

    const extras = element('label', 'structured-export-choice structured-export-extras');
    const includeMetadata = element('input');
    includeMetadata.type = 'checkbox';
    includeMetadata.id = 'structured-export-metadata';
    includeMetadata.addEventListener('change', () => void refreshPlan());
    const metadataText = element('div');
    const metadataDescription = element('span');
    metadataText.append(element('strong', '', '附带素材清单 CSV'),
      metadataDescription);
    extras.append(includeMetadata, metadataText);
    const presets = window.createJianCangExportPresets({
      scope: 'originals',
      title: '原件导出预设',
      readSettings: settings,
      applySettings({ layout, includeMetadata: metadata }) {
        (layout === 'collections' ? collections : flat).input.checked = true;
        includeMetadata.checked = metadata;
        void refreshPlan();
      },
      normalizeSettings(value) {
        if (['flat', 'collections'].includes(value?.layout) && typeof value.includeMetadata === 'boolean') {
          return { layout: value.layout, includeMetadata: value.includeMetadata };
        }
      },
    });

    const output = element('section', 'structured-export-output');
    const destinationHeading = element('h3', '', '导出位置');
    const destinationPath = element('div', 'structured-export-path');
    destinationPath.id = 'structured-export-path';
    const choose = button('选择文件夹…', 'outline-button', () => void pickDirectory());
    choose.id = 'structured-export-choose';
    output.append(destinationHeading, element('div', 'structured-export-path-row'));
    output.lastElementChild.append(destinationPath, choose);
    const outputHint=element('p','structured-export-secondary');
    output.append(outputHint);

    const retryContext = element('p', 'structured-export-secondary structured-export-retry-context');
    const totals = element('p', 'structured-export-totals');
    totals.setAttribute('role', 'status');
    const recheck = button('重新核对原件', 'outline-button', () => void refreshPlan(true));
    recheck.id = 'structured-export-recheck';
    const summary = element('div', 'structured-export-summary');
    const onlyApproved=button('仅导出已确认终稿','outline-button',()=>{
      const { finals } = reviewSummary();
      if (!finals.length || busy || choosing || resumeID) return;
      references=finals;
      void refreshPlan();
    });
    onlyApproved.hidden=true;
    summary.append(totals, onlyApproved, recheck);
    const examples = element('ul', 'structured-export-examples');
    examples.setAttribute('aria-label', '预计文件名');
    const notice = element('p', 'local-intake-error structured-export-notice');
    notice.setAttribute('role', 'alert');
    const progress = element('div', 'structured-export-progress');
    const progressText = element('p');
    progressText.setAttribute('role', 'status');
    const progressBar = element('progress');
    progressBar.setAttribute('aria-label', '原件导出进度');
    progress.append(progressText, progressBar);

    const complete = element('section', 'structured-export-result');
    complete.id = 'structured-export-result';
    complete.setAttribute('aria-label', '导出结果');
    setup.append(retryContext, presets.panel, layout, extras, output, summary, examples);
    body.append(setup, progress, complete, notice);
    const footer = element('footer', 'structured-export-footer');
    const dismiss = button('取消', 'outline-button', () => dialog.close());
    const retry = button('重试未导出项', 'primary-button', retryFailures);
    retry.id = 'structured-export-retry';
    const start = button('导出原件', 'primary-button', () => void exportSelection());
    start.id = 'structured-export-start';
    const pause = button('暂停', 'outline-button', async () => {
      if (!busy || pausing) return;
      pausing=true;
      renderControls();
      try {
        const answer=await bridge.pauseExport();
        if(!answer?.ok)throw Error(answer?.message || '暂停失败');
      } catch(error){ pausing=false;showError(error.message); renderControls(); }
    });
    const queue = button('加入队列','outline-button',async()=>{
      if (busy || choosing || !plan || resumeID) return;
      choosing=true;
      renderControls();
      try {
        const answer = await bridge.enqueueExport(references,settings());
        if(!answer?.id)throw Error(answer?.message || '无法暂存导出');
        dialog.close();
        notify('已加入后台任务，选定保存位置后可继续导出。');
      } catch(error){showError(error.message);}
      finally { choosing=false;renderControls(); }
    });
    queue.id='delivery-enqueue';pause.id='delivery-pause';
    footer.append(dismiss, queue, pause, retry, start);
    dialog.append(header, body, footer);
    document.body.append(dialog);
    dialog.addEventListener('cancel', event => { if (busy || choosing) event.preventDefault(); });

    function settings() { return { layout: collections.input.checked ? 'collections' : 'flat', includeMetadata: includeMetadata.checked }; }

    function showError(value = '') {
      notice.textContent = value;
      notice.hidden = !value;
    }

    function renderControls() {
      flat.input.disabled = collections.input.disabled = includeMetadata.disabled = bound || busy || rechecking || !!result;
      outputHint.textContent=bound ? "请重新选择原保存位置。核验版本及文件内容后，只补写缺件，不覆盖改动。" : "会在所选位置新建「见藏导出」文件夹。同名文件夹会自动编号。";
      presets.setDisabled(bound || busy || choosing || rechecking || !!result);
      choose.disabled = busy || choosing || !!result;
      close.disabled = dismiss.disabled = busy || choosing;
      start.hidden = !!result;
      start.disabled = busy || choosing || rechecking || !destination || !plan?.available || plan.insufficient;
      queue.hidden = !bridge.enqueueExport || !!result || !!resumeID || busy;
      queue.disabled = !plan || choosing || rechecking;
      pause.hidden = !busy || !bridge.pauseExport;
      pause.disabled = pausing;
      pause.textContent = pausing ? '当前文件完成后暂停' : '暂停';
      retry.textContent=result?.paused?'继续剩余项':'重试未导出项';
      retry.hidden = !result?.resume && !result?.failedReferences?.length;
      retry.disabled = busy;
      recheck.hidden = !rechecking && plan?.unavailable === 0;
      recheck.disabled = rechecking || busy || choosing;
      start.textContent = bound ? '核验并继续' : includeMetadata.checked ? '导出原件和清单' : '导出原件';
      dismiss.textContent = result ? '完成' : '取消';
      destinationPath.textContent = destination?.path || '请选择写入位置';
      destinationPath.title = destination?.path || '';
      setup.hidden = !!result;
      complete.hidden = !result;
      progress.hidden = !busy;
    }

    async function refreshPlan(checkAgain = false) {
      if (busy || result || rechecking) return;
      const generation = ++previewGeneration;
      rechecking = checkAgain;
      plan = null;
      onlyApproved.hidden=true;
      examples.replaceChildren();
      totals.textContent = `已选 ${counts.format(references.length)} 份素材，正在核对。`;
      showError();
      renderControls();
      try {
        const info = await bridge.planStructuredExport(references, {...settings(),resume:resumeID,destinationToken:destination?.token}, checkAgain);
        if (generation !== previewGeneration || !dialog.open) return;
        if (!info || info.ok === false || !Number.isFinite(info.available)) {
          throw new Error(info?.message || '无法读取导出计划。');
        }
        plan = info;
        const parts = [`${counts.format(info.available)} 份可导出`];
        if(info.requiredBytes)parts.push('约 '+counts.format(Math.ceil(info.requiredBytes/1048576))+' MB');
        if (Number.isFinite(info.availableBytes)) {
          parts.push('剩余 '+counts.format(Math.floor(info.availableBytes/1048576))+' MB');
          info.insufficient = !bound && info.requiredBytes > info.availableBytes;
          if (info.insufficient) showError('空间不足，请重新选择导出位置。');
        }
        const review=reviewSummary();
        if(review.pending>0)parts.push(review.pending+' 份尚未确认为终稿');
        onlyApproved.hidden=!!resumeID || !review.pending || !review.finals.length;
        if (info.unavailable) parts.push(`${counts.format(info.unavailable)} 份原件暂不可用`);
        if (info.folderCount > 1) parts.push(`${counts.format(info.folderCount)} 个目录`);
        if (info.renamed) parts.push(info.renamed + ' 份同名文件自动编号');
        totals.textContent = parts.join(' · ');
        examples.append(...(info.filenames || []).map(filename => {
          const li = element('li', '', filename);
          li.title = filename;
          return li;
        }));
      } catch (error) {
        if (generation !== previewGeneration || !dialog.open) return;
        totals.textContent = '';
        showError(error.message || '无法读取导出计划。');
      } finally {
        if (generation === previewGeneration) {
          rechecking = false;
          renderControls();
          if (checkAgain && dialog.open && !choosing && !dialog.contains(document.activeElement)) {
            [start, recheck, choose].find(control => !control.disabled && !control.hidden)?.focus();
          }
        }
      }
    }

    async function pickDirectory() {
      if (busy || choosing || result) return;
      choosing = true;
      renderControls();
      try {
        const choice = await bridge.chooseStructuredExportDestination();
        if (choice?.cancelled) return;
        if (!choice?.path || !choice?.token) throw new Error(choice?.message || '未能选中导出位置。');
        destination = choice;
        await refreshPlan();
      } catch (error) { showError(error.message || '未能选中导出位置。'); }
      finally { choosing = false; renderControls(); }
    }

    function showResult(value) {
      result = value;
      resumeID = value.resume;
      bound = !!resumeID;
      const failed = Array.isArray(value.failed) ? value.failed : [];
      const rows = [element('h3', '', `已导出 ${counts.format(value.written || 0)} 份原件` )];
      if (value.reused) rows.push(element('p','structured-export-secondary','其中 '+value.reused+' 份已通过 SHA-256 核验，无需重复复制。'));
      if (!value.resume && value.written) rows.push(element('p','structured-export-secondary','最近 10 批的版本及校验值可在后台任务查看。'));
      if(value.resume)rows.push(element('p','structured-export-secondary',
        (value.paused?'已暂停。':'')+'进度已保存在后台任务。继续时重新核验已完成项，不重复写入。'));
      if (value.directory) rows.push(element('p', 'structured-export-result-path', value.directory));
      if (previousDirectory) rows.push(element('p', 'structured-export-secondary', `上次导出位置 ${previousDirectory}`));
      if (value.manifest) rows.push(element('p', 'structured-export-secondary', `已写入 ${value.manifest}`));
      if (value.manifestError) rows.push(element('p', 'local-intake-error', `素材清单未写入。${value.manifestError}`));
      if (failed.length) {
        const advice = recoveryAdvice(failed);
        if (advice) rows.push(element('p', 'local-intake-error', advice));
        const details = element('details', 'structured-export-failures');
        details.open = true;
        details.append(element('summary', '', `${counts.format(failed.length)} 份素材未导出`));
        const list = element('ul');
        for (const file of failed.slice(0, 80)) {
          const row = element('li');
          row.append(element('strong', '', file.name), element('span', '', file.message));
          list.append(row);
        }
        if (failed.length > 80) list.append(element('li', '', `另外 ${counts.format(failed.length - 80)} 份未显示。`));
        details.append(list);
        rows.push(details);
      }
      complete.replaceChildren(...rows);
    }

    function retryFailures() {
      if (retry.disabled || !result?.resume && !result?.failedReferences?.length) return;
      if (!bound) references = result.failedReferences;
      previousDirectory = result.directory || previousDirectory;
      retryContext.hidden = false;
      retryContext.textContent = bound ? "本次将按交付记录逐项检查，仅补写缺件。" : `本次将重试 ${counts.format(references.length)} 份未导出素材。`;
      if (previousDirectory) retryContext.textContent += `上次导出位置 ${previousDirectory}`;
      result = null;
      void refreshPlan(true);
    }

    async function exportSelection() {
      if (start.disabled) return;
      busy = true;
      showError();
      progressText.textContent = '正在准备导出位置…';
      progressBar.removeAttribute('value');
      renderControls();
      try {
        const completed = await bridge.startStructuredExport(references, {...settings(),resume:resumeID}, destination.token);
        if (completed?.cancelled) return;
        if (!completed || completed.ok === false && !Array.isArray(completed.failed)) {
          throw new Error(completed?.message || '无法完成导出。');
        }
        showResult(completed);
      } catch (error) { showError(error.message || '无法完成导出。'); }
      finally {
        busy = false;
        pausing=false;
        renderControls();
        if (result && dialog.open) (retry.hidden ? dismiss : retry).focus();
      }
    }

    bridge.onStructuredExportProgress?.(value => {
      if (!busy || !dialog.open || !Number.isFinite(value?.total)) return;
      if (value.phase === 'manifest') {
        progressText.textContent = '正在写入素材清单…';
        progressBar.removeAttribute('value');
        return;
      }
      progressBar.max = value.total;
      progressBar.value = value.processed;
      progressText.textContent = `已处理 ${counts.format(value.processed)} / ${counts.format(value.total)} 份` +
        ` · 已导出 ${counts.format(value.written)} · 未导出 ${counts.format(value.failed)}`;
    });

    const tasks=document.getElementById('background-tasks-dialog');
    const groups=tasks?.querySelector('.background-task-groups');
    if (groups && bridge.pendingExports) {
      const section=element('section','background-task-group delivery-tasks');
      const list=element('div','delivery-list');
      section.append(element('h3','','导出队列'),list);
      section.hidden=true;
      groups.prepend(section);
      let generation=0;
      async function refreshDeliveries(){
        if(!tasks.open)return;
        const current=++generation;
        try{
          const result=await bridge.pendingExports();
          if(!tasks.open || current!==generation)return;
          if(!Array.isArray(result?.jobs))throw Error(result?.message||'无法读取导出队列');
          list.replaceChildren();
          for(const job of result.jobs){
            const row=element('div','background-task-row');
            const text=element('span','delivery-name',(job.name || '原件')+' · '+counts.format(job.count)+' 份待导出');
            text.title=text.textContent;
            const resume=button('继续','outline-button',async()=>{
              if(resume.disabled)return;
              resume.disabled=remove.disabled=true;
              try{
                const pending=await bridge.resumeExport(job.id);
                if(!pending?.refs?.length)throw Error(pending?.message||'请刷新导出队列');
                if(!tasks.open || current!==generation)return;
                validateRecovery(job.id, pending);
                tasks.close();
                openReferences(pending.refs,!!pending.refs[0]?.board,pending);
              }catch(e){text.textContent=e.message;}
              finally{resume.disabled=remove.disabled=false;}
            });
            const remove=button('移除','outline-button',async()=>{
              if(remove.dataset.confirm!=='yes'){
                remove.dataset.confirm='yes';remove.textContent='确认移除';
                return;
              }
              resume.disabled=remove.disabled=true;
              try{
                const answer=await bridge.discardExport(job.id);
                if(!answer?.ok)throw Error(answer?.message || '移除失败');
                await refreshDeliveries();
              }catch(e){text.textContent=e.message;resume.disabled=remove.disabled=false;}
            });
            remove.title='仅清除任务记录，保留已导出的文件';
            row.append(text,resume,remove);
            list.append(row);
          }
          for(const row of result.recent || []){
            const detail=element('details','delivery-receipt');
            detail.append(element('summary','',new Date(row.finished).toLocaleString()+' · '+row.count+' 份交付记录'));
            detail.addEventListener('toggle',async()=>{
              if(!detail.open || detail.childElementCount>1)return;
              const content=element('div','delivery-files');
              detail.append(content);
              try{
                const info=await bridge.resumeExport(row.id);
                if(!info?.items)throw Error('无法读取这批校验记录');
                const more=button('显示更多','outline-button',append);
                let offset=0;
                function append(){
                  for(const file of info.items.slice(offset,offset+50)){
                    const item=element('p','structured-export-secondary',file.file+' · '+counts.format(file.bytes)+' B');
                    item.append(element('code','','版本 '+String(file.version)),element('code','','SHA-256 '+file.sha256));
                    content.append(item);
                  }
                  offset+=50;
                  if(offset<info.items.length)content.append(more);
                  else more.remove();
                }
                append();
              }catch(e){content.textContent=e.message;}
            });
            list.append(detail);
          }
          section.hidden=!result.jobs.length && !result.recent?.length;
        } catch(e){section.hidden=false; list.textContent=e.message;}
      }
      new MutationObserver(refreshDeliveries).observe(tasks,{attributes:true,attributeFilter:['open']});
    }
    let projectDefaults;
    function openReferences(items, board = false, pending) {
      if (busy || choosing || dialog.open) return;
      references = [...new Map(items.map(item => [`${item.registrationId}:${item.id}`, item])).values()];
      if (!references.length) { notify('请先选择要导出的素材。'); return; }
      title.textContent = board ? '导出灵感板原件' : '结构化导出';
      metadataDescription.textContent = board ? '清单包含板内顺序、灵感板备注、素材资料和导出后的相对路径。'
        : '清单包含素材名称、标签、评分、备注、来源网址和导出后的相对路径。';
      presets.reset();
      resumeID=pending?.id;
      bound=!!pending?.target;
      const defaults=pending || projectDefaults;
      collections.input.checked = !board && defaults?.layout === 'collections';
      flat.input.checked = !collections.input.checked;
      includeMetadata.checked = board || defaults?.includeMetadata === true;
      destination = null;
      result = null;
      plan = null;
      rechecking = false;
      previousDirectory = '';
      retryContext.hidden = !pending;
      if (pending) retryContext.textContent = bound
        ? `请选回原交付目录「${pending.target.leaf}」或其上一级。核验 ${counts.format(items.length)} 份原件，仅补写缺件，遇到版本变化会跳过。`
        : '继续 '+counts.format(items.length)+' 份原件，请确认保存位置。';
      complete.replaceChildren();
      showError();
      renderControls();
      dialog.showModal();
      void refreshPlan();
    }

    return {
      projectSettings: () => references?.length && !references[0].board ? settings() : projectDefaults,
      restoreProject(saved) {
        projectDefaults = { layout:saved?.layout === 'collections' ? 'collections' : 'flat', includeMetadata:saved?.includeMetadata === true };
        references = [];
      },
      open(assets) {
        openReferences(assets.filter(asset => asset?.sourceAssetId && asset?.sourceLibraryId)
          .map(asset => ({ id: asset.sourceAssetId, registrationId: asset.sourceLibraryId })));
      },
      openBoard(board) {
        openReferences(board.entries.map(({ id, registrationId, title, source, note }, index) =>
          ({ id, registrationId, board: { order: index + 1, title, source, note } })), true);
      },
    };
  };
})();
