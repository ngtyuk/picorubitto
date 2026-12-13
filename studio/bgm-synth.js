/* Web Audio multi-instrument & drum synthesizer shared by live playback and WAV export. */
(function (root) {
  'use strict';

  const contextResources = new WeakMap();

  function createPulseWave(ctx, duty) {
    const harmonics = 32;
    const real = new Float32Array(harmonics + 1);
    const imag = new Float32Array(harmonics + 1);
    for (let n = 1; n <= harmonics; n += 1) {
      imag[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
    }
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  function createOrganWave(ctx) {
    const real = new Float32Array(9);
    const imag = new Float32Array(9);
    // Drawbar-like harmonic weights: 1, 2, 3, 4, 6, 8
    imag[1] = 1.0;
    imag[2] = 0.7;
    imag[3] = 0.45;
    imag[4] = 0.35;
    imag[6] = 0.2;
    imag[8] = 0.12;
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  function createNoiseBuffer(ctx) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 1.0));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x51a7f31d;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 2147483648) - 1;
    }
    return buffer;
  }

  function getResources(ctx) {
    let res = contextResources.get(ctx);
    if (!res) {
      res = {
        pulse25: createPulseWave(ctx, 0.25),
        pulse12: createPulseWave(ctx, 0.125),
        organ: createOrganWave(ctx),
        noise: createNoiseBuffer(ctx)
      };
      contextResources.set(ctx, res);
    }
    return res;
  }

  function applyEnvelope(gainParam, start, duration, peak, { attack = 0.008, decay = 0.08, sustain = 0.7, release = 0.06 }) {
    const safePeak = Math.max(0.0001, peak);
    const susLevel = Math.max(0.0001, safePeak * sustain);
    const end = start + Math.max(0.02, duration);
    const attackEnd = start + Math.min(attack, duration * 0.5);
    const decayEnd = Math.min(end, attackEnd + decay);
    gainParam.setValueAtTime(0.0001, start);
    gainParam.linearRampToValueAtTime(safePeak, attackEnd);
    gainParam.exponentialRampToValueAtTime(susLevel, Math.max(attackEnd + 0.005, decayEnd));
    gainParam.setValueAtTime(susLevel, Math.max(decayEnd, end));
    gainParam.exponentialRampToValueAtTime(0.0001, end + release);
    return end + release + 0.015;
  }

  function scheduleMelodyNote(ctx, destination, instrument, freq, startTime, duration, volume = 0.75) {
    const res = getResources(ctx);
    const t0 = Math.max(0, startTime);
    const dur = Math.max(0.03, duration);
    const level = Math.max(0, Math.min(1, volume)) * 0.28;
    if (level <= 0.0001) return;

    const env = ctx.createGain();
    env.connect(destination);

    switch (instrument) {
      case 'pulse50':
      case 'pulse25':
      case 'pulse12':
      case 'triangle': {
        const osc = ctx.createOscillator();
        if (instrument === 'pulse50') osc.type = 'square';
        else if (instrument === 'triangle') osc.type = 'triangle';
        else if (instrument === 'pulse25') osc.setPeriodicWave(res.pulse25);
        else osc.setPeriodicWave(res.pulse12);
        osc.frequency.setValueAtTime(freq, t0);
        const gainScale = instrument === 'triangle' ? 1.35 : 0.78;
        const stopAt = applyEnvelope(env.gain, t0, dur, level * gainScale, {
          attack: 0.004, decay: 0.05, sustain: 0.85, release: 0.035
        });
        osc.connect(env);
        osc.start(t0);
        osc.stop(stopAt);
        return;
      }

      case 'sawtooth': {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, t0);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.42, freq * 6), t0);
        filter.Q.value = 1.2;
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 0.8, {
          attack: 0.006, decay: 0.08, sustain: 0.75, release: 0.05
        });
        osc.connect(filter);
        filter.connect(env);
        osc.start(t0);
        osc.stop(stopAt);
        return;
      }

      case 'organ': {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(res.organ);
        osc.frequency.setValueAtTime(freq, t0);
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 0.95, {
          attack: 0.008, decay: 0.03, sustain: 0.92, release: 0.04
        });
        osc.connect(env);
        osc.start(t0);
        osc.stop(stopAt);
        return;
      }

      case 'piano': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'triangle';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, t0);
        osc2.frequency.setValueAtTime(freq * 2, t0);
        const g1 = ctx.createGain();
        const g2 = ctx.createGain();
        g1.gain.value = 0.85;
        g2.gain.value = 0.22;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        const peakCutoff = Math.min(ctx.sampleRate * 0.44, freq * 8);
        const tailCutoff = Math.min(ctx.sampleRate * 0.4, freq * 2.2);
        filter.frequency.setValueAtTime(peakCutoff, t0);
        filter.frequency.exponentialRampToValueAtTime(Math.max(200, tailCutoff), t0 + Math.min(0.45, dur + 0.1));
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 1.15, {
          attack: 0.005, decay: 0.28, sustain: 0.35, release: 0.14
        });
        osc1.connect(g1);
        osc2.connect(g2);
        g1.connect(filter);
        g2.connect(filter);
        filter.connect(env);
        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(stopAt);
        osc2.stop(stopAt);
        return;
      }

      case 'epiano': {
        const carrier = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modGain = ctx.createGain();
        carrier.type = 'sine';
        mod.type = 'sine';
        carrier.frequency.setValueAtTime(freq, t0);
        mod.frequency.setValueAtTime(freq * 2, t0);
        modGain.gain.setValueAtTime(freq * 1.8, t0);
        modGain.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.12), t0 + Math.min(0.35, dur + 0.1));
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 1.1, {
          attack: 0.006, decay: 0.24, sustain: 0.45, release: 0.18
        });
        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(env);
        carrier.start(t0);
        mod.start(t0);
        carrier.stop(stopAt);
        mod.stop(stopAt);
        return;
      }

      case 'bass': {
        const osc = ctx.createOscillator();
        const sub = ctx.createOscillator();
        osc.type = 'sawtooth';
        sub.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        sub.frequency.setValueAtTime(freq * 0.5, t0);
        const subGain = ctx.createGain();
        subGain.gain.value = 0.55;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 3.2;
        filter.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, freq * 6.5), t0);
        filter.frequency.exponentialRampToValueAtTime(Math.max(120, freq * 1.8), t0 + Math.min(0.18, dur));
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 1.1, {
          attack: 0.005, decay: 0.12, sustain: 0.7, release: 0.05
        });
        osc.connect(filter);
        sub.connect(subGain);
        subGain.connect(filter);
        filter.connect(env);
        osc.start(t0);
        sub.start(t0);
        osc.stop(stopAt);
        sub.stop(stopAt);
        return;
      }

      case 'strings': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, t0);
        osc2.frequency.setValueAtTime(freq, t0);
        osc1.detune.value = -7;
        osc2.detune.value = 7;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.38, freq * 4.2), t0);
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 0.62, {
          attack: Math.min(0.09, dur * 0.45), decay: 0.12, sustain: 0.8, release: 0.22
        });
        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(env);
        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(stopAt);
        osc2.stop(stopAt);
        return;
      }

      case 'brass': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, t0);
        osc2.frequency.setValueAtTime(freq, t0);
        osc1.detune.value = -4;
        osc2.detune.value = 4;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 1.6;
        const lowCut = Math.max(180, freq * 1.4);
        const hiCut = Math.min(ctx.sampleRate * 0.42, freq * 6.5);
        filter.frequency.setValueAtTime(lowCut, t0);
        filter.frequency.linearRampToValueAtTime(hiCut, t0 + Math.min(0.07, dur * 0.4));
        filter.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 3.2), t0 + dur);
        const stopAt = applyEnvelope(env.gain, t0, dur, level * 0.72, {
          attack: 0.025, decay: 0.09, sustain: 0.78, release: 0.08
        });
        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(env);
        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(stopAt);
        osc2.stop(stopAt);
        return;
      }

      case 'flute': {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 5.4;
        lfoGain.gain.value = freq * 0.012;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);

        const breath = ctx.createBufferSource();
        breath.buffer = res.noise;
        breath.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.42, freq * 2.5), t0);
        bp.Q.value = 4;
        const breathGain = ctx.createGain();
        breathGain.gain.value = 0.07;

        const stopAt = applyEnvelope(env.gain, t0, dur, level * 1.15, {
          attack: 0.035, decay: 0.06, sustain: 0.85, release: 0.08
        });
        osc.connect(env);
        breath.connect(bp);
        bp.connect(breathGain);
        breathGain.connect(env);
        osc.start(t0);
        lfo.start(t0);
        breath.start(t0);
        osc.stop(stopAt);
        lfo.stop(stopAt);
        breath.stop(stopAt);
        return;
      }

      case 'bell':
      default: {
        const carrier = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modGain = ctx.createGain();
        carrier.type = 'sine';
        mod.type = 'sine';
        carrier.frequency.setValueAtTime(freq, t0);
        mod.frequency.setValueAtTime(freq * 3.5, t0);
        modGain.gain.setValueAtTime(freq * 2.4, t0);
        modGain.gain.exponentialRampToValueAtTime(1, t0 + Math.min(0.4, dur + 0.2));
        const stopAt = applyEnvelope(env.gain, t0, Math.max(dur, 0.15), level * 1.0, {
          attack: 0.003, decay: 0.35, sustain: 0.18, release: 0.32
        });
        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(env);
        carrier.start(t0);
        mod.start(t0);
        carrier.stop(stopAt);
        mod.stop(stopAt);
      }
    }
  }

  function scheduleDrumHit(ctx, destination, drumId, startTime, volume = 0.85) {
    const res = getResources(ctx);
    const t0 = Math.max(0, startTime);
    const level = Math.max(0, Math.min(1, volume)) * 0.45;
    if (level <= 0.0001) return;

    switch (drumId) {
      case 'kick': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, t0);
        osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.09);
        gain.gain.setValueAtTime(level * 1.35, t0);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
        osc.connect(gain);
        gain.connect(destination);
        osc.start(t0);
        osc.stop(t0 + 0.24);
        return;
      }

      case 'snare': {
        const noise = ctx.createBufferSource();
        noise.buffer = res.noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.42, 1900), t0);
        bp.Q.value = 0.9;
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(level * 0.95, t0);
        nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
        noise.connect(bp);
        bp.connect(nGain);
        nGain.connect(destination);
        noise.start(t0);
        noise.stop(t0 + 0.18);

        const body = ctx.createOscillator();
        const bGain = ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(210, t0);
        body.frequency.exponentialRampToValueAtTime(115, t0 + 0.07);
        bGain.gain.setValueAtTime(level * 0.75, t0);
        bGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
        body.connect(bGain);
        bGain.connect(destination);
        body.start(t0);
        body.stop(t0 + 0.12);
        return;
      }

      case 'chh':
      case 'ohh': {
        const open = drumId === 'ohh';
        const noise = ctx.createBufferSource();
        noise.buffer = res.noise;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.42, open ? 6200 : 7200), t0);
        const gain = ctx.createGain();
        const decay = open ? 0.26 : 0.05;
        gain.gain.setValueAtTime(level * (open ? 0.65 : 0.55), t0);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
        noise.connect(hp);
        hp.connect(gain);
        gain.connect(destination);
        noise.start(t0);
        noise.stop(t0 + decay + 0.02);
        return;
      }

      case 'clap': {
        [0, 0.012, 0.024].forEach((offset, idx) => {
          const noise = ctx.createBufferSource();
          noise.buffer = res.noise;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, 1300), t0 + offset);
          bp.Q.value = 1.4;
          const gain = ctx.createGain();
          const decay = idx === 2 ? 0.16 : 0.022;
          gain.gain.setValueAtTime(level * 0.75, t0 + offset);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + decay);
          noise.connect(bp);
          bp.connect(gain);
          gain.connect(destination);
          noise.start(t0 + offset);
          noise.stop(t0 + offset + decay + 0.01);
        });
        return;
      }

      case 'tom_low':
      case 'tom_hi': {
        const high = drumId === 'tom_hi';
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(high ? 215 : 130, t0);
        osc.frequency.exponentialRampToValueAtTime(high ? 115 : 64, t0 + 0.14);
        gain.gain.setValueAtTime(level * 1.0, t0);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
        osc.connect(gain);
        gain.connect(destination);
        osc.start(t0);
        osc.stop(t0 + 0.22);
        return;
      }

      case 'crash':
      default: {
        const noise = ctx.createBufferSource();
        noise.buffer = res.noise;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, 4800), t0);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(level * 0.75, t0);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
        noise.connect(hp);
        hp.connect(gain);
        gain.connect(destination);
        noise.start(t0);
        noise.stop(t0 + 0.68);
      }
    }
  }

  function resampleLinear(input, fromRate, toRate) {
    if (fromRate === toRate) return input;
    const ratio = fromRate / toRate;
    const outLength = Math.max(1, Math.round(input.length / ratio));
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i += 1) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = input[idx] || 0;
      const b = input[Math.min(input.length - 1, idx + 1)] || 0;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  async function renderToWav(model) {
    if (!model.fitsBgmLimit()) {
      throw new Error('BGMのWAVサイズが1 MiBの上限を超えています');
    }
    const targetRate = model.sampleRate;
    const stepSec = model.stepDurationSec();
    const songSec = model.durationSeconds();
    const tailSec = model.loopSeamless ? 1.0 : 0.05;
    const loopSamples = Math.max(1, Math.round(songSec * targetRate));
    const renderSec = songSec + tailSec;

    let renderRate = targetRate;
    let offline;
    try {
      offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(renderSec * renderRate)), renderRate);
    } catch (_) {
      renderRate = 44100;
      offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(renderSec * renderRate)), renderRate);
    }

    const master = offline.createGain();
    master.gain.value = 0.9;
    master.connect(offline.destination);

    for (const track of model.tracks) {
      if (!model.isTrackAudible(track) || !track.notes.length) continue;
      if (track.type === 'drums') {
        for (const note of track.notes) {
          const drum = BgmModel.DRUM_ROWS[note.pitch];
          if (!drum) continue;
          scheduleDrumHit(offline, master, drum.id, note.step * stepSec, track.volume);
        }
      } else {
        for (const note of track.notes) {
          const freq = BgmModel.midiToFreq(note.pitch);
          scheduleMelodyNote(offline, master, track.instrument, freq, note.step * stepSec, note.duration * stepSec, track.volume);
        }
      }
    }

    const rendered = await offline.startRendering();
    let samples = rendered.getChannelData(0);
    if (renderRate !== targetRate) {
      samples = resampleLinear(samples, renderRate, targetRate);
    }
    return BgmModel.encodeWav8BitMono(samples, targetRate, {
      loopSeamless: model.loopSeamless,
      loopSamples
    });
  }

  root.BgmSynth = {
    scheduleMelodyNote,
    scheduleDrumHit,
    renderToWav
  };
})(typeof window !== 'undefined' ? window : globalThis);
