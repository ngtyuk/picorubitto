'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '../..', name), 'utf8');

test('web ZIP has a self-contained player, runtime and data-only project metadata', async t => {
  const { playerEntries } = await import('../../studio/web-export.js');
  const base = 'https://example.test/tools/studio/';
  t.after(() => { delete global.window; });
  global.window = { GamingWeb: { resource: url => new URL(url, base).href } };
  const packaged = read('tools/build/package_studio.rb');
  t.mock.method(global, 'fetch', async url => {
    assert.ok(url.startsWith('https://example.test/tools/'));
    const name = url.slice('https://example.test/tools/'.length);
    assert.ok(packaged.split(/\s+/).includes(name), name);
    return new Response(name === 'studio/player.html' ? read(name) : name);
  });
  const game = { title: 'テスト </title>', assets: ['a.raw', 'sound.wav', 'font.pbf'] };
  const entries = await playerEntries(game.title, game.assets);
  const files = new Map(entries.map(({ name, bytes }) => [name, new TextDecoder().decode(bytes)]));
  assert.equal(files.size, entries.length);
  assert.deepEqual(JSON.parse(files.get('game.json')), game);
  assert.ok(!files.get('index.html').includes(game.title));
  for (const [, file] of files.get('index.html').matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(files.has(file), file);
  for (const file of ['emulator/picoruby/picoruby.wasm', 'emulator/renderer3d.js', 'emulator/game_adapter.rb', 'studio/player.js', 'web/gamepad.js', 'LICENSE']) assert.ok(files.has(file), file);
  assert.ok(!entries.some(({ name }) => /main\.rb|mrbc|studio-bridge|compiler-worker/.test(name)));
  global.fetch.mock.mockImplementation(async () => new Response('missing', { status: 404 }));
  await assert.rejects(playerEntries('Game', []), /404/);
});

function player(page = 'player', storage = new Map()) {
  const listeners = {}, pads = [];
  const element = { getContext: () => ({}), classList: { toggle() {} }, addEventListener() {} };
  const window = {
    StudioI18n: { t: (ja, en) => en },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); }
  };
  const sandbox = {
    window, performance, atob, URL, navigator: { getGamepads: () => pads },
    document: {
      body: { dataset: { page } }, baseURI: 'https://example.test/game/index.html',
      getElementById: () => element, querySelectorAll: () => [], addEventListener() {}, hasFocus: () => true
    },
    requestAnimationFrame(fn) { sandbox.poll = fn; }
  };
  vm.runInNewContext(read('web/gamepad.js'), sandbox);
  vm.runInNewContext(read('emulator/renderer3d.js'), sandbox);
  vm.runInNewContext(read('emulator/emulator.js'), sandbox);
  const emulator = window.GameEmulator;
  function frame() {
    sandbox.poll();
    emulator.beginInputFrame();
    return [emulator.inputState, emulator.inputJustPressed, emulator.inputJustReleased];
  }
  function event(name, key) {
    listeners[name].forEach(fn => fn({ key, target: {}, preventDefault() {} }));
  }
  const pad = { id: 'test pad', index: 1, mapping: 'standard', connected: true, buttons: [], axes: [0, 0] };
  pads.push(null, pad);
  return { pad, frame, event };
}

test('standard controller buttons, stick dead zone, diagonals and disconnection', () => {
  const { pad, frame } = player();
  for (const [button, bit] of [[0,16],[1,32],[4,64],[5,128],[8,512],[9,256],[12,1],[13,2],[14,4],[15,8]]) {
    pad.buttons[button] = { pressed: true };
    assert.deepEqual(frame(), [bit, bit, 0]);
    assert.deepEqual(frame(), [bit, 0, 0]);
    pad.buttons[button].pressed = false;
    assert.deepEqual(frame(), [0, 0, bit]);
  }
  pad.axes = [0.3, -0.1];
  assert.deepEqual(frame(), [0, 0, 0]);
  pad.axes = [-0.9, 0.8];
  assert.deepEqual(frame(), [6, 6, 0]);
  pad.connected = false;
  assert.deepEqual(frame(), [0, 0, 6]);
});

test('keyboard and gamepad share held buttons without false edges or lost taps', () => {
  const { pad, frame, event } = player();
  event('keydown', 'z');
  assert.deepEqual(frame(), [16, 16, 0]);
  pad.buttons[0] = { pressed: true };
  assert.deepEqual(frame(), [16, 0, 0]);
  event('keyup', 'z');
  assert.deepEqual(frame(), [16, 0, 0]);
  pad.connected = false;
  assert.deepEqual(frame(), [0, 0, 16]);
  event('keydown', 'x');
  event('keyup', 'x');
  assert.deepEqual(frame(), [0, 32, 32]);
  event('keydown', 'ArrowUp');
  event('blur');
  assert.deepEqual(frame(), [0, 1, 1]);
});

test('standalone emulator and exported games load their own controller mappings', () => {
  const storage = new Map([
    ['picorubitto.gamepad:["emulator","standard","test pad"]', JSON.stringify({ A: ['b6'], UP: ['a2+'] })],
    ['picorubitto.gamepad:["/game/","standard","test pad"]', JSON.stringify({ B: ['b6'] })]
  ]);
  const local = player('local', storage);
  local.pad.buttons[6] = { pressed: true };
  local.pad.axes[2] = 0.9;
  assert.deepEqual(local.frame(), [17, 17, 0]);
  local.pad.buttons[6].pressed = false;
  local.pad.buttons[0] = { pressed: true };
  local.pad.axes[2] = 0;
  assert.deepEqual(local.frame(), [0, 0, 17]);
  const exported = player('player', storage);
  exported.pad.buttons[6] = { pressed: true };
  assert.deepEqual(exported.frame(), [32, 32, 0]);
});
