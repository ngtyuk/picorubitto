(() => {
  'use strict';

  const t = (ja, en) => window.StudioI18n?.t(ja, en) ?? ja;
  const defaults = {
    UP: ['b12', 'a1-'], DOWN: ['b13', 'a1+'], LEFT: ['b14', 'a0-'], RIGHT: ['b15', 'a0+'],
    A: ['b0'], B: ['b1'], L: ['b4'], R: ['b5'], SELECT: ['b8'], START: ['b9']
  };
  const actions = Object.keys(defaults);
  const listeners = new Set();
  const blocked = new Set();
  let currentActions = [];
  let previousInputs = new Set();
  let padKey = null;
  let storageKey;
  let mapping = {};
  let standard = false;
  let waiting = null;
  let started = false;
  let dialog, rows, connection, feedback, reset;

  function update(next) {
    if (next.length === currentActions.length && next.every((action, index) => action === currentActions[index])) return;
    currentActions = next;
    for (const listener of listeners) listener(next);
  }

  function readMapping() {
    const fallback = standard ? defaults : {};
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey));
      return Object.fromEntries(actions.map(action => {
        const inputs = saved?.[action];
        return [action, Array.isArray(inputs) && inputs.every(input => typeof input === 'string' && /^(b\d+|a\d+[+-])$/.test(input))
          ? inputs : fallback[action] || []];
      }));
    } catch {
      return fallback;
    }
  }

  function inputLabel(input) {
    const number = parseInt(input.slice(1), 10) + 1;
    if (input.startsWith('b')) {
      const dpad = standard && { b12: '↑', b13: '↓', b14: '←', b15: '→' }[input];
      return dpad ? t(`十字キー ${dpad}`, `D-pad ${dpad}`) : t(`ボタン ${number}`, `Button ${number}`);
    }
    return t(`軸 ${number}`, `Axis ${number}`) + ' ' + input.at(-1);
  }

  function render(message = '') {
    if (!dialog) return;
    for (const row of rows) {
      const action = row.dataset.padAction;
      row.setAttribute('aria-pressed', String(action === waiting));
      row.setAttribute('aria-disabled', String(!padKey));
      row.lastElementChild.textContent = mapping[action]?.map(inputLabel).join(' / ') || '—';
    }
    reset.setAttribute('aria-disabled', String(!padKey));
    feedback.textContent = message;
  }

  function save(next) {
    mapping = next;
    waiting = null;
    try {
      if (next === defaults || !Object.keys(next).length) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, JSON.stringify(next));
      render(t('設定を保存しました。', 'Settings saved.'));
    } catch {
      render(t('このページで設定を適用しました。ブラウザには保存できませんでした。', 'Settings applied for this page. Browser storage was unavailable.'));
    }
  }

  function bind(input) {
    const next = Object.fromEntries(actions.map(action => [
      action, action === waiting ? [input] : (mapping[action] || []).filter(binding => binding !== input)
    ]));
    save(next);
  }

  function poll() {
    requestAnimationFrame(poll);
    let pad;
    let available = true;
    try {
      pad = Array.from(navigator.getGamepads()).find(candidate => candidate?.connected);
    } catch {
      available = false;
    }
    if (connection) {
      const message = pad ? t('コントローラー接続済み', 'Controller connected') : available
        ? t('コントローラーのボタンを押して接続してください。', 'Press a controller button to connect.')
        : t('このページではコントローラーを利用できません。', 'Controllers are unavailable on this page.');
      if (connection.textContent !== message) connection.textContent = message;
    }
    const nextPad = pad ? JSON.stringify([pad.index, pad.mapping, pad.id]) : null;
    const changed = nextPad !== padKey;
    if (changed) {
      padKey = nextPad;
      standard = pad?.mapping === 'standard';
      const page = document.body.dataset.page;
      const scope = page === 'player' ? new URL('./', document.baseURI).pathname : page === 'studio' ? 'studio' : 'emulator';
      storageKey = pad ? `picorubitto.gamepad:${JSON.stringify([scope, pad.mapping, pad.id])}` : null;
      mapping = pad ? readMapping() : {};
      waiting = null;
      blocked.clear();
      render();
    }
    if (!pad || !document.hasFocus() || document.hidden) {
      previousInputs.clear();
      update([]);
      return;
    }

    const inputs = new Set();
    pad.buttons.forEach((button, index) => { if (button?.pressed) inputs.add(`b${index}`); });
    pad.axes.forEach((value, index) => {
      if (Math.abs(value) > 0.5) inputs.add(`a${index}${value < 0 ? '-' : '+'}`);
    });
    if (dialog?.open) {
      for (const input of inputs) blocked.add(input);
      if (waiting) {
        const input = [...inputs].find(candidate => !previousInputs.has(candidate));
        if (input) bind(input);
      }
      update([]);
    } else {
      update(actions.filter(action => mapping[action]?.some(input => inputs.has(input) && !blocked.has(input))));
    }
    for (const input of blocked) if (!inputs.has(input)) blocked.delete(input);
    previousInputs = inputs;
  }

  function start() {
    if (started) return;
    started = true;
    function clear() {
      if (waiting) { waiting = null; render(); }
      update([]);
    }
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
    window.addEventListener('storage', event => {
      if (!storageKey || (event.key !== null && event.key !== storageKey)) return;
      mapping = readMapping();
      render();
    });
    poll();
  }

  function setup() {
    dialog = document.getElementById('gamepad-dialog');
    if (!dialog) return;
    rows = dialog.querySelectorAll('[data-pad-action]');
    connection = document.getElementById('gamepad-connection');
    feedback = document.getElementById('gamepad-feedback');
    reset = document.getElementById('reset-gamepad-config');
    document.getElementById('open-gamepad-config').addEventListener('click', () => {
      waiting = null;
      render();
      dialog.showModal();
      for (const input of previousInputs) blocked.add(input);
      update([]);
      window.dispatchEvent(new Event('gamepad-settings-open'));
    });
    document.getElementById('close-gamepad-config').addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => {
      if (!waiting) return;
      event.preventDefault();
      waiting = null;
      render(t('割り当てをキャンセルしました。', 'Assignment canceled.'));
    });
    for (const row of rows) {
      row.addEventListener('click', () => {
        if (!padKey) return;
        waiting = row.dataset.padAction;
        render(t('割り当てたいボタンを押すか、スティックを倒してください。', 'Press a button or move a stick to assign it.'));
      });
    }
    reset.addEventListener('click', () => { if (padKey) save(standard ? defaults : {}); });
    render();
    start();
  }

  function subscribe(listener) {
    start();
    listeners.add(listener);
    listener(currentActions);
    return () => listeners.delete(listener);
  }

  window.GamepadInput = { setup, subscribe };
})();
