(() => {
  'use strict';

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

  window.GamePlayer = { launch };
})();
