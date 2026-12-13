/* Direct vertex/edge/face 3D preview renderer & interactive mesh editor. */
(function () {
  'use strict';

  const t = (ja, en) => window.StudioI18n.t(ja, en);

  function edge2d(ax, ay, bx, by, px, py) {
    return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
  }

  function pointInTriangleAnyOrder(px, py, a, b, c) {
    const e1 = edge2d(a.x, a.y, b.x, b.y, px, py);
    const e2 = edge2d(b.x, b.y, c.x, c.y, px, py);
    const e3 = edge2d(c.x, c.y, a.x, a.y, px, py);
    const hasNeg = (e1 < 0) || (e2 < 0) || (e3 < 0);
    const hasPos = (e1 > 0) || (e2 > 0) || (e3 > 0);
    return !(hasNeg && hasPos);
  }

  function snapCoord(value, step) {
    return Math.round(value / step) * step;
  }

  window.Model3DEditor = class Model3DEditor {
    constructor(root, { onChange, onInsertCode, onReplaceCode, onClose }) {
      this.root = root;
      this.onChange = onChange;
      this.onInsertCode = onInsertCode;
      this.onReplaceCode = onReplaceCode;
      this.onClose = onClose;
      this.model = new Model3DModel();
      this.mode = 'vertex'; // 'vertex' | 'add-vertex' | 'edge' | 'face' | 'paint'
      this.axisLock = 'free'; // 'free' | 'x' | 'y' | 'z'
      this.inspectTab = 'vertices'; // 'vertices' | 'edges' | 'triangles'
      this.paintColor = '#8da56d';
      this.codeMode = 'definition';
      this.orthographic = false;
      this.autoRotate = false;
      this.showGrid = true;
      this.showVertices = true;
      this.showVertexIds = true;
      this.showBackfaces = false;
      this.camYaw = 0.6;
      this.camPitch = -0.35;
      this.camDist = 4.8;
      this.status = '';
      this.statusError = false;
      this.publishTimer = null;
      this.rafId = null;
      this.lastFrameTime = 0;
      this.drag = null;
      this.pendingVerts = [];
      this.hoveredVertex = -1;
      this.projectedVerts = [];
      this.renderedTris = [];

      this.$ = (id) => root.querySelector(`#m3d-${id}`);
      this.canvas = this.$('canvas');
      this.installEvents();
      this.load(null);
    }

    isActive() { return !this.root.closest('[hidden]'); }
    serialize() { return this.model.serialize(); }

    load(data) {
      this.stopSpin();
      this.pendingVerts = [];
      try {
        this.model = new Model3DModel(data || {});
        this.message('');
      } catch (error) {
        this.model = new Model3DModel();
        this.message(error.message, true);
      }
      this.syncInputs();
      this.render();
    }

    onShow() {
      this.syncInputs();
      this.render();
      if (this.autoRotate) this.startSpin();
    }

    onHide() {
      this.stopSpin();
      this.finishDrag();
    }

    close() {
      this.onHide();
      if (this.onClose) this.onClose();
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

    syncInputs() {
      const nameEl = this.$('name');
      if (nameEl && document.activeElement !== nameEl) nameEl.value = this.model.name;
      const paintEl = this.$('paint-color');
      if (paintEl) paintEl.value = this.paintColor;
      const edgeEl = this.$('edge-color');
      if (edgeEl) edgeEl.value = this.model.edgeColor;

      const idx = this.model.selectedVertex;
      const v = (idx >= 0 && idx < this.model.vertices.length) ? this.model.vertices[idx] : null;
      if (v) {
        const coords = { x: v[0], y: v[1], z: v[2] };
        for (const key of ['x', 'y', 'z']) {
          const el = this.$(`v${key}`);
          if (el && document.activeElement !== el) el.value = String(coords[key]);
        }
      }
    }

    pendingHintText() {
      if (this.mode === 'edge') {
        if (!this.pendingVerts.length) return t('辺をつなぐ：1つ目の頂点をクリックしてください', 'Connect edge: click the 1st vertex');
        return t(`辺をつなぐ：v${this.pendingVerts[0]} を選択中 — 2つ目の頂点をクリックして接続／解除（Escでキャンセル）`,
          `Connect edge: v${this.pendingVerts[0]} selected — click the 2nd vertex (Esc to cancel)`);
      }
      if (this.mode === 'face') {
        if (!this.pendingVerts.length) return t('面を張る：1つ目の頂点をクリックしてください', 'Add face: click the 1st vertex');
        if (this.pendingVerts.length === 1) return t(`面を張る：v${this.pendingVerts[0]} を選択中 — 2つ目の頂点をクリック`, `Add face: v${this.pendingVerts[0]} selected — click the 2nd vertex`);
        return t(`面を張る：v${this.pendingVerts[0]}, v${this.pendingVerts[1]} を選択中 — 3つ目の頂点をクリック（Escでキャンセル）`,
          `Add face: v${this.pendingVerts[0]}, v${this.pendingVerts[1]} selected — click the 3rd vertex (Esc to cancel)`);
      }
      if (this.mode === 'add-vertex') {
        return t('頂点を追加：3D画面上の置きたい位置をクリックしてください', 'Add vertex: click on the 3D canvas to place a new vertex');
      }
      return '';
    }

    publish() {
      clearTimeout(this.publishTimer);
      this.publishTimer = setTimeout(() => {
        const compiled = this.model.compile();
        const s = compiled.stats;
        const statsLabel = t(
          `頂点 ${s.vertexCount}/${Model3DModel.MAX_VERTICES} · 三角形 ${s.triangleCount}/${Model3DModel.MAX_TRIANGLES} · 辺 ${s.edgeCount}/${Model3DModel.MAX_EDGES} · ${s.residentBytes} B`,
          `V ${s.vertexCount}/${Model3DModel.MAX_VERTICES} · T ${s.triangleCount}/${Model3DModel.MAX_TRIANGLES} · E ${s.edgeCount}/${Model3DModel.MAX_EDGES} · ${s.residentBytes} B`
        );
        window.GamingWeb.emit('model3d-state', {
          name: this.model.name,
          mode: this.mode,
          axisLock: this.axisLock,
          inspectTab: this.inspectTab,
          paintColor: this.paintColor,
          edgeColor: this.model.edgeColor,
          depthTest: this.model.depthTest,
          orthographic: this.orthographic,
          autoRotate: this.autoRotate,
          showGrid: this.showGrid,
          showVertices: this.showVertices,
          showVertexIds: this.showVertexIds,
          showBackfaces: this.showBackfaces,
          codeMode: this.codeMode,
          undo: !!this.model.undoStack.length,
          redo: !!this.model.redoStack.length,
          vertices: this.model.vertices.map((v) => [v[0], v[1], v[2]]),
          edges: this.model.edges.map((e) => [e[0], e[1]]),
          triangles: this.model.triangles.map((tri) => ({ a: tri.a, b: tri.b, c: tri.c, color: tri.color })),
          selectedVertex: this.model.selectedVertex,
          selectedEdge: this.model.selectedEdge,
          selectedTriangle: this.model.selectedTriangle,
          pendingHint: this.pendingHintText(),
          statsLabel,
          overLimit: !s.withinLimits,
          code: this.model.toRubyCode({ standalone: this.codeMode === 'standalone' }),
          message: this.status,
          error: this.statusError
        });
      }, 0);
    }

    /* ---- UI Actions ---- */

    rename() {
      this.model.name = this.$('name').value;
      this.publish();
      this.onChange();
    }

    undo() {
      this.pendingVerts = [];
      if (this.model.undo()) this.changed();
    }

    redo() {
      this.pendingVerts = [];
      if (this.model.redo()) this.changed();
    }

    loadPreset(presetId) {
      this.pendingVerts = [];
      if (this.model.loadPreset(presetId)) {
        this.changed();
        this.message(t('ひな形を読み込みました', 'Preset loaded'));
      }
    }

    addShape(shape) {
      if (this.model.addShape(shape, this.paintColor)) {
        this.changed();
      } else {
        this.message(t('頂点・辺・三角形の上限に達しています', 'Reached model vertex/edge/triangle limit'), true);
      }
    }

    setMode(mode) {
      if (!['vertex', 'add-vertex', 'edge', 'face', 'paint'].includes(mode)) return;
      this.mode = mode;
      this.pendingVerts = [];
      if (mode === 'edge') this.inspectTab = 'edges';
      else if (mode === 'face' || mode === 'paint') this.inspectTab = 'triangles';
      else this.inspectTab = 'vertices';
      this.render();
    }

    setAxisLock(axis) {
      if (!['free', 'x', 'y', 'z'].includes(axis)) return;
      this.axisLock = axis;
      this.publish();
    }

    setInspectTab(tab) {
      if (!['vertices', 'edges', 'triangles'].includes(tab)) return;
      this.inspectTab = tab;
      this.render();
    }

    setPaintColor(color) {
      this.paintColor = color;
      const paintEl = this.$('paint-color');
      if (paintEl) paintEl.value = color;
      this.publish();
    }

    setCodeMode(mode) {
      if (mode !== 'definition' && mode !== 'standalone') return;
      this.codeMode = mode;
      this.publish();
    }

    setProjection(mode) {
      this.orthographic = (mode === 'orthographic');
      this.render();
    }

    setCameraView(view) {
      this.setAutoRotate(false);
      if (view === 'front') { this.camYaw = 0; this.camPitch = 0; this.camDist = 4.6; }
      else if (view === 'side') { this.camYaw = Math.PI / 2; this.camPitch = 0; this.camDist = 4.6; }
      else if (view === 'top') { this.camYaw = 0; this.camPitch = -Math.PI / 2; this.camDist = 5.0; }
      else { this.camYaw = 0.6; this.camPitch = -0.35; this.camDist = 4.8; }
      this.renderCanvases();
    }

    rotateCamera90(dir) {
      this.setAutoRotate(false);
      const halfPi = Math.PI / 2;
      if (dir === 'left') {
        this.camYaw = Math.round(this.camYaw / halfPi) * halfPi + halfPi;
      } else if (dir === 'right') {
        this.camYaw = Math.round(this.camYaw / halfPi) * halfPi - halfPi;
      } else if (dir === 'up') {
        this.camPitch = Math.max(-halfPi, Math.round(this.camPitch / halfPi) * halfPi - halfPi);
      } else if (dir === 'down') {
        this.camPitch = Math.min(halfPi, Math.round(this.camPitch / halfPi) * halfPi + halfPi);
      }
      while (this.camYaw > Math.PI) this.camYaw -= Math.PI * 2;
      while (this.camYaw <= -Math.PI) this.camYaw += Math.PI * 2;
      this.renderCanvases();
    }

    syncViewOptions() {
      const vertsEl = this.$('show-verts');
      const vidsEl = this.$('show-vids');
      const backEl = this.$('show-backfaces');
      const spinEl = this.$('autorotate');
      const gridEl = this.$('grid');
      if (vertsEl) this.showVertices = !!vertsEl.checked;
      if (vidsEl) this.showVertexIds = !!vidsEl.checked;
      if (backEl) this.showBackfaces = !!backEl.checked;
      if (gridEl) this.showGrid = !!gridEl.checked;
      if (spinEl) {
        this.autoRotate = !!spinEl.checked;
        if (this.autoRotate && this.isActive()) this.startSpin();
        else this.stopSpin();
      }
      this.render();
    }

    syncDepthTest() {
      const depthEl = this.$('depthtest');
      if (depthEl && this.model.setDepthTest(!!depthEl.checked)) this.changed();
    }

    setAutoRotate(enabled) {
      this.autoRotate = !!enabled;
      const spinEl = this.$('autorotate');
      if (spinEl) spinEl.checked = this.autoRotate;
      if (this.autoRotate && this.isActive()) this.startSpin();
      else this.stopSpin();
      this.publish();
    }

    setShowGrid(enabled) { this.showGrid = !!enabled; this.render(); }
    setShowVertices(enabled) { this.showVertices = !!enabled; this.render(); }
    setShowVertexIds(enabled) { this.showVertexIds = !!enabled; this.render(); }
    setShowBackfaces(enabled) { this.showBackfaces = !!enabled; this.render(); }

    setEdgeColor(color) {
      if (this.model.setEdgeColor(color)) this.changed();
    }

    setDepthTest(enabled) {
      if (this.model.setDepthTest(!!enabled)) this.changed();
    }

    /* ---- Vertex / Edge / Face Panel Actions ---- */

    selectVertex(index) {
      if (index < 0 || index >= this.model.vertices.length) return;
      this.model.selectedVertex = index;
      this.inspectTab = 'vertices';
      this.syncInputs();
      this.render();
    }

    addVertex() {
      const idx = this.model.addVertex(0, 0, 0);
      if (idx >= 0) this.changed();
      else this.message(t('頂点数の上限（256）に達しています', 'Reached max 256 vertices'), true);
    }

    duplicateVertex() {
      const idx = this.model.duplicateVertex(this.model.selectedVertex);
      if (idx >= 0) this.changed();
    }

    updateVertexCoord(axis, rawValue) {
      const idx = this.model.selectedVertex;
      if (idx < 0 || idx >= this.model.vertices.length) return;
      const cur = this.model.vertices[idx];
      const val = Number(rawValue);
      if (!Number.isFinite(val)) { this.syncInputs(); return; }
      const next = [cur[0], cur[1], cur[2]];
      if (axis === 'x') next[0] = val;
      else if (axis === 'y') next[1] = val;
      else if (axis === 'z') next[2] = val;
      if (this.model.moveVertex(idx, next[0], next[1], next[2])) this.changed();
      else this.syncInputs();
    }

    removeVertex(index) {
      this.pendingVerts = [];
      if (this.model.removeVertex(index)) this.changed();
    }

    selectEdge(index) {
      if (index < 0 || index >= this.model.edges.length) return;
      this.model.selectedEdge = index;
      this.render();
    }

    addEdgeFromInputs() {
      const a = Number(this.$('edge-a')?.value);
      const b = Number(this.$('edge-b')?.value);
      if (this.model.addEdge(a, b)) this.changed();
      else this.message(t('有効な異なる2頂点番号を指定してください（重複辺は追加できません）', 'Specify two distinct valid vertex indices (no duplicate edges)'), true);
    }

    subdivideEdge(index) {
      if (this.model.subdivideEdge(index)) {
        this.changed();
        this.message(t('辺を中点で2分割しました', 'Edge subdivided at midpoint'));
      } else {
        this.message(t('頂点または辺の上限のため分割できません', 'Cannot subdivide due to vertex/edge limit'), true);
      }
    }

    removeEdge(index) {
      if (this.model.removeEdge(index)) this.changed();
    }

    generateEdges() {
      if (this.model.generateEdgesFromTriangles()) this.changed();
      else this.message(t('追加できる新しい辺はありません', 'No new edges to generate'));
    }

    clearEdges() {
      if (this.model.clearEdges()) this.changed();
    }

    selectTriangle(index) {
      if (index < 0 || index >= this.model.triangles.length) return;
      this.model.selectedTriangle = index;
      this.render();
    }

    addFaceFromInputs() {
      const a = Number(this.$('face-a')?.value);
      const b = Number(this.$('face-b')?.value);
      const c = Number(this.$('face-c')?.value);
      if (this.model.addTriangle(a, b, c, this.paintColor)) this.changed();
      else this.message(t('有効な異なる3頂点番号を指定してください', 'Specify three distinct valid vertex indices'), true);
    }

    flipTriangle(index) {
      if (this.model.flipTriangle(index)) this.changed();
    }

    removeTriangle(index) {
      if (this.model.removeTriangle(index)) this.changed();
    }

    /* ---- Code & JSON I/O ---- */

    async copyCode() {
      const code = this.model.toRubyCode({ standalone: this.codeMode === 'standalone' });
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(code);
        this.message(t('Rubyコードをコピーしました', 'Ruby code copied'));
      } catch (_) {
        this.message(t('コピーできませんでした。下のコード欄から選択してコピーしてください', 'Could not copy automatically. Select the code below to copy'), true);
      }
    }

    async insertCode() {
      const compiled = this.model.compile();
      if (!compiled.stats.withinLimits) {
        this.message(t('頂点・三角形・辺の上限を超えています', 'Model exceeds Game::ThreeD::Model limits'), true);
        return;
      }
      if (this.onInsertCode) await this.onInsertCode(this.model.toRubyCode({ standalone: false }));
      this.message(t('main.rb の末尾に追加しました', 'Appended to main.rb'));
    }

    async trySample() {
      const compiled = this.model.compile();
      if (!compiled.stats.withinLimits) {
        this.message(t('頂点・三角形・辺の上限を超えています', 'Model exceeds Game::ThreeD::Model limits'), true);
        return;
      }
      if (!window.confirm(t('現在の main.rb のコードを3Dモデルの実行サンプルで置き換えますか？', 'Replace main.rb with the standalone 3D model sample?'))) return;
      if (this.onReplaceCode) await this.onReplaceCode(this.model.toRubyCode({ standalone: true }));
    }

    downloadJson() {
      const filename = `${this.model.safeIdentifier()}.3d.json`;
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
        this.load(parsed);
        this.onChange();
        this.message(t('JSONを読み込みました', 'JSON loaded'));
      } catch (_) {
        this.message(t('JSONファイルを確認してください', 'Check the JSON file'), true);
      }
    }

    /* ---- Camera Basis & Hit Testing ---- */

    cameraBasis() {
      const cy = Math.cos(this.camYaw), sy = Math.sin(this.camYaw);
      const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
      return {
        right: [cy, 0, -sy],
        up: [-sy * sp, cp, -cy * sp],
        forward: [sy * cp, sp, cy * cp]
      };
    }

    canvasPoint(event) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) * (this.canvas.width / rect.width),
        y: (event.clientY - rect.top) * (this.canvas.height / rect.height)
      };
    }

    hitVertex(px, py, radius = 12) {
      let best = -1;
      let bestZ = Infinity;
      let bestDist = radius;
      for (let i = 0; i < this.projectedVerts.length; i += 1) {
        const p = this.projectedVerts[i];
        if (!p) continue;
        const d = Math.hypot(p.x - px, p.y - py);
        if (d <= radius && (d < bestDist - 2 || (Math.abs(d - bestDist) <= 2 && p.z < bestZ))) {
          best = i;
          bestZ = p.z;
          bestDist = d;
        }
      }
      return best;
    }

    hitTriangle(px, py) {
      for (let i = this.renderedTris.length - 1; i >= 0; i -= 1) {
        const tri = this.renderedTris[i];
        if (pointInTriangleAnyOrder(px, py, tri.p0, tri.p1, tri.p2)) return tri;
      }
      return null;
    }

    /* ---- Pointer & Keyboard Events ---- */

    installEvents() {
      this.canvas.addEventListener('contextmenu', (event) => event.preventDefault());

      this.canvas.addEventListener('pointerdown', (event) => {
        if (this.drag || (event.button !== 0 && event.button !== 2)) return;
        event.preventDefault();
        this.canvas.focus({ preventScroll: true });
        this.canvas.setPointerCapture(event.pointerId);
        const pt = this.canvasPoint(event);
        const hitV = this.hitVertex(pt.x, pt.y);

        // Left-dragging a vertex in 'vertex' mode moves that vertex directly!
        if (event.button === 0 && this.mode === 'vertex' && hitV >= 0) {
          this.model.selectedVertex = hitV;
          this.model.beginBatch();
          const p = this.projectedVerts[hitV];
          this.drag = {
            id: event.pointerId,
            kind: 'move-vertex',
            vertexIndex: hitV,
            startX: pt.x,
            startY: pt.y,
            originWorld: [...this.model.vertices[hitV]],
            depth: p ? p.z : this.camDist,
            moved: false
          };
          this.syncInputs();
          this.render();
          return;
        }

        this.drag = {
          id: event.pointerId,
          kind: 'orbit',
          button: event.button,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
          lastY: event.clientY,
          moved: false
        };
      });

      this.canvas.addEventListener('pointermove', (event) => {
        const pt = this.canvasPoint(event);
        if (!this.drag) {
          const hitV = this.hitVertex(pt.x, pt.y);
          if (hitV !== this.hoveredVertex) {
            this.hoveredVertex = hitV;
            this.renderCanvases();
          }
          if (this.mode === 'vertex' && hitV >= 0) this.canvas.style.cursor = 'move';
          else if ((this.mode === 'edge' || this.mode === 'face') && hitV >= 0) this.canvas.style.cursor = 'pointer';
          else if (this.mode === 'add-vertex') this.canvas.style.cursor = 'crosshair';
          else this.canvas.style.cursor = 'grab';
          return;
        }

        if (this.drag.id !== event.pointerId) return;

        if (this.drag.kind === 'move-vertex') {
          const dxPx = pt.x - this.drag.startX;
          const dyPx = pt.y - this.drag.startY;
          if (Math.hypot(dxPx, dyPx) > 2) this.drag.moved = true;
          const focal = this.canvas.height * 1.05;
          const scale = (this.orthographic ? this.camDist : this.drag.depth) / focal;
          const dxW = dxPx * scale;
          const dyW = -dyPx * scale;
          const { right, up } = this.cameraBasis();
          let dvx = right[0] * dxW + up[0] * dyW;
          let dvy = right[1] * dxW + up[1] * dyW;
          let dvz = right[2] * dxW + up[2] * dyW;
          if (this.axisLock === 'x') { dvy = 0; dvz = 0; }
          else if (this.axisLock === 'y') { dvx = 0; dvz = 0; }
          else if (this.axisLock === 'z') { dvx = 0; dvy = 0; }

          const step = event.shiftKey ? 0.25 : 0.05;
          const nx = snapCoord(this.drag.originWorld[0] + dvx, step);
          const ny = snapCoord(this.drag.originWorld[1] + dvy, step);
          const nz = snapCoord(this.drag.originWorld[2] + dvz, step);
          if (this.model.moveVertex(this.drag.vertexIndex, nx, ny, nz)) {
            this.syncInputs();
            this.renderCanvases();
          }
          return;
        }

        // Orbit drag
        const dx = event.clientX - this.drag.lastX;
        const dy = event.clientY - this.drag.lastY;
        if (Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY) > 4) {
          this.drag.moved = true;
        }
        this.drag.lastX = event.clientX;
        this.drag.lastY = event.clientY;
        if (this.drag.moved && this.drag.button === 0) {
          this.camYaw -= dx * 0.01;
          this.camPitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, this.camPitch - dy * 0.01));
          this.renderCanvases();
        }
      });

      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        this.canvas.addEventListener(ev, (event) => this.finishDrag(event));
      }

      this.canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        this.camDist = Math.max(1.8, Math.min(14, this.camDist + event.deltaY * 0.004));
        this.renderCanvases();
      }, { passive: false });

      window.addEventListener('keydown', (event) => {
        if (!this.isActive()) return;
        if (event.target && event.target.matches && event.target.matches('input, select, textarea')) return;
        const key = event.key.toLowerCase();
        if ((event.metaKey || event.ctrlKey) && key === 'z') {
          event.preventDefault();
          if (event.shiftKey) this.redo();
          else this.undo();
        } else if (event.key === 'Escape' && this.pendingVerts.length) {
          this.pendingVerts = [];
          this.render();
        }
      });
    }

    finishDrag(event) {
      if (!this.drag) return;
      const drag = this.drag;
      this.drag = null;

      if (drag.kind === 'move-vertex') {
        if (this.model.endBatch()) this.changed();
        else this.render();
        return;
      }

      if (!drag.moved && event && event.type === 'pointerup') {
        this.handleCanvasClick(event, drag.button);
      }
    }

    handleCanvasClick(event, button) {
      const pt = this.canvasPoint(event);

      if (this.mode === 'add-vertex' && button === 0) {
        const focal = this.canvas.height * 1.05;
        const scale = this.camDist / focal;
        const dxW = (pt.x - this.canvas.width * 0.5) * scale;
        const dyW = -(pt.y - this.canvas.height * 0.5) * scale;
        const { right, up } = this.cameraBasis();
        const x = snapCoord(right[0] * dxW + up[0] * dyW, 0.1);
        const y = snapCoord(right[1] * dxW + up[1] * dyW, 0.1);
        const z = snapCoord(right[2] * dxW + up[2] * dyW, 0.1);
        const idx = this.model.addVertex(x, y, z);
        if (idx >= 0) this.changed();
        else this.message(t('頂点数の上限（256）に達しています', 'Reached max 256 vertices'), true);
        return;
      }

      if (this.mode === 'edge' && button === 0) {
        const hitV = this.hitVertex(pt.x, pt.y);
        if (hitV < 0) return;
        if (!this.pendingVerts.length) {
          this.pendingVerts = [hitV];
          this.render();
        } else {
          const first = this.pendingVerts[0];
          this.pendingVerts = [];
          if (first !== hitV && this.model.toggleEdge(first, hitV)) this.changed();
          else this.render();
        }
        return;
      }

      if (this.mode === 'face' && button === 0) {
        const hitV = this.hitVertex(pt.x, pt.y);
        if (hitV < 0 || this.pendingVerts.includes(hitV)) return;
        this.pendingVerts.push(hitV);
        if (this.pendingVerts.length < 3) {
          this.render();
          return;
        }
        const [a, b, c] = this.pendingVerts;
        this.pendingVerts = [];
        // Orient newly created face toward the current camera so it is immediately visible!
        const pa = this.projectedVerts[a], pb = this.projectedVerts[b], pc = this.projectedVerts[c];
        const flip = pa && pb && pc && edge2d(pa.x, pa.y, pb.x, pb.y, pc.x, pc.y) < 0;
        if (this.model.addTriangle(a, flip ? c : b, flip ? b : c, this.paintColor)) this.changed();
        else this.render();
        return;
      }

      if (this.mode === 'paint') {
        const tri = this.hitTriangle(pt.x, pt.y);
        if (!tri) return;
        if (button === 2) {
          if (this.model.flipTriangle(tri.triIndex)) this.changed();
        } else if (button === 0) {
          if (this.model.paintTriangle(tri.triIndex, this.paintColor)) this.changed();
        }
        return;
      }

      // Default 'vertex' mode click on triangle selects it in face inspector if no vertex was hit
      if (this.mode === 'vertex' && button === 0) {
        const tri = this.hitTriangle(pt.x, pt.y);
        if (tri) {
          this.model.selectedTriangle = tri.triIndex;
          this.render();
        }
      }
    }

    /* ---- Animation & 3D Software Renderer ---- */

    startSpin() {
      if (this.rafId !== null) return;
      this.lastFrameTime = performance.now();
      const tick = (now) => {
        if (!this.autoRotate || !this.isActive()) {
          this.rafId = null;
          return;
        }
        const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
        this.lastFrameTime = now;
        this.camYaw += dt * 0.9;
        this.renderCanvases();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    stopSpin() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    projectPoint(vx, vy, vz, width, height) {
      const cy = Math.cos(this.camYaw), sy = Math.sin(this.camYaw);
      const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
      const x1 = vx * cy - vz * sy;
      const z1 = vx * sy + vz * cy;
      const y2 = vy * cp - z1 * sp;
      const z2 = vy * sp + z1 * cp + this.camDist;
      const focal = height * 1.05;
      if (this.orthographic) {
        const scale = focal / this.camDist;
        return {
          x: width * 0.5 + x1 * scale,
          y: height * 0.5 - y2 * scale,
          z: z2
        };
      }
      if (z2 <= 0.15) return null;
      return {
        x: width * 0.5 + (x1 * focal) / z2,
        y: height * 0.5 - (y2 * focal) / z2,
        z: z2
      };
    }

    renderGrid(ctx, w, h) {
      const drawSeg = (ax, ay, az, bx, by, bz, color, width = 1) => {
        const a = this.projectPoint(ax, ay, az, w, h);
        const b = this.projectPoint(bx, by, bz, w, h);
        if (!a || !b) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      };

      if (this.orthographic) {
        // Choose the principal grid plane perpendicular to the dominant camera view axis
        const { forward } = this.cameraBasis();
        const ax = Math.abs(forward[0]), ay = Math.abs(forward[1]), az = Math.abs(forward[2]);
        const extent = Math.min(20, Math.max(4, Math.ceil(this.camDist * 1.5)));
        let planeLabel = 'XY';

        if (ay >= ax && ay >= az) {
          planeLabel = 'XZ';
          for (let i = -extent * 2; i <= extent * 2; i += 1) {
            const pos = i * 0.5;
            if (i === 0) continue;
            const col = (i % 2 === 0) ? '#364b6e' : '#24334c';
            drawSeg(pos, 0, -extent, pos, 0, extent, col, 1);
            drawSeg(-extent, 0, pos, extent, 0, pos, col, 1);
          }
          drawSeg(-extent, 0, 0, extent, 0, 0, '#e06c64', 1.5); // X
          drawSeg(0, 0, -extent, 0, 0, extent, '#76a9b8', 1.5); // Z
        } else if (az >= ax && az >= ay) {
          planeLabel = 'XY';
          for (let i = -extent * 2; i <= extent * 2; i += 1) {
            const pos = i * 0.5;
            if (i === 0) continue;
            const col = (i % 2 === 0) ? '#364b6e' : '#24334c';
            drawSeg(pos, -extent, 0, pos, extent, 0, col, 1);
            drawSeg(-extent, pos, 0, extent, pos, 0, col, 1);
          }
          drawSeg(-extent, 0, 0, extent, 0, 0, '#e06c64', 1.5); // X
          drawSeg(0, -extent, 0, 0, extent, 0, '#8da56d', 1.5); // Y
        } else {
          planeLabel = 'YZ';
          for (let i = -extent * 2; i <= extent * 2; i += 1) {
            const pos = i * 0.5;
            if (i === 0) continue;
            const col = (i % 2 === 0) ? '#364b6e' : '#24334c';
            drawSeg(0, pos, -extent, 0, pos, extent, col, 1);
            drawSeg(0, -extent, pos, 0, extent, pos, col, 1);
          }
          drawSeg(0, -extent, 0, 0, extent, 0, '#8da56d', 1.5); // Y
          drawSeg(0, 0, -extent, 0, 0, extent, '#76a9b8', 1.5); // Z
        }

        // HUD label showing active orthographic plane
        ctx.font = 'bold 11px monospace';
        ctx.fillStyle = '#d4bd95';
        ctx.fillText(t(`平行投影 · ${planeLabel}平面`, `Ortho · ${planeLabel} plane`), 10, 18);
        return;
      }

      // Perspective mode: XZ floor grid at y = -1 and RGB axes
      const floorY = -1.0;
      for (let i = -3; i <= 3; i += 1) {
        drawSeg(i, floorY, -3, i, floorY, 3, '#334462', 1);
        drawSeg(-3, floorY, i, 3, floorY, i, '#334462', 1);
      }
      const origin = this.projectPoint(0, 0, 0, w, h);
      const axes = [
        [1.6, 0, 0, '#e06c64', 'X'],
        [0, 1.6, 0, '#8da56d', 'Y'],
        [0, 0, 1.6, '#76a9b8', 'Z']
      ];
      if (origin) {
        ctx.font = 'bold 11px monospace';
        for (const [ax, ay, az, color, label] of axes) {
          const tip = this.projectPoint(ax, ay, az, w, h);
          if (!tip) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(origin.x, origin.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
          ctx.fillStyle = color;
          ctx.fillText(label, tip.x + 4, tip.y + 4);
        }
      }
    }

    render() {
      this.publish();
      this.renderCanvases();
    }

    renderCanvases() {
      this.syncInputs();
      if (!this.canvas) return;
      const ctx = this.canvas.getContext('2d');
      const w = this.canvas.width;
      const h = this.canvas.height;

      ctx.fillStyle = '#1b2538';
      ctx.fillRect(0, 0, w, h);

      if (this.showGrid) {
        this.renderGrid(ctx, w, h);
      }

      const compiled = this.model.compile();
      const projected = [];
      for (let i = 0; i < this.model.vertices.length; i += 1) {
        const v = this.model.vertices[i];
        projected.push(this.projectPoint(v[0], v[1], v[2], w, h));
      }
      this.projectedVerts = projected;

      // Project & depth-sort triangles while tracking front/back visibility per edge
      const tris = [];
      const edgeVisibility = new Map();
      const markEdge = (u, v, isFront) => {
        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
        let info = edgeVisibility.get(key);
        if (!info) {
          info = { total: 0, front: 0 };
          edgeVisibility.set(key, info);
        }
        info.total += 1;
        if (isFront) info.front += 1;
      };

      for (let tIdx = 0; tIdx < this.model.triangles.length; tIdx += 1) {
        const tri = this.model.triangles[tIdx];
        const p0 = projected[tri.a], p1 = projected[tri.b], p2 = projected[tri.c];
        if (!p0 || !p1 || !p2) continue;
        const area = edge2d(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
        const backface = area <= 0.0001;
        markEdge(tri.a, tri.b, !backface);
        markEdge(tri.b, tri.c, !backface);
        markEdge(tri.c, tri.a, !backface);
        if (backface && !this.showBackfaces) continue;
        tris.push({
          triIndex: tIdx,
          p0, p1, p2,
          depth: (p0.z + p1.z + p2.z) / 3,
          color565: compiled.colors[tIdx],
          colorCss: Model3DModel.rgb565ToCss(compiled.colors[tIdx]),
          backface
        });
      }
      tris.sort((a, b) => b.depth - a.depth);
      this.renderedTris = tris;

      for (const tri of tris) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(tri.p0.x, tri.p0.y);
        ctx.lineTo(tri.p1.x, tri.p1.y);
        ctx.lineTo(tri.p2.x, tri.p2.y);
        ctx.closePath();
        if (tri.backface) {
          ctx.globalAlpha = 0.28;
          ctx.fillStyle = '#bd839b';
          ctx.fill();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = '#e9bcc5';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.fillStyle = tri.colorCss;
          ctx.fill();
          // Always show triangle subdivision boundaries with contrast against the face color
          const r = ((tri.color565 >> 11) & 31) / 31;
          const g = ((tri.color565 >> 5) & 63) / 63;
          const b = (tri.color565 & 31) / 31;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          ctx.strokeStyle = lum > 0.45 ? 'rgba(27, 37, 56, 0.42)' : 'rgba(255, 250, 240, 0.42)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        if (tri.triIndex === this.model.selectedTriangle && this.inspectTab === 'triangles') {
          ctx.globalAlpha = 1;
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = '#f4d477';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw edges (hide back-only edges when showBackfaces is off so the back of solid meshes doesn't bleed through)
      const edgeCss = Model3DModel.rgb565ToCss(compiled.edgeColor);
      for (let i = 0; i < this.model.edges.length; i += 1) {
        const [a, b] = this.model.edges[i];
        const pa = projected[a], pb = projected[b];
        if (!pa || !pb) continue;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        const vis = edgeVisibility.get(key);
        const backOnly = vis && vis.total > 0 && vis.front === 0;
        const isSel = i === this.model.selectedEdge && this.inspectTab === 'edges';
        if (backOnly && !this.showBackfaces && !isSel) continue;

        ctx.save();
        if (backOnly && !isSel) {
          ctx.globalAlpha = 0.45;
          ctx.setLineDash([4, 3]);
        }
        ctx.strokeStyle = isSel ? '#f4d477' : edgeCss;
        ctx.lineWidth = isSel ? 2.8 : 1.7;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
        ctx.restore();
      }

      // Pending edge/face connection preview lines
      if (this.pendingVerts.length >= 2) {
        const p0 = projected[this.pendingVerts[0]];
        const p1 = projected[this.pendingVerts[1]];
        if (p0 && p1) {
          ctx.strokeStyle = '#8da56d';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }

      // Draw vertex handles & optional index labels
      if (this.showVertices) {
        ctx.font = 'bold 10px monospace';
        for (let i = 0; i < projected.length; i += 1) {
          const p = projected[i];
          if (!p) continue;
          const isSelected = i === this.model.selectedVertex;
          const isPending = this.pendingVerts.includes(i);
          const isHovered = i === this.hoveredVertex;
          const r = isSelected || isPending ? 5.5 : (isHovered ? 5 : 3.6);

          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fillStyle = isPending ? '#8da56d' : (isSelected ? '#f4d477' : (isHovered ? '#fffaf0' : '#efc28f'));
          ctx.fill();
          ctx.lineWidth = isSelected || isPending ? 2 : 1.2;
          ctx.strokeStyle = '#1b2538';
          ctx.stroke();

          if (this.showVertexIds) {
            ctx.fillStyle = isSelected ? '#f4d477' : '#fffaf0cc';
            ctx.fillText(String(i), p.x + 7, p.y - 5);
          }
        }
      }
    }
  };
})();
