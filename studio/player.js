(() => {
  'use strict';

  const t = (ja, en) => window.StudioI18n.t(ja, en);

  async function load(path) {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${path} (HTTP ${response.status})`);
    return response;
  }

  async function launch() {
    try {
      const [game, mrb] = await Promise.all([
        load('game.json').then(response => response.json()),
        load('game.mrb').then(response => response.arrayBuffer())
      ]);
      document.title = game.title;
      document.getElementById('game-title').textContent = game.title;
      window.GAME_ASSETS = game.assets;
      window.GAME_ASSET_BASE = 'assets/';
      window.GAME_SAVE_PREFIX = `picorubitto.web:${new URL('./', document.baseURI).pathname}:`;
      await window.GamingWeb.runGame('', mrb);
    } catch (error) {
      window.GameSystemScreen.error('LOAD');
      console.error(error);
    }
  }

  function watchGamepad(buttons, onChange) {
    const status = document.getElementById('pad-status');
    const bindings = [[0, buttons.A], [1, buttons.B], [4, buttons.L], [5, buttons.R],
      [8, buttons.SELECT], [9, buttons.START], [12, buttons.UP], [13, buttons.DOWN],
      [14, buttons.LEFT], [15, buttons.RIGHT]];
    let previous = 0;
    function update(mask) {
      if (mask === previous) return;
      previous = mask;
      onChange(mask);
    }
    function poll() {
      let pad;
      try {
        pad = Array.from(navigator.getGamepads()).find(p => p?.connected && p.mapping === 'standard');
      } catch {
        update(0);
        status.textContent = t('ゲームパッドは利用できません。', 'Gamepad unavailable.');
        return;
      }
      const message = pad ? t('接続済み', 'Connected') : t('標準ゲームパッドのボタンを押して接続', 'Press a button on a standard gamepad to connect');
      if (status.textContent !== message) status.textContent = message;
      let mask = 0;
      if (pad && document.hasFocus() && !document.hidden) {
        for (const [index, bit] of bindings) if (pad.buttons[index]?.pressed) mask |= bit;
        const [x, y] = pad.axes;
        if (x < -0.5) mask |= buttons.LEFT;
        if (x > 0.5) mask |= buttons.RIGHT;
        if (y < -0.5) mask |= buttons.UP;
        if (y > 0.5) mask |= buttons.DOWN;
      }
      update(mask);
      requestAnimationFrame(poll);
    }
    window.addEventListener('blur', () => update(0));
    document.addEventListener('visibilitychange', () => { if (document.hidden) update(0); });
    poll();
  }

  window.GamePlayer = { launch, watchGamepad };
})();
