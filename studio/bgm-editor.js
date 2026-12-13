/* Piano-roll and drum-lane interactive editor with Web Audio scheduler and WAV export. */
(function () {
  'use strict';

  const t = (ja, en) => window.StudioI18n.t(ja, en);

  const STEP_WIDTH = 24;
  const KEY_HEIGHT = 18;
  const KEY_WIDTH = 92;
  const DRUM_ROW_HEIGHT = 24;
  const RULER_HEIGHT = 24;
  const PITCH_COUNT = BgmModel.MAX_PITCH - BgmModel.MIN_PITCH + 1;

  function formatKiB(bytes) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }

  window.BgmEditor = class BgmEditor {
    constructor(root, { onChange, onApply, onClose }) {
      this.root = root;
      this.onChange = onChange;
      this.onApply = onApply;
      this.onClose = onClose;
      this.model = new BgmModel();
      this.sourceAssetName = null;
      this.snap = 2; // 1/8 note default
      this.ghostNotes = true;
      this.playing = false;
      this.busy = false;
      this.status = '';
      this.statusError = false;
      this.publishTimer = null;
      this.scrolledInitially = false;

      // Live audio playback state
      this.audioCtx = null;
      this.masterGain = null;
      this.schedulerTimer = null;
      this.rafId = null;
      this.playStartStep = 0;
      this.scheduledStep = 0;
      this.nextStepTime = 0;
      this.playheadStep = 0;
      this.playOriginTime = 0;
      this.playOriginStep = 0;
      this.activeKeyPitch = null;

      // Pointer drag states
      this.rollDrag = null;
      this.drumDrag = null;
      this.keyDrag = null;
      this.syncingScroll = false;

      this.$ = (id) => root.querySelector(`#bgm-${id}`);
      this.rulerCanvas = this.$('ruler-canvas');
      this.keysCanvas = this.$('keys-canvas');
      this.rollCanvas = this.$('roll-canvas');
      this.drumCanvas = this.$('drum-canvas');
      this.rulerSpacer = this.$('ruler-spacer');
      this.rollSpacer = this.$('roll-spacer');
      this.drumSpacer = this.$('drum-spacer');
      this.rulerPlayhead = this.$('ruler-playhead');
      this.rollPlayhead = this.$('roll-playhead');
      this.drumPlayhead = this.$('drum-playhead');
      this.rulerScroll = this.$('ruler-scroll');
      this.keysScroll = this.$('keys-scroll');
      this.rollScroll = this.$('roll-scroll');
      this.drumScroll = this.$('drum-scroll');
      this.scrollRenderRaf = null;

      this.installEvents();
      this.load(null);
    }

    isActive() { return !this.root.closest('[hidden]'); }

    wavName() {
      return this.model.name.trim().replace(/\.(wav|json)$/i, '') + '.wav';
    }

    validName() {
      const name = this.wavName();
      return /^[A-Za-z0-9][A-Za-z0-9._-]*\.wav$/.test(name) && !name.includes('..');
    }

    serialize() {
      return { ...this.model.serialize(), sourceAssetName: this.sourceAssetName };
    }

    load(data) {
      this.stop();
      this.rollDrag = null;
      this.drumDrag = null;
      try {
        this.model = new BgmModel(data || {});
        this.sourceAssetName = data?.sourceAssetName || null;
        this.playStartStep = 0;
        this.playheadStep = 0;
        this.message('');
      } catch (error) {
        this.model = new BgmModel();
        this.sourceAssetName = null;
        this.message(error.message, true);
      }
      this.syncInputs();
      this.render();
    }

    open(data) {
      if (data) this.load(data);
      this.render();
    }

    onShow() {
      this.syncInputs();
      this.render();
      if (!this.scrolledInitially) {
        // Center around C4..C5 (MIDI 60..72)
        const targetPitch = 74;
        const row = BgmModel.MAX_PITCH - targetPitch;
        this.rollScroll.scrollTop = Math.max(0, row * KEY_HEIGHT - 24);
        this.keysScroll.scrollTop = this.rollScroll.scrollTop;
        this.scrolledInitially = true;
      }
    }

    onHide() {
      this.stop();
      this.finishRollDrag();
      this.finishDrumDrag();
    }

    close() {
      this.onHide();
      if (this.onClose) this.onClose();
    }

    syncInputs() {
      const nameInput = this.$('name');
      const bpmInput = this.$('bpm');
      const barsInput = this.$('bars');
      if (nameInput) nameInput.value = this.model.name;
      if (bpmInput) bpmInput.value = String(this.model.bpm);
      if (barsInput) barsInput.value = String(this.model.bars);
    }

    message(text, error = false) {
      this.status = text || '';
      this.statusError = !!error;
      this.publish();
    }

    changed() {
      this.message('');
      this.syncInputs();
      this.render();
      this.onChange();
    }

    publish() {
      clearTimeout(this.publishTimer);
      this.publishTimer = setTimeout(() => {
        const bytes = this.model.estimatedWavBytes();
        const overLimit = !this.model.fitsBgmLimit();
        const sec = this.model.durationSeconds().toFixed(1);
        const drum = this.model.drumTrack();
        window.GamingWeb.emit('bgm-state', {
          name: this.validName() ? this.wavName() : 'bgm.wav',
          bpm: this.model.bpm,
          bars: this.model.bars,
          sampleRate: this.model.sampleRate,
          snap: this.snap,
          loopSeamless: this.model.loopSeamless,
          ghostNotes: this.ghostNotes,
          playing: this.playing,
          undo: !!this.model.undoStack.length,
          redo: !!this.model.redoStack.length,
          selectedTrackId: this.model.selectedTrackId,
          tracks: this.model.melodyTracks().map((track) => ({
            id: track.id, name: track.name, instrument: track.instrument,
            volume: Math.round(track.volume * 100), muted: track.muted, solo: track.solo, color: track.color
          })),
          canAddTrack: this.model.melodyTracks().length < BgmModel.MAX_MELODY_TRACKS,
          drumTrack: {
            volume: Math.round((drum?.volume ?? 0.85) * 100),
            muted: !!drum?.muted,
            solo: !!drum?.solo
          },
          sizeLabel: `${formatKiB(bytes)} / 1024 KiB · ${sec}s`,
          overLimit,
          busy: this.busy,
          message: this.status,
          error: this.statusError,
          apply: this.wavName() === this.sourceAssetName ? t('素材を更新', 'Update asset') : t('素材に追加', 'Add to assets')
        });
      }, 0);
    }

    /* ---- UI actions called from Funicular ---- */

    rename() {
      this.model.name = this.$('name').value;
      this.publish();
      this.onChange();
    }

    changeBpm() {
      const input = this.$('bpm');
      const value = Number(input.value);
      if (this.model.setBpm(value)) {
        if (this.playing) this.restartPlaybackAt(this.playheadStep);
        this.changed();
      } else {
        input.value = String(this.model.bpm);
      }
    }

    changeBars() {
      const input = this.$('bars');
      const value = Number(input.value);
      if (this.model.setBars(value)) {
        if (this.playheadStep >= this.model.totalSteps()) this.playheadStep = 0;
        if (this.playStartStep >= this.model.totalSteps()) this.playStartStep = 0;
        if (this.playing) this.restartPlaybackAt(this.playheadStep);
        this.changed();
      } else {
        input.value = String(this.model.bars);
      }
    }

    setSnap(steps) {
      if ([1, 2, 4].includes(steps)) {
        this.snap = steps;
        this.render();
      }
    }

    changeSampleRate(rate) {
      if (this.model.setSampleRate(rate)) this.changed();
    }

    syncOptions() {
      const ghostEl = this.$('ghost');
      const loopEl = this.$('loop-seamless');
      if (ghostEl) this.ghostNotes = !!ghostEl.checked;
      let changed = false;
      if (loopEl && this.model.setLoopSeamless(!!loopEl.checked)) changed = true;
      if (changed) this.changed();
      else this.render();
    }

    setGhostNotes(enabled) {
      this.ghostNotes = !!enabled;
      this.render();
    }

    setLoopSeamless(enabled) {
      if (this.model.setLoopSeamless(!!enabled)) this.changed();
    }

    selectTrack(id) {
      if (this.model.selectTrack(id)) this.render();
    }

    addTrack() {
      const presets = ['pulse50', 'strings', 'epiano', 'brass', 'flute', 'organ', 'bell', 'triangle'];
      const inst = presets[this.model.melodyTracks().length % presets.length];
      if (this.model.addMelodyTrack(inst)) this.changed();
    }

    removeTrack(id) {
      if (this.model.removeMelodyTrack(id)) this.changed();
    }

    setTrackInstrument(id, instrument) {
      if (this.model.updateTrack(id, { instrument })) {
        this.changed();
        this.previewPitch(60, instrument, this.model.trackById(id)?.volume ?? 0.75);
      }
    }

    setTrackVolume(id, percent) {
      if (this.model.updateTrack(id, { volume: percent / 100 })) this.changed();
    }

    toggleTrackMute(id) {
      const track = this.model.trackById(id);
      if (track && this.model.updateTrack(id, { muted: !track.muted })) this.changed();
    }

    toggleTrackSolo(id) {
      const track = this.model.trackById(id);
      if (track && this.model.updateTrack(id, { solo: !track.solo })) this.changed();
    }

    clearTrack(id) {
      if (this.model.clearTrack(id)) this.changed();
    }

    undo() {
      if (this.model.undo()) this.changed();
    }

    redo() {
      if (this.model.redo()) this.changed();
    }

    /* ---- Live Web Audio preview & playback ---- */

    ensureAudio() {
      if (!this.audioCtx) {
        const AudioCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtor) throw new Error(t('Web Audio APIを利用できません', 'Web Audio API is unavailable'));
        this.audioCtx = new AudioCtor();
      }
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      if (!this.masterGain) {
        this.masterGain = this.audioCtx.createGain();
        this.masterGain.gain.value = 0.85;
        this.masterGain.connect(this.audioCtx.destination);
      }
      return this.audioCtx;
    }

    previewPitch(pitch, instrument = null, volume = null) {
      try {
        const ctx = this.ensureAudio();
        const track = this.model.selectedTrack();
        const inst = instrument || track?.instrument || 'piano';
        const vol = volume ?? track?.volume ?? 0.75;
        BgmSynth.scheduleMelodyNote(ctx, this.masterGain, inst, BgmModel.midiToFreq(pitch), ctx.currentTime + 0.005, 0.24, vol);
      } catch (_) { /* audio preview optional */ }
    }

    previewDrum(row) {
      try {
        const ctx = this.ensureAudio();
        const drum = BgmModel.DRUM_ROWS[row];
        if (!drum) return;
        const vol = this.model.drumTrack()?.volume ?? 0.85;
        BgmSynth.scheduleDrumHit(ctx, this.masterGain, drum.id, ctx.currentTime + 0.005, vol);
      } catch (_) { /* audio preview optional */ }
    }

    togglePlay() {
      if (this.playing) this.stop();
      else this.play();
    }

    play(fromStep = this.playStartStep) {
      this.stop();
      try {
        const ctx = this.ensureAudio();
        this.playing = true;
        const total = this.model.totalSteps();
        const start = ((Math.floor(fromStep) % total) + total) % total;
        this.scheduledStep = start;
        this.playheadStep = start;
        this.nextStepTime = ctx.currentTime + 0.04;
        this.playOriginTime = this.nextStepTime;
        this.playOriginStep = start;
        this.publish();

        const scheduleLoop = () => {
          if (!this.playing) return;
          const stepSec = this.model.stepDurationSec();
          const limit = this.model.totalSteps();
          while (this.nextStepTime < ctx.currentTime + 0.12) {
            this.scheduleStepAt(this.scheduledStep, this.nextStepTime, stepSec);
            this.scheduledStep = (this.scheduledStep + 1) % limit;
            this.nextStepTime += stepSec;
          }
        };

        scheduleLoop();
        this.schedulerTimer = setInterval(scheduleLoop, 25);

        const animate = () => {
          if (!this.playing) return;
          const stepSec = this.model.stepDurationSec();
          const limit = this.model.totalSteps();
          const elapsed = Math.max(0, ctx.currentTime - this.playOriginTime);
          this.playheadStep = (this.playOriginStep + elapsed / stepSec) % limit;
          this.renderPlayheads();
          this.rafId = requestAnimationFrame(animate);
        };
        this.rafId = requestAnimationFrame(animate);
      } catch (error) {
        this.playing = false;
        this.message(error.message, true);
      }
    }

    restartPlaybackAt(step) {
      if (!this.playing) return;
      this.play(step);
    }

    scheduleStepAt(step, time, stepSec) {
      if (!this.audioCtx || !this.masterGain) return;
      for (const track of this.model.tracks) {
        if (!this.model.isTrackAudible(track) || !track.notes.length) continue;
        if (track.type === 'drums') {
          for (const note of track.notes) {
            if (note.step !== step) continue;
            const drum = BgmModel.DRUM_ROWS[note.pitch];
            if (drum) BgmSynth.scheduleDrumHit(this.audioCtx, this.masterGain, drum.id, time, track.volume);
          }
        } else {
          for (const note of track.notes) {
            if (note.step !== step) continue;
            BgmSynth.scheduleMelodyNote(
              this.audioCtx, this.masterGain, track.instrument,
              BgmModel.midiToFreq(note.pitch), time, note.duration * stepSec, track.volume
            );
          }
        }
      }
    }

    stop() {
      const wasPlaying = this.playing;
      this.playing = false;
      if (this.schedulerTimer !== null) {
        clearInterval(this.schedulerTimer);
        this.schedulerTimer = null;
      }
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.audioCtx && this.masterGain) {
        try {
          const oldGain = this.masterGain;
          oldGain.gain.cancelScheduledValues(this.audioCtx.currentTime);
          oldGain.gain.setTargetAtTime(0.0001, this.audioCtx.currentTime, 0.01);
          setTimeout(() => { try { oldGain.disconnect(); } catch (_) {} }, 80);
          this.masterGain = this.audioCtx.createGain();
          this.masterGain.gain.value = 0.85;
          this.masterGain.connect(this.audioCtx.destination);
        } catch (_) {}
      }
      this.playheadStep = this.playStartStep;
      if (wasPlaying) {
        this.publish();
        this.renderCanvases();
      }
    }

    /* ---- Events & coordinate helpers ---- */

    installEvents() {
      // Sync scroll positions and re-render only the visible viewport slice
      const scheduleViewportRender = () => {
        if (this.scrollRenderRaf !== null) return;
        this.scrollRenderRaf = requestAnimationFrame(() => {
          this.scrollRenderRaf = null;
          this.renderViewportCanvases();
        });
      };

      this.rollScroll.addEventListener('scroll', () => {
        if (this.syncingScroll) return;
        this.syncingScroll = true;
        this.keysScroll.scrollTop = this.rollScroll.scrollTop;
        this.drumScroll.scrollLeft = this.rollScroll.scrollLeft;
        this.rulerScroll.scrollLeft = this.rollScroll.scrollLeft;
        this.syncingScroll = false;
        scheduleViewportRender();
      });
      this.keysScroll.addEventListener('scroll', () => {
        if (this.syncingScroll) return;
        this.syncingScroll = true;
        this.rollScroll.scrollTop = this.keysScroll.scrollTop;
        this.syncingScroll = false;
      });
      this.keysScroll.addEventListener('wheel', (event) => {
        event.preventDefault();
        this.rollScroll.scrollTop += event.deltaY;
      }, { passive: false });
      this.drumScroll.addEventListener('scroll', () => {
        if (this.syncingScroll) return;
        this.syncingScroll = true;
        this.rollScroll.scrollLeft = this.drumScroll.scrollLeft;
        this.rulerScroll.scrollLeft = this.drumScroll.scrollLeft;
        this.syncingScroll = false;
        scheduleViewportRender();
      });
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(() => scheduleViewportRender()).observe(this.rollScroll);
      }

      // Ruler click to seek play start position
      this.rulerCanvas.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        const rect = this.rulerCanvas.getBoundingClientRect();
        const x = (event.clientX - rect.left) + this.rollScroll.scrollLeft;
        const rawStep = Math.floor(x / STEP_WIDTH);
        const snapped = Math.max(0, Math.min(this.model.totalSteps() - 1, Math.floor(rawStep / 4) * 4));
        this.playStartStep = snapped;
        this.playheadStep = snapped;
        if (this.playing) this.play(snapped);
        else { this.renderRuler(); this.renderPlayheads(); }
      });

      // Piano keyboard preview
      const pitchFromKeyEvent = (event) => {
        const rect = this.keysCanvas.getBoundingClientRect();
        const row = Math.floor((event.clientY - rect.top) / KEY_HEIGHT);
        return Math.max(BgmModel.MIN_PITCH, Math.min(BgmModel.MAX_PITCH, BgmModel.MAX_PITCH - row));
      };
      this.keysCanvas.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        this.keysCanvas.setPointerCapture(event.pointerId);
        const pitch = pitchFromKeyEvent(event);
        this.keyDrag = { id: event.pointerId, pitch };
        this.activeKeyPitch = pitch;
        this.previewPitch(pitch);
        this.renderKeys();
      });
      this.keysCanvas.addEventListener('pointermove', (event) => {
        if (!this.keyDrag || this.keyDrag.id !== event.pointerId) return;
        const pitch = pitchFromKeyEvent(event);
        if (pitch !== this.keyDrag.pitch) {
          this.keyDrag.pitch = pitch;
          this.activeKeyPitch = pitch;
          this.previewPitch(pitch);
          this.renderKeys();
        }
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        this.keysCanvas.addEventListener(ev, () => {
          if (!this.keyDrag) return;
          this.keyDrag = null;
          this.activeKeyPitch = null;
          this.renderKeys();
        });
      }

      // Piano roll interactions
      this.rollCanvas.addEventListener('contextmenu', (event) => event.preventDefault());
      this.rollCanvas.addEventListener('pointerdown', (event) => this.onRollPointerDown(event));
      this.rollCanvas.addEventListener('pointermove', (event) => this.onRollPointerMove(event));
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        this.rollCanvas.addEventListener(ev, () => this.finishRollDrag());
      }

      // Drum lane interactions
      this.drumCanvas.addEventListener('contextmenu', (event) => event.preventDefault());
      this.drumCanvas.addEventListener('pointerdown', (event) => this.onDrumPointerDown(event));
      this.drumCanvas.addEventListener('pointermove', (event) => this.onDrumPointerMove(event));
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        this.drumCanvas.addEventListener(ev, () => this.finishDrumDrag());
      }

      // Keyboard shortcuts when BGM tab is active
      window.addEventListener('keydown', (event) => {
        if (!this.isActive()) return;
        if (event.target && event.target.matches && event.target.matches('input, select, textarea')) return;
        const key = event.key.toLowerCase();
        if ((event.metaKey || event.ctrlKey) && key === 'z') {
          event.preventDefault();
          if (event.shiftKey) this.redo();
          else this.undo();
        } else if (event.key === ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
          if (event.target && event.target.matches && event.target.matches('button, a')) return;
          event.preventDefault();
          this.togglePlay();
        }
      });
    }

    rollPoint(event) {
      const rect = this.rollCanvas.getBoundingClientRect();
      const x = Math.max(0, (event.clientX - rect.left) + this.rollScroll.scrollLeft);
      const y = Math.max(0, event.clientY - rect.top);
      const stepFloat = x / STEP_WIDTH;
      const step = Math.max(0, Math.min(this.model.totalSteps() - 1, Math.floor(stepFloat)));
      const row = Math.max(0, Math.min(PITCH_COUNT - 1, Math.floor(y / KEY_HEIGHT)));
      const pitch = BgmModel.MAX_PITCH - row;
      return { x, y, step, pitch };
    }

    onRollPointerDown(event) {
      if (this.rollDrag || (event.button !== 0 && event.button !== 2)) return;
      event.preventDefault();
      this.rollCanvas.focus({ preventScroll: true });
      const { x, step, pitch } = this.rollPoint(event);
      const track = this.model.selectedTrack();
      if (!track) return;
      const hit = this.model.findNoteAt(track.id, pitch, step);

      this.rollCanvas.setPointerCapture(event.pointerId);

      if (event.button === 2) {
        this.model.beginBatch();
        if (hit) this.model.removeNote(track.id, hit.id);
        this.rollDrag = { id: event.pointerId, mode: 'erase', trackId: track.id };
        this.renderRoll();
        return;
      }

      if (hit) {
        const rightEdgeX = (hit.step + hit.duration) * STEP_WIDTH;
        const nearRightEdge = (rightEdgeX - x) <= 7;
        this.model.beginBatch();
        if (nearRightEdge) {
          this.rollDrag = { id: event.pointerId, mode: 'resize', trackId: track.id, noteId: hit.id, startStep: hit.step };
        } else {
          this.rollDrag = {
            id: event.pointerId, mode: 'move', trackId: track.id, noteId: hit.id,
            grabOffset: step - hit.step, lastPitch: hit.pitch, moved: false
          };
        }
        return;
      }

      // Create new note on empty cell with the selected default note length
      const startStep = step;
      const duration = Math.min(this.snap, this.model.totalSteps() - startStep);
      this.model.beginBatch();
      const created = this.model.addNote(track.id, pitch, startStep, duration);
      if (created) {
        this.previewPitch(pitch);
        this.rollDrag = { id: event.pointerId, mode: 'create', trackId: track.id, noteId: created.id, startStep: created.step, initialStep: step };
        this.renderRoll();
      }
    }

    onRollPointerMove(event) {
      const { x, step, pitch } = this.rollPoint(event);
      const track = this.model.selectedTrack();

      if (!this.rollDrag) {
        if (!track) return;
        const hit = this.model.findNoteAt(track.id, pitch, step);
        if (!hit) this.rollCanvas.style.cursor = 'crosshair';
        else if (((hit.step + hit.duration) * STEP_WIDTH - x) <= 7) this.rollCanvas.style.cursor = 'ew-resize';
        else this.rollCanvas.style.cursor = 'grab';
        return;
      }

      if (this.rollDrag.id !== event.pointerId) return;
      const drag = this.rollDrag;

      if (drag.mode === 'erase') {
        const hit = this.model.findNoteAt(drag.trackId, pitch, step);
        if (hit) {
          this.model.removeNote(drag.trackId, hit.id);
          this.renderRoll();
        }
        return;
      }

      if (drag.mode === 'create' || drag.mode === 'resize') {
        if (drag.mode === 'create' && step === drag.initialStep) return;
        const duration = Math.max(1, Math.min(this.model.totalSteps() - drag.startStep, step - drag.startStep + 1));
        if (this.model.resizeNote(drag.trackId, drag.noteId, duration)) {
          this.renderRoll();
        }
        return;
      }

      if (drag.mode === 'move') {
        const targetStep = Math.max(0, step - drag.grabOffset);
        if (this.model.moveNote(drag.trackId, drag.noteId, pitch, targetStep)) {
          drag.moved = true;
          if (pitch !== drag.lastPitch) {
            drag.lastPitch = pitch;
            this.previewPitch(pitch);
          }
          this.renderRoll();
        }
      }
    }

    finishRollDrag() {
      if (!this.rollDrag) return;
      const drag = this.rollDrag;
      this.rollDrag = null;
      if (drag.mode === 'move' && !drag.moved) {
        // Single click on an existing note deletes it for fast editing.
        this.model.removeNote(drag.trackId, drag.noteId);
      }
      if (this.model.endBatch()) this.changed();
      else this.renderRoll();
    }

    drumPoint(event) {
      const rect = this.drumCanvas.getBoundingClientRect();
      const x = Math.max(0, (event.clientX - rect.left) + this.drumScroll.scrollLeft);
      const y = Math.max(0, event.clientY - rect.top);
      const step = Math.max(0, Math.min(this.model.totalSteps() - 1, Math.floor(x / STEP_WIDTH)));
      const row = Math.max(0, Math.min(BgmModel.DRUM_ROWS.length - 1, Math.floor(y / DRUM_ROW_HEIGHT)));
      return { row, step };
    }

    onDrumPointerDown(event) {
      if (this.drumDrag || (event.button !== 0 && event.button !== 2)) return;
      event.preventDefault();
      const { row, step } = this.drumPoint(event);
      const targetValue = event.button === 2 ? false : !this.model.hasDrum(row, step);
      this.drumCanvas.setPointerCapture(event.pointerId);
      this.model.beginBatch();
      if (this.model.setDrum(row, step, targetValue) && targetValue) {
        this.previewDrum(row);
      }
      this.drumDrag = { id: event.pointerId, value: targetValue };
      this.renderDrums();
    }

    onDrumPointerMove(event) {
      if (!this.drumDrag || this.drumDrag.id !== event.pointerId) return;
      const { row, step } = this.drumPoint(event);
      if (this.model.setDrum(row, step, this.drumDrag.value)) {
        if (this.drumDrag.value) this.previewDrum(row);
        this.renderDrums();
      }
    }

    finishDrumDrag() {
      if (!this.drumDrag) return;
      this.drumDrag = null;
      if (this.model.endBatch()) this.changed();
      else this.renderDrums();
    }

    /* ---- Viewport-Virtual Canvas Rendering & CSS Playhead ---- */

    viewportMetrics() {
      const total = this.model.totalSteps();
      const totalWidth = total * STEP_WIDTH;
      const viewWidth = Math.max(320, Math.min(totalWidth, Math.ceil(this.rollScroll.clientWidth || 960)));
      const scrollLeft = Math.max(0, Math.min(Math.max(0, totalWidth - viewWidth), Math.floor(this.rollScroll.scrollLeft || 0)));
      const startStep = Math.max(0, Math.floor(scrollLeft / STEP_WIDTH));
      const endStep = Math.min(total, Math.ceil((scrollLeft + viewWidth) / STEP_WIDTH) + 1);
      return { total, totalWidth, viewWidth, scrollLeft, startStep, endStep };
    }

    syncSpacers() {
      const totalWidth = this.model.totalSteps() * STEP_WIDTH;
      const widthPx = `${totalWidth}px`;
      if (this.rulerSpacer) {
        this.rulerSpacer.style.width = widthPx;
        this.rulerSpacer.style.height = `${RULER_HEIGHT}px`;
      }
      if (this.rollSpacer) {
        this.rollSpacer.style.width = widthPx;
        this.rollSpacer.style.height = `${PITCH_COUNT * KEY_HEIGHT}px`;
      }
      if (this.drumSpacer) {
        this.drumSpacer.style.width = widthPx;
        this.drumSpacer.style.height = `${BgmModel.DRUM_ROWS.length * DRUM_ROW_HEIGHT}px`;
      }
    }

    render() {
      this.publish();
      this.renderCanvases();
    }

    renderCanvases() {
      this.syncSpacers();
      this.renderKeys();
      this.renderViewportCanvases();
      this.renderPlayheads();
    }

    renderViewportCanvases() {
      this.renderRuler();
      this.renderRoll();
      this.renderDrums();
    }

    renderPlayheads() {
      const headX = this.playheadStep * STEP_WIDTH;
      const visible = this.playing || this.playheadStep > 0;
      for (const el of [this.rulerPlayhead, this.rollPlayhead, this.drumPlayhead]) {
        if (!el) continue;
        el.style.display = visible ? 'block' : 'none';
        if (visible) el.style.transform = `translateX(${headX}px)`;
      }
    }

    renderRuler() {
      const { viewWidth, scrollLeft, startStep, endStep } = this.viewportMetrics();
      if (this.rulerCanvas.width !== viewWidth) this.rulerCanvas.width = viewWidth;
      if (this.rulerCanvas.height !== RULER_HEIGHT) this.rulerCanvas.height = RULER_HEIGHT;
      const ctx = this.rulerCanvas.getContext('2d');
      ctx.fillStyle = '#efe4c8';
      ctx.fillRect(0, 0, viewWidth, RULER_HEIGHT);

      ctx.fillStyle = '#493b32';
      ctx.font = 'bold 11px monospace';
      ctx.textBaseline = 'middle';

      const firstBeat = Math.floor(startStep / 4) * 4;
      for (let step = firstBeat; step < endStep; step += 4) {
        const x = step * STEP_WIDTH - scrollLeft;
        const isBar = step % 16 === 0;
        ctx.strokeStyle = isBar ? '#69513e' : '#ccb999';
        ctx.beginPath();
        ctx.moveTo(x + 0.5, isBar ? 0 : 12);
        ctx.lineTo(x + 0.5, RULER_HEIGHT);
        ctx.stroke();
        if (isBar) {
          ctx.fillText(String(step / 16 + 1), x + 5, RULER_HEIGHT / 2 + 1);
        }
      }

      // Play start marker
      const startX = this.playStartStep * STEP_WIDTH - scrollLeft;
      if (startX >= -4 && startX <= viewWidth + 4) {
        ctx.fillStyle = '#355438';
        ctx.fillRect(startX, 0, 3, RULER_HEIGHT);
      }
    }

    renderKeys() {
      const height = PITCH_COUNT * KEY_HEIGHT;
      if (this.keysCanvas.width !== KEY_WIDTH) this.keysCanvas.width = KEY_WIDTH;
      if (this.keysCanvas.height !== height) this.keysCanvas.height = height;
      const ctx = this.keysCanvas.getContext('2d');
      ctx.font = '10px monospace';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < PITCH_COUNT; i += 1) {
        const pitch = BgmModel.MAX_PITCH - i;
        const y = i * KEY_HEIGHT;
        const black = BgmModel.isBlackKey(pitch);
        const active = this.activeKeyPitch === pitch;
        const isC = pitch % 12 === 0;

        ctx.fillStyle = active ? '#f4d477' : (black ? '#5d4a3c' : '#fffaf0');
        ctx.fillRect(0, y, KEY_WIDTH, KEY_HEIGHT);

        if (black && !active) {
          ctx.fillStyle = '#493b32';
          ctx.fillRect(0, y, KEY_WIDTH * 0.62, KEY_HEIGHT);
        }

        ctx.strokeStyle = isC ? '#69513e' : '#d4bd95';
        ctx.beginPath();
        ctx.moveTo(0, y + KEY_HEIGHT - 0.5);
        ctx.lineTo(KEY_WIDTH, y + KEY_HEIGHT - 0.5);
        ctx.stroke();

        if (isC || active) {
          ctx.fillStyle = black && !active ? '#fffaf0' : '#493b32';
          ctx.fillText(BgmModel.midiToName(pitch), KEY_WIDTH - 24, y + KEY_HEIGHT / 2 + 0.5);
        }
      }
    }

    renderRoll() {
      const { viewWidth, scrollLeft, startStep, endStep } = this.viewportMetrics();
      const height = PITCH_COUNT * KEY_HEIGHT;
      if (this.rollCanvas.width !== viewWidth) this.rollCanvas.width = viewWidth;
      if (this.rollCanvas.height !== height) this.rollCanvas.height = height;
      const ctx = this.rollCanvas.getContext('2d');

      // Row backgrounds (only visible width)
      for (let i = 0; i < PITCH_COUNT; i += 1) {
        const pitch = BgmModel.MAX_PITCH - i;
        const y = i * KEY_HEIGHT;
        ctx.fillStyle = BgmModel.isBlackKey(pitch) ? '#f1e7cf' : '#fffdf5';
        ctx.fillRect(0, y, viewWidth, KEY_HEIGHT);
        ctx.strokeStyle = (pitch % 12 === 0) ? '#b89f7b' : '#e4d6b8';
        ctx.beginPath();
        ctx.moveTo(0, y + KEY_HEIGHT - 0.5);
        ctx.lineTo(viewWidth, y + KEY_HEIGHT - 0.5);
        ctx.stroke();
      }

      // Vertical grid lines (only visible steps)
      for (let step = startStep; step <= endStep; step += 1) {
        const x = step * STEP_WIDTH - scrollLeft + 0.5;
        if (step % 16 === 0) ctx.strokeStyle = '#69513e';
        else if (step % 4 === 0) ctx.strokeStyle = '#bfa681';
        else ctx.strokeStyle = '#e7dac0';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }

      const selected = this.model.selectedTrack();

      // Ghost notes intersecting the viewport
      if (this.ghostNotes) {
        for (const track of this.model.melodyTracks()) {
          if (!selected || track.id === selected.id) continue;
          ctx.save();
          ctx.globalAlpha = 0.24;
          ctx.fillStyle = track.color;
          for (const note of track.notes) {
            if (note.step + note.duration <= startStep || note.step >= endStep) continue;
            const x = note.step * STEP_WIDTH - scrollLeft + 1;
            const y = (BgmModel.MAX_PITCH - note.pitch) * KEY_HEIGHT + 2;
            ctx.fillRect(x, y, note.duration * STEP_WIDTH - 2, KEY_HEIGHT - 4);
          }
          ctx.restore();
        }
      }

      // Active track notes intersecting the viewport
      if (selected) {
        for (const note of selected.notes) {
          if (note.step + note.duration <= startStep || note.step >= endStep) continue;
          const x = note.step * STEP_WIDTH - scrollLeft + 1;
          const y = (BgmModel.MAX_PITCH - note.pitch) * KEY_HEIGHT + 1;
          const w = Math.max(4, note.duration * STEP_WIDTH - 2);
          const h = KEY_HEIGHT - 2;
          ctx.fillStyle = selected.color;
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = '#493b32';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
          ctx.fillStyle = '#fffaf088';
          ctx.fillRect(x + w - 4, y + 2, 2, h - 4);
        }
      }
    }

    renderDrums() {
      const { viewWidth, scrollLeft, startStep, endStep } = this.viewportMetrics();
      const rows = BgmModel.DRUM_ROWS.length;
      const height = rows * DRUM_ROW_HEIGHT;
      if (this.drumCanvas.width !== viewWidth) this.drumCanvas.width = viewWidth;
      if (this.drumCanvas.height !== height) this.drumCanvas.height = height;
      const ctx = this.drumCanvas.getContext('2d');
      const drums = this.model.drumTrack();
      const activeSet = new Set((drums?.notes || []).map((n) => `${n.pitch}:${n.step}`));

      for (let r = 0; r < rows; r += 1) {
        const y = r * DRUM_ROW_HEIGHT;
        for (let step = startStep; step < endStep; step += 1) {
          const x = step * STEP_WIDTH - scrollLeft;
          const beatAlt = Math.floor(step / 4) % 2 === 1;
          ctx.fillStyle = beatAlt ? '#f2e8d0' : '#fffdf5';
          ctx.fillRect(x, y, STEP_WIDTH, DRUM_ROW_HEIGHT);

          if (activeSet.has(`${r}:${step}`)) {
            ctx.fillStyle = '#75446c';
            ctx.fillRect(x + 3, y + 3, STEP_WIDTH - 6, DRUM_ROW_HEIGHT - 6);
            ctx.strokeStyle = '#493b32';
            ctx.strokeRect(x + 3.5, y + 3.5, STEP_WIDTH - 7, DRUM_ROW_HEIGHT - 7);
          }
        }
        ctx.strokeStyle = '#d4bd95';
        ctx.beginPath();
        ctx.moveTo(0, y + DRUM_ROW_HEIGHT - 0.5);
        ctx.lineTo(viewWidth, y + DRUM_ROW_HEIGHT - 0.5);
        ctx.stroke();
      }

      // Vertical bar/beat lines (only visible steps)
      for (let step = startStep; step <= endStep; step += 1) {
        const x = step * STEP_WIDTH - scrollLeft + 0.5;
        if (step % 16 === 0) ctx.strokeStyle = '#69513e';
        else if (step % 4 === 0) ctx.strokeStyle = '#bfa681';
        else ctx.strokeStyle = '#e7dac0';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
    }

    /* ---- WAV export & JSON save/load ---- */

    async exportWavBytes() {
      if (!this.validName()) {
        throw new Error(t('名前は英数字・ハイフン・アンダースコア・ドットで指定してください', 'Use letters, numbers, hyphens, underscores, or dots'));
      }
      if (!this.model.fitsBgmLimit()) {
        throw new Error(t('WAVサイズが1 MiBの上限を超えています。小節数やサンプルレートを下げてください', 'WAV exceeds the 1 MiB BGM limit. Reduce bars or sample rate'));
      }
      return BgmSynth.renderToWav(this.model);
    }

    async apply() {
      if (this.busy) return;
      this.stop();
      this.busy = true;
      this.message(t('WAVを生成しています…', 'Rendering WAV…'));
      try {
        const bytes = await this.exportWavBytes();
        const name = this.wavName();
        this.onApply({ name, bytes, bgm: this.serialize(), sourceAssetName: this.sourceAssetName });
        this.sourceAssetName = name;
        this.onChange();
        this.message(t(`${name} (${formatKiB(bytes.length)}) を保存しました`, `Saved ${name} (${formatKiB(bytes.length)})`));
      } catch (error) {
        this.message(error.message, true);
      } finally {
        this.busy = false;
        this.publish();
      }
    }

    async downloadWav() {
      if (this.busy) return;
      this.stop();
      this.busy = true;
      this.message(t('WAVを生成しています…', 'Rendering WAV…'));
      try {
        const bytes = await this.exportWavBytes();
        const filename = this.wavName();
        const blob = new Blob([bytes], { type: 'audio/wav' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.message(t(`${filename} (${formatKiB(bytes.length)}) を書き出しました`, `Exported ${filename} (${formatKiB(bytes.length)})`));
      } catch (error) {
        this.message(error.message, true);
      } finally {
        this.busy = false;
        this.publish();
      }
    }

    downloadJson() {
      if (!this.validName()) {
        this.message(t('名前は英数字・ハイフン・アンダースコア・ドットで指定してください', 'Use letters, numbers, hyphens, underscores, or dots'), true);
        return;
      }
      const filename = this.wavName().replace(/\.wav$/, '.bgm.json');
      const blob = new Blob([JSON.stringify(this.model.serialize(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.message(t('JSONを保存しました', 'JSON saved'));
    }

    async importJson() {
      const input = this.$('import');
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        this.load({ ...parsed, sourceAssetName: null });
        this.onChange();
        this.message(t('JSONを読み込みました', 'JSON loaded'));
      } catch (_) {
        this.message(t('JSONファイルを確認してください', 'Check the JSON file'), true);
      }
    }
  };
})();
