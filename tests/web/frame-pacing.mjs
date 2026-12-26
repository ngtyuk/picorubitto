// Use the real WASM scheduler with a deterministic 60 Hz host clock.
// No game ROM, renderer or wall-clock timing is needed.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import createModule from '../../emulator/picoruby/picoruby.js';

globalThis.window = globalThis;
const adapter = await fs.readFile(new URL('../../emulator/game_adapter.rb', import.meta.url), 'utf8');
const tickUnit = 4;

async function runScenario({name, fps, work, expected, pauseAt = -1, refreshHz = 60}) {
  const refresh = 1000 / refreshHz;
  let now = 0;
  let cost = 0;
  let lastTick = 0;
  let done = false;
  let syncCalls = 0;
  let inputFrames = 0;
  let reset = false;
  const frames = [];
  const errors = [];
  const mod = await createModule({
    locateFile: () => 'http://127.0.0.1:8080/emulator/picoruby/picoruby.wasm',
    print: line => { if (line === '[FRAME] END') done = true; },
    printErr: line => errors.push(line)
  });
  globalThis.GameEmulator = {
    ready: Promise.resolve(true),
    resetTiming() { reset = true; },
    timeMillis() { return Math.floor(now + cost); },
    present() {
      assert.ok(reset, 'Game.init must reset the timing');
      // Model the time spent rendering before the Ruby task calls Game.tick.
      frames.push(now);
      cost = work(frames.length);
    },
    beginInputFrame() { inputFrames++; }
  };
  assert.equal(mod.ccall('picorb_init', 'number', [], []), 0);
  const source = adapter + `
    Game.init
    ${fps.map(([rate, count]) => `
      ${count}.times do
        Game::Display.present
        raise 'Game.tick must return nil' unless Game.tick(${rate}).nil?
      end
    `).join('\n')}
    puts '[FRAME] END'
  `;
  assert.equal(mod.ccall('picorb_create_task', 'number', ['string'], [source]), 0);

  // Mirror web/boot.js: synchronize immediately before sleep and advance
  // in 4 ms ticks at each rAF, including its bounded catch-up after a pause.
  function advance(hostTime, limit) {
    let ticks = 0;
    while (hostTime - lastTick >= tickUnit && ticks++ < limit) {
      mod._mrb_tick_wasm();
      lastTick += tickUnit;
    }
    if (hostTime - lastTick >= tickUnit) lastTick = hostTime;
  }
  mod.picorubySyncTick = () => {
    syncCalls++;
    advance(now + cost, Infinity);
  };
  let offset = 0;
  for (let frame = 0; frame < 1500 && !done && !errors.length; frame++) {
    if (frame === pauseAt) offset += 2000;
    now = frame * refresh + offset;
    cost = 0;
    advance(now, 10);
    for (let step = 0; step < 1000; step++) {
      const status = mod._mrb_run_step_status();
      assert.ok(status >= 0 && status !== 2, `${name}: VM failed: ${errors.join('\n')}`);
      if (status === 0) break;
      assert.ok(step < 999, `${name}: scheduler did not yield`);
    }
    // Allow the Game.init readiness promise to settle outside the VM.
    await Promise.resolve();
  }
  assert.ok(done && errors.length === 0, `${name}: ${errors.join('\n')}`);
  assert.equal(inputFrames, frames.length, `${name}: one input update per tick`);
  assert.ok(syncCalls >= frames.length, 'PicoRuby 4.1 sleep synchronization must be enabled');
  assert.equal(new Set(frames).size, frames.length, `${name}: multiple frames in one refresh`);
  let start = 0;
  for (let i = 0; i < fps.length; i++) {
    const [rate, count] = fps[i];
    const segment = frames.slice(start, start + count);
    const gaps = segment.slice(1).map((at, j) => at - segment[j]);
    const steady = gaps.filter(gap => gap < 1000);
    const average = steady.reduce((sum, gap) => sum + gap, 0) / steady.length;
    const actual = 1000 / average;
    assert.ok(Math.abs(actual - expected[i]) <= 1,
      `${name} @ ${rate}: expected ~${expected[i]} fps, got ${actual.toFixed(2)}`);
    assert.ok(Math.max(...steady) <= 1000 / expected[i] + refresh + 0.01,
      `${name} @ ${rate}: unexpected long frame gap`);
    start += count;
    console.log(`FRAME PACING PASS ${name} @ ${rate}: ${actual.toFixed(2)} fps`);
  }
}

await runScenario({name: '2 ms draw', fps: [[60, 180]], work: () => 2, expected: [60]});
await runScenario({name: '6 ms draw', fps: [[60, 180]], work: () => 6, expected: [60]});
await runScenario({name: 'variable draw', fps: [[60, 180], [30, 120], [60, 180]],
  work: frame => [0, 2, 6, 12][frame % 4], expected: [60, 30, 60]});
await runScenario({name: 'resume after pause', fps: [[60, 180]], work: () => 6,
  expected: [60], pauseAt: 60});
await runScenario({name: '120 Hz display', fps: [[60, 180], [30, 120]], work: () => 6,
  expected: [60, 30], refreshHz: 120});
