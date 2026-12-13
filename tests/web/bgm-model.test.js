'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const BgmModel = require('../../studio/bgm-model.js');

test('default model initializes melody tracks and a dedicated drum lane', () => {
  const model = new BgmModel();
  assert.equal(model.bpm, 120);
  assert.equal(model.bars, 4);
  assert.equal(model.sampleRate, 16000);
  assert.equal(model.totalSteps(), 64);
  assert.equal(model.melodyTracks().length, 3);
  assert.equal(model.drumTrack().id, 'drums');
  assert(model.fitsBgmLimit());
});

test('melody notes handle overlap trimming, movement, resize, and batched undo/redo', () => {
  const model = new BgmModel();
  const track = model.selectedTrack();
  const n1 = model.addNote(track.id, 60, 0, 4);
  assert.equal(track.notes.length, 1);

  // Placing an overlapping note trims the earlier note on the same pitch.
  const n2 = model.addNote(track.id, 60, 2, 4);
  assert.equal(track.notes.length, 2);
  assert.equal(track.notes.find((n) => n.id === n1.id).duration, 2);
  assert.equal(track.notes.find((n) => n.id === n2.id).step, 2);

  // Batched move + resize collapses into a single undo entry.
  model.beginBatch();
  model.moveNote(track.id, n2.id, 64, 4);
  model.resizeNote(track.id, n2.id, 6);
  assert(model.endBatch());
  assert.equal(track.notes.find((n) => n.id === n2.id).pitch, 64);
  assert.equal(track.notes.find((n) => n.id === n2.id).duration, 6);

  assert(model.undo());
  assert.equal(model.selectedTrack().notes.find((n) => n.id === n2.id).pitch, 60);
  assert.equal(model.selectedTrack().notes.find((n) => n.id === n2.id).duration, 4);
  assert(model.redo());
  assert.equal(model.selectedTrack().notes.find((n) => n.id === n2.id).pitch, 64);
});

test('drum lane toggles hits independently and supports undo/redo', () => {
  const model = new BgmModel();
  assert(!model.hasDrum(0, 0));
  model.beginBatch();
  model.setDrum(0, 0, true);
  model.setDrum(0, 4, true);
  model.setDrum(1, 4, true);
  assert(model.endBatch());
  assert(model.hasDrum(0, 0));
  assert(model.hasDrum(0, 4));
  assert(model.hasDrum(1, 4));

  assert(model.undo());
  assert(!model.hasDrum(0, 0));
  assert(!model.hasDrum(1, 4));
  assert(model.redo());
  assert(model.hasDrum(1, 4));
});

test('track management enforces bounds and mute/solo audibility rules', () => {
  const model = new BgmModel();
  while (model.melodyTracks().length < BgmModel.MAX_MELODY_TRACKS) {
    assert(model.addMelodyTrack('strings'));
  }
  assert.equal(model.addMelodyTrack('flute'), null);

  const [t1, t2] = model.melodyTracks();
  const drums = model.drumTrack();
  assert(model.isTrackAudible(t1));
  assert(model.isTrackAudible(drums));

  model.updateTrack(t1.id, { muted: true });
  assert(!model.isTrackAudible(t1));
  assert(model.isTrackAudible(t2));

  model.updateTrack(drums.id, { solo: true });
  assert(!model.isTrackAudible(t2));
  assert(model.isTrackAudible(drums));

  // Cannot remove the last remaining melody track.
  while (model.melodyTracks().length > 1) {
    assert(model.removeMelodyTrack(model.melodyTracks()[0].id));
  }
  assert(!model.removeMelodyTrack(model.melodyTracks()[0].id));
});

test('reducing bar count clips out-of-range notes and serialization round-trips', () => {
  const model = new BgmModel({ bars: 4, bpm: 140, sampleRate: 22050 });
  const track = model.selectedTrack();
  model.addNote(track.id, 67, 28, 8); // spans steps 28..36
  model.addNote(track.id, 72, 48, 4); // beyond bar 2
  model.setDrum(0, 35, true);
  model.setBars(2); // 32 steps
  assert.equal(model.selectedTrack().notes.length, 1);
  assert.equal(model.selectedTrack().notes[0].duration, 4);
  assert(!model.hasDrum(0, 35));

  const restored = new BgmModel(structuredClone(model.serialize()));
  assert.equal(restored.bpm, 140);
  assert.equal(restored.bars, 2);
  assert.equal(restored.sampleRate, 22050);
  assert.equal(restored.selectedTrack().notes.length, 1);
  assert.equal(restored.selectedTrack().notes[0].pitch, 67);
});

test('encodeWav8BitMono outputs valid PicoRubitto 8-bit unsigned mono PCM WAV', () => {
  const rate = 16000;
  const samples = new Float32Array(200);
  samples[0] = 0;
  samples[10] = 0.5;
  samples[20] = -0.5;
  const wav = BgmModel.encodeWav8BitMono(samples, rate, { loopSeamless: false, dither: false });
  assert.equal(wav.length, 44 + 200);
  const view = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(view.getUint32(4, true), 36 + 200);
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.equal(String.fromCharCode(...wav.slice(12, 16)), 'fmt ');
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);    // PCM
  assert.equal(view.getUint16(22, true), 1);    // Mono
  assert.equal(view.getUint32(24, true), rate); // SampleRate
  assert.equal(view.getUint32(28, true), rate); // ByteRate
  assert.equal(view.getUint16(32, true), 1);    // BlockAlign
  assert.equal(view.getUint16(34, true), 8);    // BitsPerSample
  assert.equal(String.fromCharCode(...wav.slice(36, 40)), 'data');
  assert.equal(view.getUint32(40, true), 200);
  assert.equal(wav[44 + 0], 128);
});

test('encodeWav8BitMono wraps release tail on seamless loop and enforces 1 MiB limit', () => {
  const samples = new Float32Array(12);
  samples[0] = 0.2;
  samples[10] = 0.3; // tail sample wrapping onto index 0
  const wav = BgmModel.encodeWav8BitMono(samples, 16000, { loopSeamless: true, loopSamples: 10, dither: false });
  assert.equal(wav.length, 44 + 10);
  assert.equal(wav[44 + 0], Math.round(0.5 * 127 + 128));

  const tooBig = new Float32Array(BgmModel.MAX_WAV_BYTES);
  assert.throws(() => BgmModel.encodeWav8BitMono(tooBig, 44100));
  assert.throws(() => BgmModel.encodeWav8BitMono(new Float32Array(10), 100000));
});
