/* Multi-track BGM sequencer model and PicoRubitto 8-bit mono WAV encoder. */
(function (root) {
  'use strict';

  const INSTRUMENTS = Object.freeze([
    { id: 'piano',    ja: 'ピアノ',       en: 'Piano' },
    { id: 'epiano',   ja: 'エレピ',       en: 'Electric Piano' },
    { id: 'organ',    ja: 'オルガン',     en: 'Organ' },
    { id: 'pulse50',  ja: '矩形波 50%',   en: 'Square 50%' },
    { id: 'pulse25',  ja: '矩形波 25%',   en: 'Pulse 25%' },
    { id: 'pulse12',  ja: '矩形波 12.5%', en: 'Pulse 12.5%' },
    { id: 'triangle', ja: '三角波',       en: 'Triangle' },
    { id: 'sawtooth', ja: 'ノコギリ波',   en: 'Sawtooth' },
    { id: 'bass',     ja: 'ベース',       en: 'Synth Bass' },
    { id: 'strings',  ja: 'ストリングス', en: 'Strings' },
    { id: 'brass',    ja: 'ブラス',       en: 'Brass' },
    { id: 'flute',    ja: 'フルート',     en: 'Flute' },
    { id: 'bell',     ja: 'ベル',         en: 'Bell' }
  ]);

  const INSTRUMENT_IDS = new Set(INSTRUMENTS.map((item) => item.id));

  const DRUM_ROWS = Object.freeze([
    { row: 0, id: 'kick',    short: 'BD', ja: 'キック',     en: 'Kick' },
    { row: 1, id: 'snare',   short: 'SD', ja: 'スネア',     en: 'Snare' },
    { row: 2, id: 'chh',     short: 'CH', ja: 'クローズHH', en: 'Closed HH' },
    { row: 3, id: 'ohh',     short: 'OH', ja: 'オープンHH', en: 'Open HH' },
    { row: 4, id: 'clap',    short: 'CP', ja: 'クラップ',   en: 'Clap' },
    { row: 5, id: 'tom_low', short: 'LT', ja: 'ロータム',   en: 'Low Tom' },
    { row: 6, id: 'tom_hi',  short: 'HT', ja: 'ハイタム',   en: 'High Tom' },
    { row: 7, id: 'crash',   short: 'CR', ja: 'クラッシュ', en: 'Crash' }
  ]);

  const TRACK_COLORS = Object.freeze([
    '#cd654e', '#315c78', '#355438', '#805414',
    '#75446c', '#5b7a59', '#9b5946', '#4a6b8a'
  ]);

  const SAMPLE_RATES = Object.freeze([11025, 16000, 22050, 44100]);

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function cloneNotes(notes) {
    return notes.map((note) => ({ id: note.id, pitch: note.pitch, step: note.step, duration: note.duration }));
  }

  function cloneTrack(track) {
    return {
      id: track.id,
      name: track.name,
      type: track.type,
      instrument: track.instrument,
      volume: track.volume,
      muted: !!track.muted,
      solo: !!track.solo,
      color: track.color,
      notes: cloneNotes(track.notes)
    };
  }

  class BgmModel {
    static MIN_BPM = 40;
    static MAX_BPM = 240;
    static MIN_BARS = 1;
    static MAX_BARS = 32;
    static STEPS_PER_BAR = 16;
    static MIN_PITCH = 36; // C2
    static MAX_PITCH = 84; // C6
    static MAX_MELODY_TRACKS = 8;
    static MAX_WAV_BYTES = 1024 * 1024;
    static MAX_HISTORY = 40;
    static INSTRUMENTS = INSTRUMENTS;
    static DRUM_ROWS = DRUM_ROWS;
    static TRACK_COLORS = TRACK_COLORS;
    static SAMPLE_RATES = SAMPLE_RATES;

    static midiToName(midi) {
      const note = NOTE_NAMES[((midi % 12) + 12) % 12];
      const octave = Math.floor(midi / 12) - 1;
      return `${note}${octave}`;
    }

    static isBlackKey(midi) {
      return [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
    }

    static midiToFreq(midi) {
      return 440 * Math.pow(2, (midi - 69) / 12);
    }

    static defaultTracks() {
      return [
        { id: 't1', name: 'Melody',  type: 'melody', instrument: 'piano',   volume: 0.80, muted: false, solo: false, color: TRACK_COLORS[0], notes: [] },
        { id: 't2', name: 'Harmony', type: 'melody', instrument: 'pulse25', volume: 0.65, muted: false, solo: false, color: TRACK_COLORS[1], notes: [] },
        { id: 't3', name: 'Bass',    type: 'melody', instrument: 'bass',    volume: 0.75, muted: false, solo: false, color: TRACK_COLORS[2], notes: [] },
        { id: 'drums', name: 'Drums', type: 'drums', instrument: 'drums',   volume: 0.85, muted: false, solo: false, color: '#75446c', notes: [] }
      ];
    }

    constructor(data = {}) {
      this.name = typeof data.name === 'string' && data.name.trim() ? data.name : 'bgm';
      this.bpm = this.normalizeBpm(data.bpm ?? 120);
      this.bars = this.normalizeBars(data.bars ?? 4);
      this.sampleRate = SAMPLE_RATES.includes(data.sampleRate) ? data.sampleRate : 16000;
      this.loopSeamless = data.loopSeamless !== false;
      this.nextNoteId = 1;
      this.nextTrackNumber = 1;
      this.tracks = this.normalizeTracks(data.tracks);
      const melodyIds = this.melodyTracks().map((track) => track.id);
      this.selectedTrackId = melodyIds.includes(data.selectedTrackId) ? data.selectedTrackId : melodyIds[0];
      this.undoStack = [];
      this.redoStack = [];
      this.batch = null;
    }

    normalizeBpm(value) {
      const n = Math.round(Number(value));
      if (!Number.isFinite(n)) return 120;
      return clamp(n, BgmModel.MIN_BPM, BgmModel.MAX_BPM);
    }

    normalizeBars(value) {
      const n = Math.round(Number(value));
      if (!Number.isFinite(n)) return 4;
      return clamp(n, BgmModel.MIN_BARS, BgmModel.MAX_BARS);
    }

    normalizeTracks(rawTracks) {
      const source = Array.isArray(rawTracks) && rawTracks.length ? rawTracks : BgmModel.defaultTracks();
      const total = this.bars * BgmModel.STEPS_PER_BAR;
      const melody = [];
      let drums = null;
      const usedIds = new Set();

      for (const raw of source) {
        if (!raw || typeof raw !== 'object') continue;
        if (raw.type === 'drums') {
          if (drums) continue;
          drums = {
            id: 'drums',
            name: 'Drums',
            type: 'drums',
            instrument: 'drums',
            volume: clamp(Number.isFinite(Number(raw.volume)) ? Number(raw.volume) : 0.85, 0, 1),
            muted: !!raw.muted,
            solo: !!raw.solo,
            color: '#75446c',
            notes: this.normalizeDrumNotes(raw.notes, total)
          };
          continue;
        }
        if (melody.length >= BgmModel.MAX_MELODY_TRACKS) continue;
        let id = typeof raw.id === 'string' && raw.id && !usedIds.has(raw.id) && raw.id !== 'drums'
          ? raw.id : `t${this.nextTrackNumber++}`;
        usedIds.add(id);
        const match = /^t(\d+)$/.exec(id);
        if (match) this.nextTrackNumber = Math.max(this.nextTrackNumber, Number(match[1]) + 1);
        const color = typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)
          ? raw.color : TRACK_COLORS[melody.length % TRACK_COLORS.length];
        melody.push({
          id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 24) : `Track ${melody.length + 1}`,
          type: 'melody',
          instrument: INSTRUMENT_IDS.has(raw.instrument) ? raw.instrument : 'piano',
          volume: clamp(Number.isFinite(Number(raw.volume)) ? Number(raw.volume) : 0.75, 0, 1),
          muted: !!raw.muted,
          solo: !!raw.solo,
          color,
          notes: this.normalizeMelodyNotes(raw.notes, total)
        });
      }

      if (!melody.length) {
        return BgmModel.defaultTracks();
      }
      if (!drums) {
        drums = { id: 'drums', name: 'Drums', type: 'drums', instrument: 'drums', volume: 0.85, muted: false, solo: false, color: '#75446c', notes: [] };
      }
      return [...melody, drums];
    }

    normalizeMelodyNotes(rawNotes, totalSteps) {
      if (!Array.isArray(rawNotes)) return [];
      const out = [];
      for (const item of rawNotes) {
        if (!item || typeof item !== 'object') continue;
        const pitch = Math.round(Number(item.pitch));
        const step = Math.round(Number(item.step));
        const duration = Math.round(Number(item.duration));
        if (!Number.isFinite(pitch) || !Number.isFinite(step) || !Number.isFinite(duration)) continue;
        if (pitch < BgmModel.MIN_PITCH || pitch > BgmModel.MAX_PITCH) continue;
        if (step < 0 || step >= totalSteps || duration < 1) continue;
        out.push({
          id: this.nextNoteId++,
          pitch,
          step,
          duration: clamp(duration, 1, totalSteps - step)
        });
      }
      return out;
    }

    normalizeDrumNotes(rawNotes, totalSteps) {
      if (!Array.isArray(rawNotes)) return [];
      const seen = new Set();
      const out = [];
      for (const item of rawNotes) {
        if (!item || typeof item !== 'object') continue;
        const row = Math.round(Number(item.pitch));
        const step = Math.round(Number(item.step));
        if (!Number.isFinite(row) || !Number.isFinite(step)) continue;
        if (row < 0 || row >= DRUM_ROWS.length || step < 0 || step >= totalSteps) continue;
        const key = `${row}:${step}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ id: this.nextNoteId++, pitch: row, step, duration: 1 });
      }
      return out;
    }

    totalSteps() { return this.bars * BgmModel.STEPS_PER_BAR; }
    stepDurationSec() { return 60 / this.bpm / 4; }
    durationSeconds() { return this.totalSteps() * this.stepDurationSec(); }
    estimatedWavBytes() { return 44 + Math.max(1, Math.round(this.durationSeconds() * this.sampleRate)); }
    fitsBgmLimit() { return this.estimatedWavBytes() <= BgmModel.MAX_WAV_BYTES; }

    melodyTracks() { return this.tracks.filter((track) => track.type === 'melody'); }
    drumTrack() { return this.tracks.find((track) => track.type === 'drums'); }
    trackById(id) { return this.tracks.find((track) => track.id === id) || null; }
    selectedTrack() { return this.trackById(this.selectedTrackId) || this.melodyTracks()[0]; }

    hasAnySolo() { return this.tracks.some((track) => track.solo); }
    isTrackAudible(track) {
      if (!track) return false;
      if (this.hasAnySolo()) return !!track.solo;
      return !track.muted;
    }

    snapshot() {
      return {
        bpm: this.bpm,
        bars: this.bars,
        sampleRate: this.sampleRate,
        loopSeamless: this.loopSeamless,
        selectedTrackId: this.selectedTrackId,
        tracks: this.tracks.map(cloneTrack)
      };
    }

    restore(snap) {
      this.bpm = snap.bpm;
      this.bars = snap.bars;
      this.sampleRate = snap.sampleRate;
      this.loopSeamless = snap.loopSeamless;
      this.selectedTrackId = snap.selectedTrackId;
      this.tracks = snap.tracks.map(cloneTrack);
      let maxId = 0;
      for (const track of this.tracks) {
        for (const note of track.notes) if (note.id > maxId) maxId = note.id;
      }
      this.nextNoteId = Math.max(this.nextNoteId, maxId + 1);
    }

    serialize() {
      return {
        version: 1,
        name: this.name,
        ...this.snapshot()
      };
    }

    remember(before) {
      this.undoStack.push(before);
      this.redoStack = [];
      while (this.undoStack.length > BgmModel.MAX_HISTORY) this.undoStack.shift();
    }

    beginBatch() {
      this.endBatch();
      this.batch = { before: this.snapshot(), changed: false };
    }

    endBatch() {
      if (!this.batch) return false;
      const changed = this.batch.changed;
      if (changed) this.remember(this.batch.before);
      this.batch = null;
      return changed;
    }

    mutate(fn) {
      if (this.batch) {
        const result = fn();
        if (result !== false) this.batch.changed = true;
        return result;
      }
      const before = this.snapshot();
      const result = fn();
      if (result !== false) this.remember(before);
      return result;
    }

    undo() {
      this.endBatch();
      if (!this.undoStack.length) return false;
      this.redoStack.push(this.snapshot());
      this.restore(this.undoStack.pop());
      return true;
    }

    redo() {
      this.endBatch();
      if (!this.redoStack.length) return false;
      this.undoStack.push(this.snapshot());
      this.restore(this.redoStack.pop());
      return true;
    }

    setBpm(bpm) {
      const next = this.normalizeBpm(bpm);
      if (next === this.bpm) return false;
      return this.mutate(() => { this.bpm = next; return true; });
    }

    setBars(bars) {
      const next = this.normalizeBars(bars);
      if (next === this.bars) return false;
      return this.mutate(() => {
        this.bars = next;
        const limit = this.totalSteps();
        for (const track of this.tracks) {
          track.notes = track.notes
            .filter((note) => note.step < limit)
            .map((note) => ({ ...note, duration: Math.min(note.duration, limit - note.step) }));
        }
        return true;
      });
    }

    setSampleRate(rate) {
      const next = Number(rate);
      if (!SAMPLE_RATES.includes(next) || next === this.sampleRate) return false;
      return this.mutate(() => { this.sampleRate = next; return true; });
    }

    setLoopSeamless(enabled) {
      const next = !!enabled;
      if (next === this.loopSeamless) return false;
      return this.mutate(() => { this.loopSeamless = next; return true; });
    }

    selectTrack(id) {
      const track = this.trackById(id);
      if (!track || track.type !== 'melody') return false;
      this.selectedTrackId = track.id;
      return true;
    }

    addMelodyTrack(instrument = 'pulse50', name = null) {
      const melody = this.melodyTracks();
      if (melody.length >= BgmModel.MAX_MELODY_TRACKS) return null;
      return this.mutate(() => {
        const id = `t${this.nextTrackNumber++}`;
        const usedColors = new Set(melody.map((t) => t.color));
        const color = TRACK_COLORS.find((c) => !usedColors.has(c)) || TRACK_COLORS[melody.length % TRACK_COLORS.length];
        const track = {
          id,
          name: (name && name.trim()) ? name.trim().slice(0, 24) : `Track ${melody.length + 1}`,
          type: 'melody',
          instrument: INSTRUMENT_IDS.has(instrument) ? instrument : 'pulse50',
          volume: 0.75,
          muted: false,
          solo: false,
          color,
          notes: []
        };
        const drumIndex = this.tracks.findIndex((t) => t.type === 'drums');
        if (drumIndex >= 0) this.tracks.splice(drumIndex, 0, track);
        else this.tracks.push(track);
        this.selectedTrackId = track.id;
        return track;
      });
    }

    removeMelodyTrack(id) {
      const melody = this.melodyTracks();
      if (melody.length <= 1) return false;
      const index = this.tracks.findIndex((t) => t.id === id && t.type === 'melody');
      if (index < 0) return false;
      return this.mutate(() => {
        this.tracks.splice(index, 1);
        if (this.selectedTrackId === id) {
          this.selectedTrackId = this.melodyTracks()[0].id;
        }
        return true;
      });
    }

    updateTrack(id, patch) {
      const track = this.trackById(id);
      if (!track || !patch) return false;
      return this.mutate(() => {
        let changed = false;
        if (typeof patch.name === 'string' && track.type === 'melody') {
          const trimmed = patch.name.trim().slice(0, 24);
          if (trimmed && trimmed !== track.name) { track.name = trimmed; changed = true; }
        }
        if (typeof patch.instrument === 'string' && track.type === 'melody' && INSTRUMENT_IDS.has(patch.instrument) && patch.instrument !== track.instrument) {
          track.instrument = patch.instrument;
          changed = true;
        }
        if (patch.volume !== undefined) {
          const vol = Math.round(clamp(Number(patch.volume), 0, 1) * 100) / 100;
          if (Number.isFinite(vol) && vol !== track.volume) { track.volume = vol; changed = true; }
        }
        if (patch.muted !== undefined && !!patch.muted !== track.muted) {
          track.muted = !!patch.muted;
          if (track.muted) track.solo = false;
          changed = true;
        }
        if (patch.solo !== undefined && !!patch.solo !== track.solo) {
          track.solo = !!patch.solo;
          if (track.solo) track.muted = false;
          changed = true;
        }
        return changed;
      });
    }

    clearTrack(id) {
      const track = this.trackById(id);
      if (!track || !track.notes.length) return false;
      return this.mutate(() => { track.notes = []; return true; });
    }

    resolveSamePitchOverlaps(track, note) {
      const end = note.step + note.duration;
      const kept = [];
      for (const other of track.notes) {
        if (other.id === note.id || other.pitch !== note.pitch) {
          kept.push(other);
          continue;
        }
        const otherEnd = other.step + other.duration;
        if (otherEnd <= note.step || other.step >= end) {
          kept.push(other);
        } else if (other.step < note.step) {
          // Trim earlier overlapping note so it stops right where the new note starts.
          kept.push({ ...other, duration: note.step - other.step });
        }
        // Notes starting inside [note.step, end) are replaced by the new/moved note.
      }
      track.notes = kept;
    }

    addNote(trackId, pitch, step, duration = 2) {
      const track = this.trackById(trackId);
      if (!track || track.type !== 'melody') return null;
      const limit = this.totalSteps();
      const p = clamp(Math.round(pitch), BgmModel.MIN_PITCH, BgmModel.MAX_PITCH);
      const s = clamp(Math.round(step), 0, limit - 1);
      const d = clamp(Math.round(duration), 1, limit - s);
      return this.mutate(() => {
        const note = { id: this.nextNoteId++, pitch: p, step: s, duration: d };
        track.notes.push(note);
        this.resolveSamePitchOverlaps(track, note);
        return note;
      });
    }

    removeNote(trackId, noteId) {
      const track = this.trackById(trackId);
      if (!track) return false;
      const index = track.notes.findIndex((n) => n.id === noteId);
      if (index < 0) return false;
      return this.mutate(() => {
        track.notes.splice(index, 1);
        return true;
      });
    }

    moveNote(trackId, noteId, pitch, step) {
      const track = this.trackById(trackId);
      if (!track || track.type !== 'melody') return false;
      const note = track.notes.find((n) => n.id === noteId);
      if (!note) return false;
      const limit = this.totalSteps();
      const nextPitch = clamp(Math.round(pitch), BgmModel.MIN_PITCH, BgmModel.MAX_PITCH);
      const nextStep = clamp(Math.round(step), 0, Math.max(0, limit - note.duration));
      if (nextPitch === note.pitch && nextStep === note.step) return false;
      return this.mutate(() => {
        note.pitch = nextPitch;
        note.step = nextStep;
        this.resolveSamePitchOverlaps(track, note);
        return true;
      });
    }

    resizeNote(trackId, noteId, duration) {
      const track = this.trackById(trackId);
      if (!track || track.type !== 'melody') return false;
      const note = track.notes.find((n) => n.id === noteId);
      if (!note) return false;
      const limit = this.totalSteps();
      const nextDuration = clamp(Math.round(duration), 1, limit - note.step);
      if (nextDuration === note.duration) return false;
      return this.mutate(() => {
        note.duration = nextDuration;
        this.resolveSamePitchOverlaps(track, note);
        return true;
      });
    }

    findNoteAt(trackId, pitch, step) {
      const track = this.trackById(trackId);
      if (!track) return null;
      for (let i = track.notes.length - 1; i >= 0; i -= 1) {
        const note = track.notes[i];
        if (note.pitch === pitch && step >= note.step && step < note.step + note.duration) return note;
      }
      return null;
    }

    hasDrum(row, step) {
      const drums = this.drumTrack();
      if (!drums) return false;
      return drums.notes.some((note) => note.pitch === row && note.step === step);
    }

    setDrum(row, step, active) {
      const drums = this.drumTrack();
      if (!drums) return false;
      if (row < 0 || row >= DRUM_ROWS.length || step < 0 || step >= this.totalSteps()) return false;
      const index = drums.notes.findIndex((note) => note.pitch === row && note.step === step);
      if (active && index >= 0) return false;
      if (!active && index < 0) return false;
      return this.mutate(() => {
        if (active) drums.notes.push({ id: this.nextNoteId++, pitch: row, step, duration: 1 });
        else drums.notes.splice(index, 1);
        return true;
      });
    }

    toggleDrum(row, step) {
      return this.setDrum(row, step, !this.hasDrum(row, step));
    }

    /* Encode mono Float32Array samples (-1..1) into PicoRubitto 8-bit unsigned PCM WAV. */
    static encodeWav8BitMono(floatSamples, sampleRate, options = {}) {
      const rate = Math.round(Number(sampleRate));
      if (!Number.isInteger(rate) || rate < 1 || rate > 96000) {
        throw new Error('サンプルレートは96000Hz以下で指定してください');
      }
      if (!floatSamples || !floatSamples.length) {
        throw new Error('音声データが空です');
      }
      const loopSeamless = !!options.loopSeamless;
      const targetLength = Number.isInteger(options.loopSamples) && options.loopSamples > 0
        ? Math.min(options.loopSamples, floatSamples.length)
        : floatSamples.length;
      const totalBytes = 44 + targetLength;
      if (totalBytes > BgmModel.MAX_WAV_BYTES) {
        throw new Error('BGMのWAVサイズが1 MiBの上限を超えています');
      }

      const mixed = new Float32Array(targetLength);
      for (let i = 0; i < targetLength; i += 1) mixed[i] = floatSamples[i];

      if (loopSeamless && floatSamples.length > targetLength) {
        const tailLength = floatSamples.length - targetLength;
        for (let i = 0; i < tailLength; i += 1) {
          mixed[i % targetLength] += floatSamples[targetLength + i];
        }
      }

      // Gentle edge taper when non-seamless to prevent end clicks.
      if (!loopSeamless) {
        const fade = Math.min(Math.floor(rate * 0.004), Math.floor(targetLength / 4));
        for (let i = 0; i < fade; i += 1) {
          const g = i / fade;
          mixed[i] *= g;
          mixed[targetLength - 1 - i] *= g;
        }
      }

      // Peak protection with gentle limiting so loud chords never clip harshly.
      let peak = 0;
      for (let i = 0; i < targetLength; i += 1) {
        const abs = Math.abs(mixed[i]);
        if (abs > peak) peak = abs;
      }
      const scale = peak > 0.92 ? (0.92 / peak) : 1.0;

      const bytes = new Uint8Array(totalBytes);
      const view = new DataView(bytes.buffer);
      // RIFF header
      bytes.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
      view.setUint32(4, 36 + targetLength, true);
      bytes.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"
      // fmt chunk
      bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
      view.setUint32(16, 16, true); // PCM chunk size
      view.setUint16(20, 1, true);  // AudioFormat = 1 (PCM)
      view.setUint16(22, 1, true);  // NumChannels = 1 (Mono)
      view.setUint32(24, rate, true);
      view.setUint32(28, rate, true); // ByteRate = SampleRate * 1 * 1
      view.setUint16(32, 1, true);  // BlockAlign = 1
      view.setUint16(34, 8, true);  // BitsPerSample = 8
      // data chunk
      bytes.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
      view.setUint32(40, targetLength, true);

      // Deterministic lightweight PRNG for subtle TPDF dithering (reduces 8-bit quantization grit).
      const useDither = options.dither !== false;
      let rng = 0x12345678;
      const nextRand = () => {
        rng = (rng * 1664525 + 1013904223) >>> 0;
        return rng / 4294967296;
      };

      for (let i = 0; i < targetLength; i += 1) {
        let sample = mixed[i] * scale;
        if (sample > 1) sample = 1;
        else if (sample < -1) sample = -1;
        const dither = useDither ? ((nextRand() - nextRand()) / 255) : 0;
        const quantized = Math.round((sample + dither) * 127 + 128);
        bytes[44 + i] = quantized < 0 ? 0 : (quantized > 255 ? 255 : quantized);
      }

      return bytes;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = BgmModel;
  else root.BgmModel = BgmModel;
})(typeof window !== 'undefined' ? window : globalThis);
