'use strict';
window.StudioBridge = { start: createStudioBridge };

function createStudioBridge() {
  const t = (ja, en) => window.StudioI18n.t(ja, en);

  const DEFAULT_SOURCE = [
    "require 'game'", '', 'Game.init', '', 'loop do',
    '  Game::Display.clear(0x0000)',
    "  Game::Display.text(88, 110, 'Hello, world!', 0xffff)",
    '  Game::Display.present', '  Game.tick(30)', 'end', ''
  ].join('\n');

  const editor = document.getElementById('editor');
  const lineNumbers = document.getElementById('line-numbers');
  const editorHighlight = document.getElementById('editor-highlight');
  const highlightedCode = document.getElementById('highlighted-code');
  let highlightedSource = null;
  const projectNameInput = document.getElementById('project-name');
  const sourceFile = document.getElementById('source-file');
  const assetFiles = document.getElementById('asset-files');
  const cursorPosition = document.getElementById('cursor-position');
  const runner = document.getElementById('runner');
  const pixelDialog = document.getElementById('pixel-dialog');
  const colorDialog = document.getElementById('color-dialog');
  const colorPicker = document.getElementById('color-picker');
  const colorHex = document.getElementById('color-hex');
  const colorResult = document.getElementById('color-rgb565');
  const colorStatus = document.getElementById('color-status');
  const copyColorButton = document.getElementById('copy-rgb565');
  const sampleDialog = document.getElementById('sample-dialog');
  const keyDialog = document.getElementById('key-dialog');
  let waitingForKey = null;
  let projectChanged = false;
  const heldKeys = new Map();

  function releaseKeys() {
    for (const key of heldKeys.values()) runner.contentWindow?.postMessage({ type: 'studio-key', action: 'keyup', key }, location.origin);
    heldKeys.clear();
  }
  function refreshKeyConfig(message = '') {
    for (const action of window.StudioKeys.actions) {
      document.getElementById(`key-value-${action}`).textContent = window.StudioKeys.display(action);
      keyDialog.querySelector(`[data-key-action="${action}"]`).setAttribute('aria-pressed', String(waitingForKey === action));
    }
    document.getElementById('key-config-status').textContent = message;
  }
  function notifyKeyConfig() {
    releaseKeys();
    runner.contentWindow?.postMessage({ type: 'studio-keymap-changed' }, location.origin);
  }
  keyDialog.addEventListener('close', () => { waitingForKey = null; });

  function updateColor(value, fromPicker = false) {
    const converted = window.StudioRGB565.fromHex(value);
    colorHex.setAttribute('aria-invalid', String(!converted));
    colorResult.value = converted || '';
    copyColorButton.disabled = !converted;
    colorStatus.textContent = converted ? '' : t('RGBは6桁の16進数で入力してください。', 'Enter a six-digit RGB hex code.');
    if (converted) {
      if (fromPicker) colorHex.value = value;
      else colorPicker.value = '#' + value.replace('#', '');
    }
  }
  colorPicker.addEventListener('input', () => updateColor(colorPicker.value, true));
  colorHex.addEventListener('input', () => updateColor(colorHex.value.trim()));

  const state = {
    projectName: 'my-game', assets: new Map(), lastBuild: null, pendingRun: null,
    runNumber: 0, requestNumber: 0, pendingRequests: new Map(), checkTimer: null,
    saveTimer: null, db: null, assetErrors: [], samples: [], sampleStatus: 'loading', runErrored: false
  };

  const pixelEditor = new PixelArtEditor(pixelDialog, {
    onChange: scheduleSave,
    onApply({ name, bytes, pixelArt, sourceAssetName }) {
      if (!safeAssetName(name)) throw new Error(t('素材の名前を確認してください', 'Check the asset name'));
      if (state.assets.has(name) && (name !== sourceAssetName || !state.assets.get(name).pixelArt)) {
        throw new Error(t('名前を変えて追加してください', 'Choose a different name'));
      }
      state.assets.set(name, { name, bytes, sourceName: name,
        type: 'application/octet-stream', pixelArt: { ...pixelArt, sourceAssetName: name } });
      renderAssets();
      scheduleSave();
    }
  });

  const compiler = new Worker(window.GamingWeb.resource('compiler-worker.js'), { type: 'module' });
  compiler.addEventListener('message', (event) => {
    const request = state.pendingRequests.get(event.data.id);
    if (!request) return;
    state.pendingRequests.delete(event.data.id);
    request.resolve(event.data);
  });
  compiler.addEventListener('error', (event) => {
    const message = event.message || t('コンパイラ起動エラー', 'Could not start the compiler');
    state.pendingRequests.forEach((request) => request.reject(new Error(message)));
    state.pendingRequests.clear();
  });

  let publishTimer;
  let updates = {};
  function publish(values) {
    Object.assign(updates, values);
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => {
      const pending = updates;
      updates = {};
      window.GamingWeb.emit('studio-state', pending);
    }, 0);
  }
  function setPreviewStatus(message) { publish({ preview: message }); }
  function reportAssets() { window.GamingWeb.emit('studio-assets', state.assetErrors); }

  function goToLocation(line, column = 1) {
    const lines = editor.value.split('\n');
    let offset = 0;
    for (let index = 0; index < Math.max(0, line - 1); index += 1) offset += lines[index].length + 1;
    const position = Math.min(offset + Math.max(0, column - 1), editor.value.length);
    editor.focus();
    editor.setSelectionRange(position, position);
    editor.scrollTop = Math.max(0, (line - 4) * parseFloat(getComputedStyle(editor).lineHeight));
    updateEditorDecorations();
  }

  function syncEditorScroll() {
    // Match the text viewport, including the space taken by native scrollbars.
    editorHighlight.style.width = `${editor.clientWidth}px`;
    editorHighlight.style.height = `${editor.clientHeight}px`;
    lineNumbers.style.height = `${editor.clientHeight}px`;
    editorHighlight.scrollTop = editor.scrollTop;
    editorHighlight.scrollLeft = editor.scrollLeft;
    lineNumbers.scrollTop = editor.scrollTop;
  }

  function updateEditorDecorations() {
    if (window.Prism?.languages.ruby && highlightedSource !== editor.value) {
      // Prism escapes source text; the extra newline preserves the last empty line.
      highlightedCode.innerHTML = Prism.highlight(`${editor.value}\n`, Prism.languages.ruby, 'ruby');
      highlightedSource = editor.value;
      editor.parentElement.classList.add('highlight-ready');
    }
    const count = Math.max(1, editor.value.split('\n').length);
    lineNumbers.textContent = Array.from({ length: count }, (_, index) => String(index + 1)).join('\n');
    const line = editor.value.slice(0, editor.selectionStart).split('\n').length;
    const lastBreak = editor.value.lastIndexOf('\n', editor.selectionStart - 1);
    cursorPosition.textContent = `${line}:${editor.selectionStart - lastBreak}`;
    syncEditorScroll();
  }

  function invalidateBuild() {
    state.lastBuild = null;
    updateEditorDecorations();
    scheduleSyntaxCheck();
    scheduleSave();
  }

  function scheduleSyntaxCheck() {
    clearTimeout(state.checkTimer);
    state.checkTimer = setTimeout(() => window.GamingWeb.emit('studio-check', {}), 650);
  }

  function compileSource(mode, source) {
    return new Promise((resolve, reject) => {
      const id = ++state.requestNumber;
      state.pendingRequests.set(id, { resolve, reject });
      compiler.postMessage({ id, mode, source, language: window.StudioI18n.language });
    });
  }

  function slugify(value) {
    const slug = value.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    return slug || 'my-game';
  }

  function safeAssetName(name) {
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes('..');
  }

  async function convertPng(file) {
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const bytes = new Uint8Array(image.width * image.height * 2);
    for (let index = 0, offset = 0; index < pixels.length; index += 4, offset += 2) {
      let color = 0xf81f;
      if (pixels[index + 3] >= 128) {
        const red = Math.floor((pixels[index] * 31 + 127) / 255);
        const green = Math.floor((pixels[index + 1] * 63 + 127) / 255);
        const blue = Math.floor((pixels[index + 2] * 31 + 127) / 255);
        color = (red << 11) | (green << 5) | blue;
      }
      bytes[offset] = color >> 8;
      bytes[offset + 1] = color & 0xff;
    }
    if (typeof image.close === 'function') image.close();
    return { bytes, name: file.name.replace(/\.png$/i, '.raw'), sourceName: file.name };
  }

  async function addAsset(file) {
    const lowerName = file.name.toLowerCase();
    if (/\.(ttf|otf)$/i.test(lowerName)) throw new Error(t(`${file.name}: フォントはPBFで追加してください`, `${file.name}: Use a PBF font`));
    if (!/\.(png|raw|wav|pbf)$/i.test(lowerName)) throw new Error(t(`${file.name}: PNG / RAW / WAV / PBFを選んでください`, `${file.name}: Choose PNG, RAW, WAV, or PBF`));
    const asset = /\.png$/i.test(lowerName)
      ? await convertPng(file)
      : { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, sourceName: file.name };
    if (!safeAssetName(asset.name)) throw new Error(t(`${file.name}: 名前は英数字・ハイフン・アンダースコア・ドットで指定してください`, `${file.name}: Use letters, numbers, hyphens, underscores, or dots`));
    if (state.assets.has(asset.name)) throw new Error(t(`${asset.name}: 同名アセットがあります`, `${asset.name}: An asset with this name already exists`));
    state.assets.set(asset.name, {
      ...asset,
      type: lowerName.endsWith('.png') ? 'application/octet-stream' : (file.type || 'application/octet-stream')
    });
    renderAssets();
    scheduleSave();
  }

  function assetList() {
    return [...state.assets.values()].sort((a, b) => a.name.localeCompare(b.name)).map((asset) => ({
      name: asset.name, sourceName: asset.sourceName, editable: !!asset.pixelArt
    }));
  }

  function renderAssets() {
    window.GamingWeb.emit('studio-asset-list', assetList());
  }

  function launchPreview(bytes) {
    state.runErrored = false;
    const payload = {
      type: 'studio-run', projectName: slugify(state.projectName), mrb: bytes.slice().buffer,
      assets: [...state.assets.values()].map((asset) => ({ name: asset.name, type: asset.type, bytes: asset.bytes.slice().buffer }))
    };
    state.pendingRun = payload;
    setPreviewStatus(t('起動中…', 'Starting…'));
    runner.src = `runner.html?run=${++state.runNumber}&lang=${window.StudioI18n.language}`;
  }

  function stopPreview() {
    state.pendingRun = null;
    runner.src = `runner.html?stopped=${Date.now()}&lang=${window.StudioI18n.language}`;
    setPreviewStatus(t('停止中', 'Stopped'));
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zipHeader(nameBytes, crc, size, central, offset = 0) {
    const header = new Uint8Array(central ? 46 + nameBytes.length : 30 + nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
    if (central) {
      view.setUint16(4, 20, true); view.setUint16(6, 20, true); view.setUint16(28, nameBytes.length, true);
      view.setUint32(16, crc, true); view.setUint32(20, size, true); view.setUint32(24, size, true); view.setUint32(42, offset, true);
      header.set(nameBytes, 46);
    } else {
      view.setUint16(4, 20, true); view.setUint32(14, crc, true); view.setUint32(18, size, true); view.setUint32(22, size, true);
      view.setUint16(26, nameBytes.length, true); header.set(nameBytes, 30);
    }
    return header;
  }

  function makeZip(entries) {
    const encoder = new TextEncoder();
    const localParts = [], centralParts = [];
    let offset = 0;
    entries.forEach((entry) => {
      const bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
      const nameBytes = encoder.encode(entry.name);
      const crc = crc32(bytes);
      const local = zipHeader(nameBytes, crc, bytes.length, false);
      localParts.push(local, bytes);
      centralParts.push(zipHeader(nameBytes, crc, bytes.length, true, offset));
      offset += local.length + bytes.length;
    });
    const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true); endView.setUint16(8, entries.length, true); endView.setUint16(10, entries.length, true);
    endView.setUint32(12, centralSize, true); endView.setUint32(16, offset, true);
    const all = [...localParts, ...centralParts, end];
    const output = new Uint8Array(all.reduce((total, part) => total + part.length, 0));
    let cursor = 0;
    all.forEach((part) => { output.set(part, cursor); cursor += part.length; });
    return output;
  }

  function gameEntries(assets) {
    const entries = [{ name: 'game.mrb', bytes: state.lastBuild.bytes }];
    for (const asset of assets) entries.push({ name: `assets/${asset.name}`, bytes: asset.bytes });
    return entries;
  }

  function saveZip(entries, filename) {
    const blob = new Blob([makeZip(entries)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return entries.length;
  }

  function downloadZip() {
    if (!state.lastBuild) return 0;
    const assets = [...state.assets.values()].sort((a, b) => a.name.localeCompare(b.name));
    return saveZip(gameEntries(assets), `${slugify(state.projectName)}-sd-card.zip`);
  }

  async function downloadWebZip() {
    try {
      // Snapshot the same game and assets before fetching the player files.
      const title = state.projectName.trim() || 'my-game';
      const assets = [...state.assets.values()];
      const entries = gameEntries(assets);
      const names = assets.map(asset => asset.name);
      if (!names.every(safeAssetName)) throw new Error(t('素材名を確認してください', 'Check asset names'));
      const { playerEntries } = await import(window.GamingWeb.resource('web-export.js'));
      entries.push(...await playerEntries(title, names));
      saveZip(entries, `${slugify(title)}-web.zip`);
      return JSON.stringify({ ok: true });
    } catch (error) {
      return JSON.stringify({ ok: false, message: t(`Web用ZIPを作成できません: ${error.message}`, `Could not create web ZIP: ${error.message}`) });
    }
  }

  function downloadRuntimeLog(content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${slugify(state.projectName)}-log.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openDatabase() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const request = indexedDB.open('pico-ruby-gaming-studio', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }

  function scheduleSave() {
    projectChanged = true;
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveProject, 250);
  }

  function saveProject() {
    if (!state.db) { publish({ save: t('保存エラー', 'Save failed') }); return Promise.resolve(false); }
    const project = {
      id: 'current', projectName: state.projectName, source: editor.value,
      pixelArt: pixelEditor.serialize(),
      assets: [...state.assets.values()].map((asset) => ({ name: asset.name, sourceName: asset.sourceName,
        type: asset.type, bytes: asset.bytes.slice().buffer, pixelArt: asset.pixelArt }))
    };
    const transaction = state.db.transaction('projects', 'readwrite');
    transaction.objectStore('projects').put(project);
    return new Promise((resolve) => {
      transaction.oncomplete = () => { publish({ save: t('自動保存', 'Saved automatically') }); resolve(true); };
      transaction.onerror = transaction.onabort = () => { publish({ save: t('保存エラー', 'Save failed') }); resolve(false); };
    });
  }

  function loadProject(db) {
    if (!db) return Promise.resolve(null);
    return new Promise((resolve) => {
      const request = db.transaction('projects', 'readonly').objectStore('projects').get('current');
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  }

  function applyProject(project) {
    state.projectName = project.projectName || 'my-game';
    projectNameInput.value = state.projectName;
    editor.value = project.source || DEFAULT_SOURCE;
    state.assets.clear();
    state.assetErrors = [];
    (project.assets || []).forEach((asset) => {
      state.assets.set(asset.name, { name: asset.name, sourceName: asset.sourceName || asset.name,
        type: asset.type || 'application/octet-stream', bytes: new Uint8Array(asset.bytes), pixelArt: asset.pixelArt });
    });
    pixelEditor.load(project.pixelArt);
    renderAssets(); reportAssets(); updateEditorDecorations(); scheduleSyntaxCheck();
  }

  function isTypingTarget(target) {
    return target && typeof target.matches === 'function' && target.matches('textarea, input, select, [contenteditable="true"]');
  }

  editor.addEventListener('scroll', syncEditorScroll);
  let tabMovesFocus = false;
  editor.addEventListener('blur', () => { tabMovesFocus = false; });
  editor.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      tabMovesFocus = true;
      return;
    }
    if (event.key !== 'Tab') { tabMovesFocus = false; return; }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (tabMovesFocus) { tabMovesFocus = false; return; }
    event.preventDefault();
    const direction = editor.selectionDirection;
    const edit = window.StudioIndent.change(editor.value, editor.selectionStart, editor.selectionEnd, event.shiftKey);
    if (editor.value.slice(edit.from, edit.to) === edit.replacement) return;
    editor.setSelectionRange(edit.from, edit.to);
    // insertText participates in the browser's native undo history.
    let inserted = false;
    try { inserted = document.execCommand('insertText', false, edit.replacement); } catch (_) { /* Use the textarea fallback. */ }
    if (!inserted) {
      editor.setRangeText(edit.replacement, edit.from, edit.to, 'end');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    editor.setSelectionRange(edit.start, edit.end, direction);
    updateEditorDecorations();
  });
  new ResizeObserver(syncEditorScroll).observe(editor);
  editor.addEventListener('click', updateEditorDecorations);
  editor.addEventListener('keyup', updateEditorDecorations);
  // Keep the title current even when the VM is busy compiling or exporting.
  projectNameInput.addEventListener('input', () => {
    state.projectName = projectNameInput.value;
    scheduleSave();
  });
  Object.assign(window.StudioBridge, {
    pixel: pixelEditor,
    editSource: invalidateBuild,
    cancelCheck() { clearTimeout(state.checkTimer); },
    source() { return editor.value; },
    assetListJson() { return JSON.stringify(assetList()); },
    builtCurrent() { return !!state.lastBuild && state.lastBuild.source === editor.value; },
    async compile(mode) {
      const source = editor.value;
      try {
        const result = await compileSource(mode, source);
        if (mode === 'build') state.lastBuild = result.ok ? { source, bytes: new Uint8Array(result.mrb).slice() } : null;
        return JSON.stringify({ ok: result.ok, diagnostics: result.diagnostics || [], bytes: result.mrb?.byteLength || 0 });
      } catch (error) {
        if (mode === 'build') state.lastBuild = null;
        return JSON.stringify({ ok: false, diagnostics: [{ severity: 'error', line: 0, message: error.message }] });
      }
    },
    launch() { if (state.lastBuild) launchPreview(state.lastBuild.bytes); },
    downloadZip,
    downloadWebZip,
    downloadRuntimeLog,
    goToLocation,
    openColorTool() { releaseKeys(); updateColor(colorHex.value.trim()); if (!colorDialog.open) colorDialog.showModal(); },
    closeColorTool() { colorDialog.close(); },
    async copyColor() {
      try {
        if (!colorResult.value || !navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(colorResult.value);
        colorStatus.textContent = t('コピーしました。', 'Copied.');
      } catch (_) {
        colorResult.focus();
        colorResult.select();
        colorStatus.textContent = t('値を選択しました。コピーしてお使いください。', 'Value selected. Copy it to use it.');
      }
    },
    openSource() { sourceFile.click(); },
    async changeLanguage() {
      clearTimeout(state.saveTimer);
      if (!await saveProject()) {
        window.alert(t('プロジェクトを保存できないため、言語を切り替えられません。', 'Could not save the project, so the language was not changed.'));
        return;
      }
      window.StudioI18n.setLanguage(window.StudioI18n.language === 'ja' ? 'en' : 'ja');
    },
    sampleStateJson() { return JSON.stringify({ samples: state.samples.map(({ id, title }) => ({ id, title })), sampleStatus: state.sampleStatus }); },
    showSamples() { if (!sampleDialog.open) sampleDialog.showModal(); },
    retrySamples() { loadSamples(); },
    closeSamples() { sampleDialog.close(); },
    showKeyConfig() { releaseKeys(); waitingForKey = null; refreshKeyConfig(); if (!keyDialog.open) keyDialog.showModal(); },
    closeKeyConfig() { keyDialog.close(); },
    captureKey(action) {
      waitingForKey = action;
      refreshKeyConfig(t(`${action}に割り当てるキーを押してください（Escでキャンセル）`, `Press a key for ${action} (Esc to cancel)`));
    },
    resetKeys() {
      try { window.StudioKeys.reset(); waitingForKey = null; notifyKeyConfig(); refreshKeyConfig(t('初期設定に戻しました', 'Defaults restored')); }
      catch (_) { refreshKeyConfig(t('キー設定を保存できません', 'Could not save key settings')); }
    },
    async openSample(id, fromLink = false, hadSavedProject = true) {
      const sample = state.samples.find((item) => item.id === id);
      if (!sample) {
        if (fromLink) window.alert(t('指定されたサンプルゲームが見つかりません。', 'The requested sample game was not found.'));
        return;
      }
      try {
        const base = `samples/${sample.id}/`;
        const get = async (path) => {
          const response = await fetch(window.GamingWeb.resource(base + path));
          if (!response.ok) throw new Error(t(`${path}を読み込めません`, `Could not load ${path}`));
          return response;
        };
        const [sourceResponse, ...assetResponses] = await Promise.all([
          get('main.rb'), ...sample.assets.map((name) => get(`assets/${name}`))
        ]);
        const source = await sourceResponse.text();
        const assets = await Promise.all(assetResponses.map(async (response, index) => ({
          name: sample.assets[index], bytes: await response.arrayBuffer(), type: 'application/octet-stream'
        })));
        if ((!fromLink || hadSavedProject || projectChanged) && !window.confirm(t(`現在のコードと素材を${sample.title}で置き換えますか？`, `Replace the current code and assets with ${sample.title}?`))) return;
        if (sampleDialog.open) sampleDialog.close();
        applyProject({ projectName: sample.id, source, assets });
        state.lastBuild = null;
        if (!fromLink || state.runNumber > 0 || state.pendingRun) stopPreview();
        scheduleSave();
      } catch (error) {
        state.assetErrors = [{ severity: 'error', line: 0, column: 0, message: error.message }];
        reportAssets();
      }
    },
    openPixel(name) {
      const asset = state.assets.get(name);
      pixelEditor.open(asset?.pixelArt ? { ...asset.pixelArt, sourceAssetName: name } : null);
    },
    removeAsset(name) { state.assets.delete(name); renderAssets(); scheduleSave(); },
    async importSource() {
      const file = sourceFile.files?.[0];
      if (!file) return;
      editor.value = await file.text();
      state.projectName = file.name.replace(/\.rb$/i, '') || 'my-game';
      projectNameInput.value = state.projectName;
      sourceFile.value = '';
      invalidateBuild();
    },
    async importAssets() {
      const errors = [];
      state.assetErrors = [];
      for (const file of assetFiles.files || []) {
        try { await addAsset(file); } catch (error) { errors.push(error.message); }
      }
      assetFiles.value = '';
      state.assetErrors = errors.map((message) => ({ severity: 'error', line: 0, column: 0, message }));
      reportAssets();
    },
    newProject() {
      if (!window.confirm(t('現在のコードと素材を新規プロジェクトで置き換えますか？', 'Replace the current code and assets with a new project?'))) return;
      applyProject({ projectName: 'my-game', source: DEFAULT_SOURCE, assets: [] });
      state.lastBuild = null; stopPreview(); scheduleSave();
    }
  });
  window.GamingWeb.ready();

  window.addEventListener('keydown', (event) => {
    if (!keyDialog.open || !waitingForKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') { waitingForKey = null; refreshKeyConfig(t('キャンセルしました', 'Canceled')); return; }
    if (event.ctrlKey || event.metaKey || event.altKey || !window.StudioKeys.validKey(event.key)) {
      refreshKeyConfig(t('このキーは割り当てられません', 'This key cannot be assigned')); return;
    }
    try {
      window.StudioKeys.assign(waitingForKey, event.key);
      waitingForKey = null; notifyKeyConfig(); refreshKeyConfig(t('キー設定を保存しました', 'Key settings saved'));
    } catch (_) { refreshKeyConfig(t('キー設定を保存できません', 'Could not save key settings')); }
  }, true);
  window.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target?.matches?.('button, a')) return;
    if (keyDialog.open || pixelDialog.open || sampleDialog.open || colorDialog.open || isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey || !window.StudioKeys.buttonForKey(event.key)) return;
    event.preventDefault();
    const key = window.StudioKeys.normalize(event.key);
    heldKeys.set(event.code || key, key);
    runner.contentWindow?.postMessage({ type: 'studio-key', action: 'keydown', key }, location.origin);
  });
  window.addEventListener('keyup', (event) => {
    const id = event.code || window.StudioKeys.normalize(event.key);
    const key = heldKeys.get(id);
    if (!key) return;
    heldKeys.delete(id);
    event.preventDefault();
    runner.contentWindow?.postMessage({ type: 'studio-key', action: 'keyup', key }, location.origin);
  });
  window.addEventListener('blur', releaseKeys);
  window.addEventListener('storage', (event) => {
    if (event.key !== window.StudioKeys.storageKey) return;
    releaseKeys();
    window.StudioKeys.reload();
    waitingForKey = null;
    if (keyDialog.open) refreshKeyConfig();
  });

  let runtimeEventTimer;
  let runtimeEvents = [];
  function queueRuntimeEvent(severity, message) {
    runtimeEvents.push({ severity, message });
    if (!runtimeEventTimer) runtimeEventTimer = setTimeout(() => {
      const events = runtimeEvents;
      runtimeEvents = [];
      runtimeEventTimer = null;
      window.GamingWeb.emit('studio-runtime-events', { events });
    }, 100);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== runner.contentWindow || event.origin !== location.origin) return;
    const data = event.data || {};
    if (data.type === 'studio-ready' && state.pendingRun) {
      const payload = state.pendingRun;
      state.pendingRun = null;
      const transfer = [payload.mrb, ...payload.assets.map((asset) => asset.bytes)];
      runner.contentWindow.postMessage(payload, location.origin, transfer);
    } else if (data.type === 'studio-request-run') {
      document.getElementById('build-run').click();
    } else if (data.type === 'studio-status') {
      if (!state.runErrored) setPreviewStatus(data.message);
    } else if (data.type === 'studio-runtime-error') {
      state.runErrored = true;
      queueRuntimeEvent('error', String(data.message || ''));
    } else if (data.type === 'studio-runtime-log' && Array.isArray(data.messages)) {
      data.messages.filter((message) => typeof message === 'string').forEach((message) => queueRuntimeEvent('info', message));
    }
  });

  const projectReady = (async () => {
    state.db = await openDatabase();
    const saved = await loadProject(state.db);
    applyProject(saved || { projectName: 'my-game', source: DEFAULT_SOURCE, assets: [] });
    publish({ ready: true });
    if (!state.db) publish({ save: t('保存エラー', 'Save failed') });
    return !!saved;
  })();

  let sampleRequest;
  function loadSamples() {
    if (state.sampleStatus === 'loading' && sampleRequest) return sampleRequest;
    state.sampleStatus = 'loading';
    publish({ sampleStatus: state.sampleStatus });
    sampleRequest = (async () => {
      try {
        const response = await fetch(window.GamingWeb.resource('samples/manifest.json'));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const samples = await response.json();
        if (!Array.isArray(samples)) throw new Error('Invalid sample manifest');
        state.samples = samples.filter((sample) => sample && /^[a-z0-9-]+$/.test(sample.id) &&
          typeof sample.title === 'string' && Array.isArray(sample.assets) &&
          sample.assets.every((name) => safeAssetName(name)));
        state.sampleStatus = 'loaded';
        publish({ samples: state.samples.map(({ id, title }) => ({ id, title })), sampleStatus: state.sampleStatus });
        return true;
      } catch (error) {
        state.sampleStatus = 'error';
        publish({ sampleStatus: state.sampleStatus });
        console.warn('サンプル一覧を読み込めません', error);
        return false;
      }
    })();
    return sampleRequest;
  }
  const samplesReady = loadSamples();

  (async () => {
    const sampleId = new URL(location.href).searchParams.get('sample');
    if (!sampleId || history.state?.studioHandledSample === sampleId) return;
    const [hadSavedProject, samplesLoaded] = await Promise.all([projectReady, samplesReady]);
    const currentState = history.state && typeof history.state === 'object' ? history.state : {};
    history.replaceState({ ...currentState, studioHandledSample: sampleId }, '');
    if (!samplesLoaded) {
      window.alert(t('サンプル一覧を読み込めませんでした。', 'Could not load the sample games.'));
      return;
    }
    await window.StudioBridge.openSample(sampleId, true, hadSavedProject);
  })();

}
