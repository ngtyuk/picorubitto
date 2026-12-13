/* Direct vertex/edge/triangle 3D mesh editor model and Game::ThreeD::Model Ruby generator. */
(function (root) {
  'use strict';

  const SHAPES = Object.freeze([
    { id: 'box',        ja: '直方体', en: 'Box' },
    { id: 'pyramid',    ja: '四角錐', en: 'Pyramid' },
    { id: 'prism',      ja: '三角柱', en: 'Prism' },
    { id: 'octahedron', ja: '八面体', en: 'Octahedron' },
    { id: 'plane',      ja: '板',     en: 'Plane' }
  ]);

  const PALETTE = Object.freeze([
    '#cd654e', '#efc28f', '#f4d477', '#8da56d', '#355438', '#76a9b8',
    '#315c78', '#bd839b', '#75446c', '#fffaf0', '#a99a86', '#493b32'
  ]);

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round3(value) {
    const n = Math.round(Number(value) * 1000) / 1000;
    return Object.is(n, -0) ? 0 : n;
  }

  function formatNum(value) {
    const n = round3(value);
    if (Number.isInteger(n)) return String(n);
    return n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }

  function normalizeHex(value, fallback = '#cd654e') {
    if (typeof value !== 'string') return fallback;
    const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
    return match ? `#${match[1].toLowerCase()}` : fallback;
  }

  function hexToRgb565(hex) {
    const clean = normalizeHex(hex, '#ffffff').slice(1);
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const r5 = Math.floor((r * 31 + 127) / 255);
    const g6 = Math.floor((g * 63 + 127) / 255);
    const b5 = Math.floor((b * 31 + 127) / 255);
    return (r5 << 11) | (g6 << 5) | b5;
  }

  function formatHex565(value) {
    return `0x${(value & 0xffff).toString(16).padStart(4, '0')}`;
  }

  function rgb565ToCss(color) {
    const r = Math.round(((color >> 11) & 31) * 255 / 31);
    const g = Math.round(((color >> 5) & 63) * 255 / 63);
    const b = Math.round((color & 31) * 255 / 31);
    return `rgb(${r},${g},${b})`;
  }

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

  /* Ensure screen-CCW winding for PicoRubitto (+X right, +Y up, +Z forward). */
  function orientTri(verts, a, b, c, outwardNormal) {
    const cp = cross(sub(verts[b], verts[a]), sub(verts[c], verts[a]));
    return dot(cp, outwardNormal) > 0 ? [a, c, b] : [a, b, c];
  }

  function buildShapeMesh(shape, opts = {}) {
    const w = opts.w ?? 1.2, h = opts.h ?? 1.2, d = opts.d ?? 1.2;
    const ox = opts.x ?? 0, oy = opts.y ?? 0, oz = opts.z ?? 0;
    const color = normalizeHex(opts.color, '#cd654e');
    const faceColors = opts.faceColors || {};
    const verts = [];
    const triangles = [];
    const edges = [];

    const addEdge = (a, b) => edges.push([a, b]);
    const addTri = (faceIdx, a, b, c, normal) => {
      const [i0, i1, i2] = orientTri(verts, a, b, c, normal);
      triangles.push({ a: i0, b: i1, c: i2, color: normalizeHex(faceColors[faceIdx], color) });
    };
    const addQuad = (faceIdx, a, b, c, dIdx, normal) => {
      addTri(faceIdx, a, b, c, normal);
      addTri(faceIdx, a, c, dIdx, normal);
    };

    switch (shape) {
      case 'pyramid': {
        verts.push(
          [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5],
          [0, 0.5, 0]
        );
        addTri(0, 0, 1, 4, [0, 0.5, -1]);
        addTri(1, 1, 2, 4, [1, 0.5, 0]);
        addTri(2, 2, 3, 4, [0, 0.5, 1]);
        addTri(3, 3, 0, 4, [-1, 0.5, 0]);
        addQuad(4, 0, 3, 2, 1, [0, -1, 0]);
        addEdge(0, 1); addEdge(1, 2); addEdge(2, 3); addEdge(3, 0);
        addEdge(0, 4); addEdge(1, 4); addEdge(2, 4); addEdge(3, 4);
        break;
      }
      case 'prism': {
        verts.push(
          [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0, 0.5, -0.5],
          [-0.5, -0.5,  0.5], [0.5, -0.5,  0.5], [0, 0.5,  0.5]
        );
        addTri(0, 0, 1, 2, [0, 0, -1]);
        addTri(1, 4, 3, 5, [0, 0, 1]);
        addQuad(2, 1, 4, 5, 2, [1, 0.5, 0]);
        addQuad(3, 3, 0, 2, 5, [-1, 0.5, 0]);
        addQuad(4, 0, 3, 4, 1, [0, -1, 0]);
        addEdge(0, 1); addEdge(1, 2); addEdge(2, 0);
        addEdge(3, 4); addEdge(4, 5); addEdge(5, 3);
        addEdge(0, 3); addEdge(1, 4); addEdge(2, 5);
        break;
      }
      case 'octahedron': {
        verts.push(
          [0, 0.5, 0], [0, -0.5, 0],
          [-0.5, 0, 0], [0, 0, -0.5], [0.5, 0, 0], [0, 0, 0.5]
        );
        const ring = [2, 3, 4, 5];
        for (let i = 0; i < 4; i += 1) {
          const a = ring[i], b = ring[(i + 1) % 4];
          const va = verts[a], vb = verts[b];
          addTri(i, a, b, 0, [va[0] + vb[0], 0.5, va[2] + vb[2]]);
          addTri(i + 4, b, a, 1, [va[0] + vb[0], -0.5, va[2] + vb[2]]);
          addEdge(a, b); addEdge(a, 0); addEdge(a, 1);
        }
        break;
      }
      case 'plane': {
        verts.push([-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]);
        addQuad(0, 0, 1, 2, 3, [0, 1, 0]);
        addQuad(1, 0, 3, 2, 1, [0, -1, 0]);
        addEdge(0, 1); addEdge(1, 2); addEdge(2, 3); addEdge(3, 0);
        break;
      }
      case 'box':
      default: {
        verts.push(
          [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5],
          [-0.5, -0.5,  0.5], [0.5, -0.5,  0.5], [0.5, 0.5,  0.5], [-0.5, 0.5,  0.5]
        );
        addQuad(0, 0, 1, 2, 3, [0, 0, -1]);
        addQuad(1, 5, 4, 7, 6, [0, 0, 1]);
        addQuad(2, 3, 2, 6, 7, [0, 1, 0]);
        addQuad(3, 4, 5, 1, 0, [0, -1, 0]);
        addQuad(4, 1, 5, 6, 2, [1, 0, 0]);
        addQuad(5, 4, 0, 3, 7, [-1, 0, 0]);
        addEdge(0, 1); addEdge(1, 2); addEdge(2, 3); addEdge(3, 0);
        addEdge(4, 5); addEdge(5, 6); addEdge(6, 7); addEdge(7, 4);
        addEdge(0, 4); addEdge(1, 5); addEdge(2, 6); addEdge(3, 7);
        break;
      }
    }

    const scaled = verts.map(([vx, vy, vz]) => [
      round3(vx * w + ox),
      round3(vy * h + oy),
      round3(vz * d + oz)
    ]);
    return { vertices: scaled, triangles, edges };
  }

  function makeStarshipMesh() {
    // Crisp, hand-crafted low-poly starship with shared vertices so every vertex/edge is editable!
    const vertices = [
      [ 0.0,  0.0,  1.5], // 0: nose tip
      [-0.5, -0.2, -0.6], // 1: hull bottom-left
      [ 0.5, -0.2, -0.6], // 2: hull bottom-right
      [ 0.0,  0.45, -0.4],// 3: cockpit peak
      [ 0.0, -0.25, 0.2], // 4: belly center
      [-1.5, -0.15, -0.8],// 5: left wing tip
      [ 1.5, -0.15, -0.8],// 6: right wing tip
      [-0.45, 0.05, 0.2], // 7: left wing root front
      [ 0.45, 0.05, 0.2]  // 8: right wing root front
    ];
    const triangles = [];
    const addTri = (a, b, c, normal, color) => {
      const [i0, i1, i2] = orientTri(vertices, a, b, c, normal);
      triangles.push({ a: i0, b: i1, c: i2, color });
    };
    // Fuselage top
    addTri(0, 7, 3, [-0.4, 0.8, 0.2], '#fffaf0');
    addTri(0, 3, 8, [ 0.4, 0.8, 0.2], '#fffaf0');
    addTri(7, 1, 3, [-0.7, 0.5, -0.2], '#76a9b8');
    addTri(3, 2, 8, [ 0.7, 0.5, -0.2], '#76a9b8');
    // Fuselage bottom
    addTri(0, 4, 7, [-0.5, -0.8, 0.2], '#a99a86');
    addTri(0, 8, 4, [ 0.5, -0.8, 0.2], '#a99a86');
    addTri(4, 1, 7, [-0.5, -0.8, -0.2], '#a99a86');
    addTri(4, 8, 2, [ 0.5, -0.8, -0.2], '#a99a86');
    addTri(4, 2, 1, [ 0, -1, 0], '#a99a86');
    // Rear engine plate
    addTri(1, 2, 3, [ 0, 0, -1], '#cd654e');
    // Left & right wings (double-sided)
    addTri(7, 5, 1, [ 0,  1, 0], '#efc28f');
    addTri(7, 1, 5, [ 0, -1, 0], '#cd654e');
    addTri(8, 2, 6, [ 0,  1, 0], '#efc28f');
    addTri(8, 6, 2, [ 0, -1, 0], '#cd654e');

    const edges = [
      [0, 3], [0, 7], [0, 8], [0, 4],
      [3, 7], [3, 8], [3, 1], [3, 2],
      [1, 2], [1, 7], [2, 8], [4, 1], [4, 2], [4, 7], [4, 8],
      [7, 5], [5, 1], [8, 6], [6, 2]
    ];
    return { vertices, triangles, edges };
  }

  function makeHouseMesh() {
    const vertices = [
      [-0.7, -0.6, -0.6], // 0
      [ 0.7, -0.6, -0.6], // 1
      [ 0.7,  0.3, -0.6], // 2
      [-0.7,  0.3, -0.6], // 3
      [-0.7, -0.6,  0.6], // 4
      [ 0.7, -0.6,  0.6], // 5
      [ 0.7,  0.3,  0.6], // 6
      [-0.7,  0.3,  0.6], // 7
      [ 0.0,  0.95, -0.6],// 8: front gable peak
      [ 0.0,  0.95,  0.6] // 9: back gable peak
    ];
    const triangles = [];
    const addTri = (a, b, c, normal, color) => {
      const [i0, i1, i2] = orientTri(vertices, a, b, c, normal);
      triangles.push({ a: i0, b: i1, c: i2, color });
    };
    const addQuad = (a, b, c, d, normal, color) => {
      addTri(a, b, c, normal, color);
      addTri(a, c, d, normal, color);
    };
    addQuad(0, 1, 2, 3, [0, 0, -1], '#fffaf0'); // front wall
    addTri(3, 2, 8, [0, 0, -1], '#efc28f');     // front gable
    addQuad(5, 4, 7, 6, [0, 0, 1], '#fffaf0');  // back wall
    addTri(6, 7, 9, [0, 0, 1], '#efc28f');      // back gable
    addQuad(1, 5, 6, 2, [1, 0, 0], '#f4e6cc');  // right wall
    addQuad(4, 0, 3, 7, [-1, 0, 0], '#f4e6cc'); // left wall
    addQuad(4, 5, 1, 0, [0, -1, 0], '#a99a86'); // floor
    addQuad(2, 6, 9, 8, [1, 1, 0], '#cd654e');  // right roof
    addQuad(7, 3, 8, 9, [-1, 1, 0], '#cd654e'); // left roof

    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
      [3, 8], [2, 8], [7, 9], [6, 9], [8, 9]
    ];
    return { vertices, triangles, edges };
  }

  function makeRubyMesh() {
    // Classic faceted Ruby gem cut: hexagonal table, sloped crown, pointed pavilion.
    const sides = 6;
    const topR = 0.56;
    const midR = 0.96;
    const topY = 0.52;
    const midY = 0.16;
    const botY = -0.86;
    const vertices = [];

    // 0..5: top table ring, 6..11: girdle ring, 12: bottom culet
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2;
      vertices.push([round3(Math.cos(a) * topR), topY, round3(Math.sin(a) * topR)]);
    }
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2;
      vertices.push([round3(Math.cos(a) * midR), midY, round3(Math.sin(a) * midR)]);
    }
    vertices.push([0, botY, 0]);
    const bot = sides * 2;

    const triangles = [];
    const addTri = (a, b, c, normal, color) => {
      const [i0, i1, i2] = orientTri(vertices, a, b, c, normal);
      triangles.push({ a: i0, b: i1, c: i2, color });
    };

    // Flat top table (fan from vertex 0)
    for (let i = 1; i < sides - 1; i += 1) {
      addTri(0, i, i + 1, [0, 1, 0], '#f06c7a');
    }

    const crownColors = ['#e03546', '#f25c6b', '#cc2436', '#e03546', '#f25c6b', '#cc2436'];
    const pavilionColors = ['#b51d2e', '#941625', '#c82638', '#b51d2e', '#941625', '#c82638'];
    const edges = [];

    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      const midA = ((i + 0.5) / sides) * Math.PI * 2;
      const nx = Math.cos(midA);
      const nz = Math.sin(midA);

      // Crown quad (two triangles)
      addTri(i, next, sides + next, [nx, 0.7, nz], crownColors[i]);
      addTri(i, sides + next, sides + i, [nx, 0.7, nz], crownColors[i]);

      // Pavilion triangle converging to bottom tip
      addTri(sides + i, sides + next, bot, [nx, -0.5, nz], pavilionColors[i]);

      // Crisp gem cut edges
      edges.push([i, next], [sides + i, sides + next], [i, sides + i], [sides + i, bot]);
    }

    return { vertices, triangles, edges };
  }

  const PRESETS = Object.freeze([
    {
      id: 'cube', ja: '立方体', en: 'Cube', name: 'cube', edgeColor: '#493b32',
      build: () => buildShapeMesh('box', { w: 1.4, h: 1.4, d: 1.4, color: '#a99a86', faceColors: { 2: '#8da56d' } })
    },
    {
      id: 'pyramid', ja: '四角錐', en: 'Pyramid', name: 'pyramid', edgeColor: '#493b32',
      build: () => buildShapeMesh('pyramid', { w: 1.5, h: 1.4, d: 1.5, color: '#efc28f' })
    },
    {
      id: 'ruby', ja: 'Ruby', en: 'Ruby', name: 'ruby', edgeColor: '#ffd6dc',
      build: makeRubyMesh
    },
    {
      id: 'ship', ja: '宇宙船', en: 'Starship', name: 'ship', edgeColor: '#315c78',
      build: makeStarshipMesh
    },
    {
      id: 'house', ja: '家', en: 'House', name: 'house', edgeColor: '#493b32',
      build: makeHouseMesh
    },
    {
      id: 'empty', ja: '空（3頂点）', en: 'Blank (3 verts)', name: 'custom', edgeColor: '#fffaf0',
      build: () => ({
        vertices: [[-0.8, -0.5, 0], [0.8, -0.5, 0], [0, 0.8, 0]],
        triangles: [{ a: 0, b: 1, c: 2, color: '#8da56d' }],
        edges: [[0, 1], [1, 2], [2, 0]]
      })
    }
  ]);

  function edgeKey(a, b) {
    return a < b ? `${a}:${b}` : `${b}:${a}`;
  }

  class Model3DModel {
    static MAX_VERTICES = 256;
    static MAX_TRIANGLES = 1024;
    static MAX_EDGES = 2048;
    static MAX_HISTORY = 50;
    static SHAPES = SHAPES;
    static PALETTE = PALETTE;
    static PRESETS = PRESETS;
    static hexToRgb565 = hexToRgb565;
    static formatHex565 = formatHex565;
    static rgb565ToCss = rgb565ToCss;

    constructor(data = {}) {
      this.name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'cube';
      this.edgeColor = normalizeHex(data.edgeColor, '#493b32');
      this.depthTest = data.depthTest !== false;
      this.vertices = [];
      this.triangles = [];
      this.edges = [];
      this.selectedVertex = 0;
      this.selectedEdge = -1;
      this.selectedTriangle = -1;
      this.undoStack = [];
      this.redoStack = [];
      this.batch = null;

      if (Array.isArray(data.vertices) && data.vertices.length) {
        this.loadDirectMesh(data);
      } else {
        const initial = PRESETS[0].build();
        this.vertices = initial.vertices;
        this.triangles = initial.triangles;
        this.edges = initial.edges;
      }
      this.clampSelections();
    }

    loadDirectMesh(data) {
      const verts = [];
      for (const v of data.vertices) {
        if (verts.length >= Model3DModel.MAX_VERTICES) break;
        if (!Array.isArray(v) || v.length < 3) continue;
        const x = Number(v[0]), y = Number(v[1]), z = Number(v[2]);
        if (![x, y, z].every(Number.isFinite)) continue;
        verts.push([round3(clamp(x, -32768, 32768)), round3(clamp(y, -32768, 32768)), round3(clamp(z, -32768, 32768))]);
      }
      if (!verts.length) {
        const fallback = PRESETS[0].build();
        this.vertices = fallback.vertices;
        this.triangles = fallback.triangles;
        this.edges = fallback.edges;
        return;
      }
      this.vertices = verts;
      const vCount = verts.length;

      const tris = [];
      for (const t of (Array.isArray(data.triangles) ? data.triangles : [])) {
        if (tris.length >= Model3DModel.MAX_TRIANGLES) break;
        if (!t || typeof t !== 'object') continue;
        const a = Math.round(Number(t.a)), b = Math.round(Number(t.b)), c = Math.round(Number(t.c));
        if (![a, b, c].every((n) => Number.isInteger(n) && n >= 0 && n < vCount)) continue;
        if (a === b || b === c || a === c) continue;
        tris.push({ a, b, c, color: normalizeHex(t.color, '#cd654e') });
      }
      this.triangles = tris;

      const seenEdges = new Set();
      const edges = [];
      for (const e of (Array.isArray(data.edges) ? data.edges : [])) {
        if (edges.length >= Model3DModel.MAX_EDGES) break;
        if (!Array.isArray(e) || e.length < 2) continue;
        const a = Math.round(Number(e[0])), b = Math.round(Number(e[1]));
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a >= vCount || b >= vCount || a === b) continue;
        const key = edgeKey(a, b);
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        edges.push([a, b]);
      }
      this.edges = edges;
    }

    clampSelections() {
      if (this.selectedVertex >= this.vertices.length) this.selectedVertex = this.vertices.length - 1;
      if (this.selectedVertex < -1) this.selectedVertex = -1;
      if (this.selectedEdge >= this.edges.length) this.selectedEdge = this.edges.length - 1;
      if (this.selectedTriangle >= this.triangles.length) this.selectedTriangle = this.triangles.length - 1;
    }

    snapshot() {
      return {
        edgeColor: this.edgeColor,
        depthTest: this.depthTest,
        selectedVertex: this.selectedVertex,
        selectedEdge: this.selectedEdge,
        selectedTriangle: this.selectedTriangle,
        vertices: this.vertices.map((v) => [v[0], v[1], v[2]]),
        triangles: this.triangles.map((t) => ({ a: t.a, b: t.b, c: t.c, color: t.color })),
        edges: this.edges.map((e) => [e[0], e[1]])
      };
    }

    restore(snap) {
      this.edgeColor = snap.edgeColor;
      this.depthTest = snap.depthTest;
      this.selectedVertex = snap.selectedVertex;
      this.selectedEdge = snap.selectedEdge;
      this.selectedTriangle = snap.selectedTriangle;
      this.vertices = snap.vertices.map((v) => [v[0], v[1], v[2]]);
      this.triangles = snap.triangles.map((t) => ({ a: t.a, b: t.b, c: t.c, color: t.color }));
      this.edges = snap.edges.map((e) => [e[0], e[1]]);
    }

    serialize() {
      return {
        version: 2,
        name: this.name,
        edgeColor: this.edgeColor,
        depthTest: this.depthTest,
        vertices: this.vertices.map((v) => [v[0], v[1], v[2]]),
        triangles: this.triangles.map((t) => ({ a: t.a, b: t.b, c: t.c, color: t.color })),
        edges: this.edges.map((e) => [e[0], e[1]])
      };
    }

    remember(before) {
      this.undoStack.push(before);
      this.redoStack = [];
      while (this.undoStack.length > Model3DModel.MAX_HISTORY) this.undoStack.shift();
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

    /* ---- Vertex operations ---- */

    addVertex(x = 0, y = 0, z = 0) {
      if (this.vertices.length >= Model3DModel.MAX_VERTICES) return -1;
      return this.mutate(() => {
        const idx = this.vertices.length;
        this.vertices.push([
          round3(clamp(Number(x) || 0, -32768, 32768)),
          round3(clamp(Number(y) || 0, -32768, 32768)),
          round3(clamp(Number(z) || 0, -32768, 32768))
        ]);
        this.selectedVertex = idx;
        return idx;
      });
    }

    duplicateVertex(index = this.selectedVertex) {
      if (index < 0 || index >= this.vertices.length || this.vertices.length >= Model3DModel.MAX_VERTICES) return -1;
      const [x, y, z] = this.vertices[index];
      return this.addVertex(x + 0.3, y, z);
    }

    moveVertex(index, x, y, z) {
      if (index < 0 || index >= this.vertices.length) return false;
      const nx = round3(clamp(Number(x), -32768, 32768));
      const ny = round3(clamp(Number(y), -32768, 32768));
      const nz = round3(clamp(Number(z), -32768, 32768));
      if (![nx, ny, nz].every(Number.isFinite)) return false;
      const cur = this.vertices[index];
      if (cur[0] === nx && cur[1] === ny && cur[2] === nz) return false;
      return this.mutate(() => {
        this.vertices[index] = [nx, ny, nz];
        return true;
      });
    }

    removeVertex(index = this.selectedVertex) {
      if (this.vertices.length <= 1 || index < 0 || index >= this.vertices.length) return false;
      return this.mutate(() => {
        this.vertices.splice(index, 1);
        const remap = (i) => (i > index ? i - 1 : i);
        this.triangles = this.triangles
          .filter((t) => t.a !== index && t.b !== index && t.c !== index)
          .map((t) => ({ a: remap(t.a), b: remap(t.b), c: remap(t.c), color: t.color }));
        this.edges = this.edges
          .filter((e) => e[0] !== index && e[1] !== index)
          .map((e) => [remap(e[0]), remap(e[1])]);
        this.clampSelections();
        return true;
      });
    }

    /* ---- Edge operations ---- */

    findEdgeIndex(a, b) {
      const target = edgeKey(a, b);
      return this.edges.findIndex((e) => edgeKey(e[0], e[1]) === target);
    }

    addEdge(a, b) {
      const ia = Math.round(Number(a)), ib = Math.round(Number(b));
      if (!Number.isInteger(ia) || !Number.isInteger(ib)) return false;
      if (ia < 0 || ib < 0 || ia >= this.vertices.length || ib >= this.vertices.length || ia === ib) return false;
      if (this.findEdgeIndex(ia, ib) >= 0 || this.edges.length >= Model3DModel.MAX_EDGES) return false;
      return this.mutate(() => {
        this.edges.push([ia, ib]);
        this.selectedEdge = this.edges.length - 1;
        return true;
      });
    }

    toggleEdge(a, b) {
      const idx = this.findEdgeIndex(a, b);
      if (idx >= 0) return this.removeEdge(idx);
      return this.addEdge(a, b);
    }

    removeEdge(index) {
      if (index < 0 || index >= this.edges.length) return false;
      return this.mutate(() => {
        this.edges.splice(index, 1);
        this.clampSelections();
        return true;
      });
    }

    subdivideEdge(index) {
      if (index < 0 || index >= this.edges.length) return false;
      if (this.vertices.length >= Model3DModel.MAX_VERTICES || this.edges.length + 1 > Model3DModel.MAX_EDGES) return false;
      return this.mutate(() => {
        const [a, b] = this.edges[index];
        const va = this.vertices[a], vb = this.vertices[b];
        const midIdx = this.vertices.length;
        this.vertices.push([
          round3((va[0] + vb[0]) * 0.5),
          round3((va[1] + vb[1]) * 0.5),
          round3((va[2] + vb[2]) * 0.5)
        ]);
        // Replace edge [a, b] with [a, mid] and [mid, b]
        this.edges.splice(index, 1, [a, midIdx], [midIdx, b]);
        // Split any triangles sharing edge (a, b) into two triangles preserving winding
        const nextTris = [];
        for (const t of this.triangles) {
          const verts = [t.a, t.b, t.c];
          const posA = verts.indexOf(a);
          const posB = verts.indexOf(b);
          if (posA >= 0 && posB >= 0 && nextTris.length + 2 <= Model3DModel.MAX_TRIANGLES) {
            const pairs = [[t.a, t.b, t.c], [t.b, t.c, t.a], [t.c, t.a, t.b]];
            const match = pairs.find(([p, q]) => (p === a && q === b) || (p === b && q === a));
            if (match) {
              const [p, q, r] = match;
              nextTris.push({ a: p, b: midIdx, c: r, color: t.color });
              nextTris.push({ a: midIdx, b: q, c: r, color: t.color });
              continue;
            }
          }
          nextTris.push(t);
        }
        this.triangles = nextTris;
        this.selectedVertex = midIdx;
        this.selectedEdge = index;
        return true;
      });
    }

    generateEdgesFromTriangles() {
      const seen = new Set(this.edges.map((e) => edgeKey(e[0], e[1])));
      const additions = [];
      for (const t of this.triangles) {
        for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
          const key = edgeKey(u, v);
          if (!seen.has(key) && this.edges.length + additions.length < Model3DModel.MAX_EDGES) {
            seen.add(key);
            additions.push([u, v]);
          }
        }
      }
      if (!additions.length) return false;
      return this.mutate(() => {
        this.edges.push(...additions);
        return true;
      });
    }

    clearEdges() {
      if (!this.edges.length) return false;
      return this.mutate(() => {
        this.edges = [];
        this.selectedEdge = -1;
        return true;
      });
    }

    /* ---- Triangle (face) operations ---- */

    addTriangle(a, b, c, color = '#cd654e') {
      const ia = Math.round(Number(a)), ib = Math.round(Number(b)), ic = Math.round(Number(c));
      if (![ia, ib, ic].every((n) => Number.isInteger(n) && n >= 0 && n < this.vertices.length)) return false;
      if (ia === ib || ib === ic || ia === ic) return false;
      if (this.triangles.length >= Model3DModel.MAX_TRIANGLES) return false;
      return this.mutate(() => {
        this.triangles.push({ a: ia, b: ib, c: ic, color: normalizeHex(color, '#cd654e') });
        this.selectedTriangle = this.triangles.length - 1;
        // Also ensure edges exist if there is budget
        const seen = new Set(this.edges.map((e) => edgeKey(e[0], e[1])));
        for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]]) {
          const k = edgeKey(u, v);
          if (!seen.has(k) && this.edges.length < Model3DModel.MAX_EDGES) {
            seen.add(k);
            this.edges.push([u, v]);
          }
        }
        return true;
      });
    }

    paintTriangle(index, color) {
      if (index < 0 || index >= this.triangles.length) return false;
      const next = normalizeHex(color, this.triangles[index].color);
      if (this.triangles[index].color === next) return false;
      return this.mutate(() => {
        this.triangles[index].color = next;
        this.selectedTriangle = index;
        return true;
      });
    }

    flipTriangle(index) {
      if (index < 0 || index >= this.triangles.length) return false;
      return this.mutate(() => {
        const t = this.triangles[index];
        const tmp = t.b;
        t.b = t.c;
        t.c = tmp;
        this.selectedTriangle = index;
        return true;
      });
    }

    removeTriangle(index) {
      if (index < 0 || index >= this.triangles.length) return false;
      return this.mutate(() => {
        this.triangles.splice(index, 1);
        this.clampSelections();
        return true;
      });
    }

    /* ---- Shape insertion & presets ---- */

    addShape(shape, color = '#cd654e') {
      const mesh = buildShapeMesh(shape, { w: 1.0, h: 1.0, d: 1.0, color });
      if (this.vertices.length + mesh.vertices.length > Model3DModel.MAX_VERTICES) return false;
      if (this.triangles.length + mesh.triangles.length > Model3DModel.MAX_TRIANGLES) return false;
      if (this.edges.length + mesh.edges.length > Model3DModel.MAX_EDGES) return false;
      return this.mutate(() => {
        const base = this.vertices.length;
        for (const v of mesh.vertices) this.vertices.push(v);
        for (const t of mesh.triangles) this.triangles.push({ a: base + t.a, b: base + t.b, c: base + t.c, color: t.color });
        for (const e of mesh.edges) this.edges.push([base + e[0], base + e[1]]);
        this.selectedVertex = base;
        return true;
      });
    }

    loadPreset(presetId) {
      const preset = PRESETS.find((p) => p.id === presetId);
      if (!preset) return false;
      return this.mutate(() => {
        const built = preset.build();
        this.name = preset.name;
        this.edgeColor = normalizeHex(preset.edgeColor, '#493b32');
        this.depthTest = true;
        this.vertices = built.vertices.map((v) => [v[0], v[1], v[2]]);
        this.triangles = built.triangles.map((t) => ({ a: t.a, b: t.b, c: t.c, color: t.color }));
        this.edges = built.edges.map((e) => [e[0], e[1]]);
        this.selectedVertex = 0;
        this.selectedEdge = -1;
        this.selectedTriangle = -1;
        return true;
      });
    }

    setEdgeColor(color) {
      const next = normalizeHex(color, this.edgeColor);
      if (next === this.edgeColor) return false;
      return this.mutate(() => { this.edgeColor = next; return true; });
    }

    setDepthTest(enabled) {
      const next = !!enabled;
      if (next === this.depthTest) return false;
      return this.mutate(() => { this.depthTest = next; return true; });
    }

    /* ---- Compile to flat Game::ThreeD::Model arrays ---- */

    compile() {
      const vertices = [];
      for (const v of this.vertices) vertices.push(v[0], v[1], v[2]);

      const indices = [];
      const colors = [];
      for (const t of this.triangles) {
        indices.push(t.a, t.b, t.c);
        colors.push(hexToRgb565(t.color));
      }

      const edges = [];
      for (const e of this.edges) edges.push(e[0], e[1]);

      const vertexCount = this.vertices.length;
      const triangleCount = this.triangles.length;
      const edgeCount = this.edges.length;
      const residentBytes = 24 * vertexCount + 8 * triangleCount + 4 * edgeCount;
      const withinLimits = vertexCount >= 1 &&
        vertexCount <= Model3DModel.MAX_VERTICES &&
        triangleCount <= Model3DModel.MAX_TRIANGLES &&
        edgeCount <= Model3DModel.MAX_EDGES;

      return {
        vertices,
        indices,
        colors,
        edges,
        edgeColor: hexToRgb565(this.edgeColor),
        depthTest: this.depthTest,
        stats: { vertexCount, triangleCount, edgeCount, residentBytes, withinLimits }
      };
    }

    safeIdentifier() {
      const slug = this.name.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
      if (!slug) return 'my_model';
      return /^[0-9]/.test(slug) ? `model_${slug}` : slug;
    }

    toRubyCode(options = {}) {
      const standalone = !!options.standalone;
      const compiled = this.compile();
      const id = this.safeIdentifier();

      const formatRows = (arr, perRow, formatter) => {
        if (!arr.length) return '';
        const rows = [];
        for (let i = 0; i < arr.length; i += perRow) {
          rows.push('    ' + arr.slice(i, i + perRow).map(formatter).join(', '));
        }
        return rows.join(',\n');
      };

      const lines = [];
      if (standalone) {
        lines.push("require 'game'", 'Game.init', '');
      }
      lines.push(
        `# 3D Model: ${id} (${compiled.stats.vertexCount} vertices, ${compiled.stats.triangleCount} triangles, ${compiled.stats.edgeCount} edges)`,
        `def create_${id}_model`,
        '  vertices = [',
        formatRows(compiled.vertices, 9, formatNum),
        '  ]'
      );

      if (compiled.indices.length) {
        lines.push(
          '  indices = [',
          formatRows(compiled.indices, 12, String),
          '  ]',
          '  colors = [',
          formatRows(compiled.colors, 8, formatHex565),
          '  ]'
        );
      } else {
        lines.push('  indices = []', '  colors = []');
      }

      if (compiled.edges.length) {
        lines.push(
          '  edges = [',
          formatRows(compiled.edges, 12, String),
          '  ]',
          `  Game::ThreeD::Model.new(vertices, indices, colors, edges, ${formatHex565(compiled.edgeColor)}, ${compiled.depthTest})`
        );
      } else {
        lines.push('  Game::ThreeD::Model.new(vertices, indices, colors)');
      }
      lines.push('end');

      if (standalone) {
        lines.push(
          '',
          `model = create_${id}_model`,
          'Game::ThreeD.set_resolution(160, 120)',
          'Game::ThreeD.set_camera(0, 0.8, -4.5, 0, -0.15, 65, 0.1, 100)',
          'angle = 0.0',
          '',
          'loop do',
          '  Game::Display.clear(0x10a5)',
          '  Game::ThreeD.begin_frame',
          '  model.draw_instances([0, 0, 0, angle, 0, 0, 1, 1, 1])',
          '  Game::Display.present',
          '  angle += 0.04',
          '  Game.tick(30)',
          'end'
        );
      }

      return lines.join('\n') + '\n';
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = Model3DModel;
  else root.Model3DModel = Model3DModel;
})(typeof window !== 'undefined' ? window : globalThis);
