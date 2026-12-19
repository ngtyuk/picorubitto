'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Model3DModel = require('../../studio/model3d-model.js');

// Exact same projection & screen-space edge function as emulator/renderer3d.js
function projectPico(vx, vy, vz) {
  const focal = 228.5;
  return { x: 160 + (vx * focal) / vz, y: 120 - (vy * focal) / vz };
}
function edgePico(a, b, c) {
  return (c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x);
}

test('all presets and appended shapes compile within Game::ThreeD::Model limits', () => {
  for (const preset of Model3DModel.PRESETS) {
    const model = new Model3DModel();
    assert(model.loadPreset(preset.id));
    const c = model.compile();
    assert(c.stats.withinLimits, `preset ${preset.id} should fit limits`);
    assert.equal(c.vertices.length, c.stats.vertexCount * 3);
    assert.equal(c.indices.length, c.stats.triangleCount * 3);
    assert.equal(c.colors.length, c.stats.triangleCount);
    assert.equal(c.edges.length, c.stats.edgeCount * 2);
    assert.equal(c.stats.residentBytes, 24 * c.stats.vertexCount + 8 * c.stats.triangleCount + 4 * c.stats.edgeCount);
    for (const idx of c.indices) assert(idx >= 0 && idx < c.stats.vertexCount);
    for (const idx of c.edges) assert(idx >= 0 && idx < c.stats.vertexCount);
  }

  for (const shape of Model3DModel.SHAPES) {
    const model = new Model3DModel();
    const beforeV = model.vertices.length;
    assert(model.addShape(shape.id, '#f4d477'));
    assert(model.vertices.length > beforeV);
    assert(model.compile().stats.withinLimits);
  }
});

test('cube front faces have positive area and back faces are culled under PicoRubitto projection', () => {
  const model = new Model3DModel();
  const c = model.compile();
  let frontVisible = 0;
  let backCulled = 0;
  for (let t = 0; t < c.colors.length; t += 1) {
    const i0 = c.indices[t * 3];
    const i1 = c.indices[t * 3 + 1];
    const i2 = c.indices[t * 3 + 2];
    const z0 = c.vertices[i0 * 3 + 2];
    const z1 = c.vertices[i1 * 3 + 2];
    const z2 = c.vertices[i2 * 3 + 2];
    const p0 = projectPico(c.vertices[i0 * 3], c.vertices[i0 * 3 + 1], z0 + 4);
    const p1 = projectPico(c.vertices[i1 * 3], c.vertices[i1 * 3 + 1], z1 + 4);
    const p2 = projectPico(c.vertices[i2 * 3], c.vertices[i2 * 3 + 1], z2 + 4);
    const area = edgePico(p0, p1, p2);
    if (z0 < 0 && z1 < 0 && z2 < 0) {
      assert(area > 0, 'front face must be visible (area > 0)');
      frontVisible += 1;
    } else if (z0 > 0 && z1 > 0 && z2 > 0) {
      assert(area < 0, 'back face must be culled (area < 0)');
      backCulled += 1;
    }
  }
  assert.equal(frontVisible, 2);
  assert.equal(backCulled, 2);
});

test('vertex add, batched move, removal with index remapping, and undo/redo work cleanly', () => {
  const model = new Model3DModel();
  model.loadPreset('empty'); // 3 vertices, 1 triangle, 3 edges
  const v3 = model.addVertex(0, 0, 1);
  assert.equal(v3, 3);
  assert.equal(model.vertices.length, 4);

  model.beginBatch();
  assert(model.moveVertex(3, 0.5, 0.2, 1.0));
  assert(model.moveVertex(3, 0.75, 0.5, 1.25));
  assert(model.endBatch());
  assert.deepEqual(model.vertices[3], [0.75, 0.5, 1.25]);

  assert(model.undo());
  assert.deepEqual(model.vertices[3], [0, 0, 1]);
  assert(model.redo());
  assert.deepEqual(model.vertices[3], [0.75, 0.5, 1.25]);

  // Removing vertex 0 drops dependent triangle/edges and shifts remaining vertex indices down by 1
  assert(model.addEdge(1, 3));
  assert(model.removeVertex(0));
  assert.equal(model.vertices.length, 3);
  assert.equal(model.triangles.length, 0);
  assert(model.findEdgeIndex(0, 2) >= 0); // old (1, 3) remapped to (0, 2)
});

test('edge toggle, midpoint subdivision, and face flip/paint behave accurately', () => {
  const model = new Model3DModel();
  model.loadPreset('empty');
  assert.equal(model.triangles.length, 1);
  assert.equal(model.edges.length, 3);

  // Subdivide edge 0 (v0 -> v1) splits edge and adjacent triangle into 2 triangles
  assert(model.subdivideEdge(0));
  assert.equal(model.vertices.length, 4);
  assert.equal(model.edges.length, 4);
  assert.equal(model.triangles.length, 2);

  // Flipping triangle swaps b and c
  const before = { ...model.triangles[0] };
  assert(model.flipTriangle(0));
  assert.equal(model.triangles[0].b, before.c);
  assert.equal(model.triangles[0].c, before.b);

  // Paint triangle and toggle edge
  assert(model.paintTriangle(0, '#f4d477'));
  assert.equal(model.triangles[0].color, '#f4d477');
  assert(model.toggleEdge(2, 3)); // add
  assert(model.findEdgeIndex(2, 3) >= 0);
  assert(model.toggleEdge(2, 3)); // remove
  assert.equal(model.findEdgeIndex(2, 3), -1);

  // Serialization round-trip
  const restored = new Model3DModel(structuredClone(model.serialize()));
  assert.deepEqual(restored.vertices, model.vertices);
  assert.deepEqual(restored.edges, model.edges);
  assert.deepEqual(restored.triangles, model.triangles);
});

test('toRubyCode outputs full mesh and wireframe-only Game::ThreeD::Model cleanly', () => {
  const model = new Model3DModel();
  model.loadPreset('ship');
  const defCode = model.toRubyCode({ standalone: false });
  assert(defCode.includes('def create_ship_model'));
  assert(defCode.includes('Game::ThreeD::Model.new(vertices, indices, colors, edges,'));

  const sampleCode = model.toRubyCode({ standalone: true });
  assert(sampleCode.includes("require 'game'"));
  assert(sampleCode.includes('model = create_ship_model'));
  assert(sampleCode.includes('model.draw_instances('));

  // Wireframe-only model (0 triangles, >0 edges)
  model.loadPreset('empty');
  assert(model.removeTriangle(0));
  const wireCode = model.toRubyCode({ standalone: false });
  assert(wireCode.includes('indices = []'));
  assert(wireCode.includes('colors = []'));
  assert(wireCode.includes('edges = ['));
});
