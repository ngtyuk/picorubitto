(() => {
  'use strict';
  let pending;
  let running = false;
  let outputTimer;
  let outputLines = [];
  const activeUrls = [];
  function refreshKeys() {
    window.StudioKeys.reload();
    const help = document.getElementById('key-help');
    if (help) help.textContent = window.StudioKeys.actions.map((action) => `${action}: ${window.StudioKeys.display(action)}`).join(' · ');
  }
  function localizeStatus() {
    if (window.StudioI18n.language !== 'en') return;
    const statusTranslations = { '準備完了': 'Ready', '音声: 再生中': 'Audio: playing', '音声: 停止': 'Audio: stopped' };
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        const element = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
        if (element && statusTranslations[element.textContent]) element.textContent = statusTranslations[element.textContent];
      }
    });
    for (const id of ['runtime-status', 'audio-status']) {
      const element = document.getElementById(id);
      if (element) observer.observe(element, { childList: true, characterData: true, subtree: true });
    }
  }
  function send(type, payload = {}) {
    if (parent !== window) parent.postMessage({ type, ...payload }, location.origin);
  }
  function report(error) {
    flushOutput();
    send('studio-runtime-error', { message: error?.message || String(error) });
  }
  function flushOutput() {
    clearTimeout(outputTimer);
    outputTimer = null;
    if (!outputLines.length) return;
    send('studio-runtime-log', { messages: outputLines });
    outputLines = [];
  }
  window.RunnerBrowser = {
    ready() { localizeStatus(); refreshKeys(); send('studio-ready'); },
    watchGamepad(listener) {
      // The same-origin Studio owns polling and can mute input during capture.
      const unsubscribe = parent.GamepadInput?.subscribe(listener);
      window.addEventListener('pagehide', event => { if (!event.persisted) unsubscribe?.(); });
    },
    requestRun() { send('studio-request-run'); },
    gameOutput(message) {
      outputLines.push(message);
      if (!outputTimer) outputTimer = setTimeout(flushOutput, 0);
    },
    gameError(message) {
      flushOutput();
      send('studio-runtime-error', { message: message || window.StudioI18n.t('ゲームの実行中にエラーが発生しました。', 'An error occurred while running the game.') });
    },
    async launch() {
      const payload = pending;
      pending = null;
      if (!payload || running) return;
      running = true;
      window.GAME_ASSET_BASE = '../emulator/assets/';
      window.GAME_ASSET_URLS = Object.create(null);
      window.GAME_ASSETS = [];
      window.GAME_ROOT = 'studio';
      for (const asset of payload.assets || []) {
        const url = URL.createObjectURL(new Blob([asset.bytes], { type: asset.type || 'application/octet-stream' }));
        activeUrls.push(url);
        window.GAME_ASSETS.push(asset.name);
        window.GAME_ASSET_URLS[asset.name] = url;
      }
      const originalError = console.error.bind(console);
      console.error = (...args) => {
        originalError(...args);
        flushOutput();
        send('studio-runtime-error', { message: args.map(String).join(' ') });
      };
      try {
        await window.GamingWeb.runGame('', payload.mrb);
        send('studio-status', { message: window.StudioI18n.t('実行中', 'Running') });
      } catch (error) { window.GameSystemScreen.error('LOAD'); report(error); }
    }
  };
  window.addEventListener('message', (event) => {
    if (event.source !== parent || event.origin !== location.origin) return;
    const data = event.data || {};
    if (data.type === 'studio-run' && data.mrb && !running) {
      pending = data;
      window.GamingWeb.emit('runner-state', { running: true, title: data.projectName || window.StudioI18n.t('ゲーム', 'Game'), launch: true });
    }
    if (data.type === 'studio-key') window.dispatchEvent(new KeyboardEvent(data.action, { key: data.key, bubbles: true }));
    if (data.type === 'studio-keymap-changed') {
      window.dispatchEvent(new Event('blur'));
      refreshKeys();
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== window.StudioKeys.storageKey) return;
    window.dispatchEvent(new Event('blur'));
    refreshKeys();
  });
  window.addEventListener('pagehide', () => { flushOutput(); activeUrls.forEach((url) => URL.revokeObjectURL(url)); });
  window.addEventListener('error', (event) => report(event.error || event.message));
  window.addEventListener('unhandledrejection', (event) => report(event.reason));
})();
