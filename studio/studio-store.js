/* Shared IndexedDB project store with atomic read-modify-write and BroadcastChannel sync. */
(function (root) {
  'use strict';

  const DB_NAME = 'pico-ruby-gaming-studio';
  const STORE_NAME = 'projects';
  const PROJECT_ID = 'current';
  const CHANNEL_NAME = 'picorubitto-studio-sync';

  const DEFAULT_SOURCE = [
    "require 'game'", '', 'Game.init', '', 'loop do',
    '  Game::Display.clear(0x0000)',
    "  Game::Display.text(88, 110, 'Hello, world!', 0xffff)",
    '  Game::Display.present', '  Game.tick(30)', 'end', ''
  ].join('\n');

  const tabId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  let dbPromise = null;
  let writeQueue = Promise.resolve();

  function openDb() {
    if (dbPromise) return dbPromise;
    if (!('indexedDB' in root)) return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  function defaultProject() {
    return {
      id: PROJECT_ID,
      projectName: 'my-game',
      source: DEFAULT_SOURCE,
      assets: [],
      pixelArt: null,
      model3d: null,
      bgm: null
    };
  }

  async function load() {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(PROJECT_ID);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  /* Atomically read -> mutate -> write inside a single IndexedDB readwrite transaction. */
  function update(mutator, reason = 'update') {
    const task = writeQueue.then(async () => {
      const db = await openDb();
      if (!db) return { ok: false, project: null };
      return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        let updatedProject = null;
        const getReq = store.get(PROJECT_ID);
        getReq.onsuccess = () => {
          const base = getReq.result ? { ...defaultProject(), ...getReq.result } : defaultProject();
          if (!Array.isArray(base.assets)) base.assets = [];
          try {
            const result = mutator(base);
            updatedProject = (result && typeof result === 'object') ? result : base;
            updatedProject.id = PROJECT_ID;
            store.put(updatedProject);
          } catch (error) {
            try { tx.abort(); } catch (_) {}
            resolve({ ok: false, error, project: null });
          }
        };
        tx.oncomplete = () => {
          if (channel) {
            try { channel.postMessage({ sender: tabId, reason, at: Date.now() }); } catch (_) {}
          }
          resolve({ ok: true, project: updatedProject });
        };
        tx.onerror = tx.onabort = () => resolve({ ok: false, project: null });
      });
    });
    writeQueue = task.catch(() => {});
    return task;
  }

  function subscribe(listener) {
    if (!channel) return () => {};
    const handler = (event) => {
      const msg = event.data || {};
      if (msg.sender === tabId) return;
      listener(msg);
    };
    channel.addEventListener('message', handler);
    return () => channel.removeEventListener('message', handler);
  }

  function safeAssetName(name) {
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes('..');
  }

  root.StudioStore = {
    DEFAULT_SOURCE,
    openDb,
    defaultProject,
    load,
    update,
    subscribe,
    safeAssetName,

    async saveDraft(field, data) {
      const res = await update((project) => {
        project[field] = data;
      }, `draft:${field}`);
      return res.ok;
    },

    async upsertAsset(entry, checkConflict) {
      const res = await update((project) => {
        const existing = project.assets.find((a) => a.name === entry.name);
        if (checkConflict) checkConflict(existing || null);
        const stored = {
          name: entry.name,
          sourceName: entry.sourceName || entry.name,
          type: entry.type || 'application/octet-stream',
          bytes: entry.bytes instanceof Uint8Array ? entry.bytes.slice().buffer : entry.bytes,
          pixelArt: entry.pixelArt || undefined,
          bgm: entry.bgm || undefined
        };
        const idx = project.assets.findIndex((a) => a.name === entry.name);
        if (idx >= 0) project.assets[idx] = stored;
        else project.assets.push(stored);
      }, 'assets');
      if (res.error) throw res.error;
      return res.ok;
    },

    async appendSource(code) {
      const res = await update((project) => {
        const src = project.source || '';
        const sep = src.length && !src.endsWith('\n\n') ? (src.endsWith('\n') ? '\n' : '\n\n') : '';
        project.source = `${src}${sep}${code}`;
      }, 'source');
      return res.ok;
    },

    async replaceSource(code) {
      const res = await update((project) => {
        project.source = code;
      }, 'source');
      return res.ok;
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
