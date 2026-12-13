/* Standalone tool page bridge for pixel.html, model3d.html, and bgm.html. */
'use strict';

window.StudioBridge = { start: createToolPageBridge };

function createToolPageBridge() {
  const page = window.GamingWeb.page;
  const t = (ja, en) => window.StudioI18n.t(ja, en);
  const store = window.StudioStore;
  let saveTimer = null;
  let editor = null;
  let pendingDraftField = null;

  function setSaveStatus(text) {
    const el = document.getElementById('tool-save-status');
    if (el) el.textContent = text;
  }

  async function flushDraft() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!editor || !pendingDraftField) return true;
    const ok = await store.saveDraft(pendingDraftField, editor.serialize());
    setSaveStatus(ok ? t('自動保存', 'Saved automatically') : t('保存エラー', 'Save failed'));
    return ok;
  }

  function scheduleSave() {
    setSaveStatus(t('保存中…', 'Saving…'));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { flushDraft(); }, 250);
  }

  async function navigateTo(href) {
    await flushDraft();
    location.href = href;
  }

  async function changeLanguage() {
    if (!await flushDraft()) {
      window.alert(t('作業内容を保存できないため、言語を切り替えられません。', 'Could not save your work, so the language was not changed.'));
      return;
    }
    window.StudioI18n.setLanguage(window.StudioI18n.language === 'ja' ? 'en' : 'ja');
  }

  if (page === 'pixel') {
    pendingDraftField = 'pixelArt';
    const root = document.getElementById('pixel-panel');
    editor = new PixelArtEditor(root, {
      onChange: scheduleSave,
      onClose: () => navigateTo('./'),
      async onApply({ name, bytes, pixelArt, sourceAssetName }) {
        if (!store.safeAssetName(name)) throw new Error(t('素材の名前を確認してください', 'Check the asset name'));
        await store.upsertAsset({
          name, bytes, sourceName: name, type: 'application/octet-stream',
          pixelArt: { ...pixelArt, sourceAssetName: name }
        }, (existing) => {
          if (existing && (name !== sourceAssetName || !existing.pixelArt)) {
            throw new Error(t('名前を変えて追加してください', 'Choose a different name'));
          }
        });
      }
    });
    window.StudioBridge.pixel = editor;
  } else if (page === 'model3d') {
    pendingDraftField = 'model3d';
    const root = document.getElementById('model3d-panel');
    editor = new Model3DEditor(root, {
      onChange: scheduleSave,
      onClose: () => navigateTo('./'),
      async onInsertCode(code) {
        await flushDraft();
        await store.appendSource(code);
        location.href = './';
      },
      async onReplaceCode(code) {
        await flushDraft();
        await store.replaceSource(code);
        location.href = './';
      }
    });
    window.StudioBridge.model3d = editor;
  } else if (page === 'bgm') {
    pendingDraftField = 'bgm';
    const root = document.getElementById('bgm-panel');
    editor = new BgmEditor(root, {
      onChange: scheduleSave,
      onClose: () => navigateTo('./'),
      async onApply({ name, bytes, bgm, sourceAssetName }) {
        if (!store.safeAssetName(name)) throw new Error(t('素材の名前を確認してください', 'Check the asset name'));
        await store.upsertAsset({
          name, bytes, sourceName: name, type: 'audio/wav',
          bgm: { ...bgm, sourceAssetName: name }
        }, (existing) => {
          if (existing && (name !== sourceAssetName || !existing.bgm)) {
            throw new Error(t('名前を変えて追加してください', 'Choose a different name'));
          }
        });
      }
    });
    window.StudioBridge.bgm = editor;
  }

  Object.assign(window.StudioBridge, {
    navigateTo,
    changeLanguage,
    flushDraft
  });

  // Flush pending edits when user clicks navigation links or leaves the page
  document.addEventListener('click', (event) => {
    const link = event.target?.closest?.('a.workspace-tab[href]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (link.getAttribute('aria-current') === 'page') {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    navigateTo(link.href);
  });
  window.addEventListener('pagehide', () => { flushDraft(); });

  window.GamingWeb.ready();

  (async () => {
    const project = await store.load();
    const params = new URL(location.href).searchParams;
    const requestedAsset = params.get('asset');
    if (project) {
      if (page === 'pixel') {
        const asset = requestedAsset ? (project.assets || []).find((a) => a.name === requestedAsset) : null;
        if (asset?.pixelArt) editor.load({ ...asset.pixelArt, sourceAssetName: asset.name });
        else if (project.pixelArt) editor.load(project.pixelArt);
      } else if (page === 'model3d') {
        if (project.model3d) editor.load(project.model3d);
      } else if (page === 'bgm') {
        const asset = requestedAsset ? (project.assets || []).find((a) => a.name === requestedAsset) : null;
        if (asset?.bgm) editor.load({ ...asset.bgm, sourceAssetName: asset.name });
        else if (project.bgm) editor.load(project.bgm);
      }
      setSaveStatus(t('自動保存', 'Saved automatically'));
    } else {
      setSaveStatus(t('自動保存', 'Saved automatically'));
    }
    if (editor && typeof editor.onShow === 'function') {
      requestAnimationFrame(() => editor.onShow());
    }
  })();
}
