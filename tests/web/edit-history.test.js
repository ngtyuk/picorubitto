'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const BgmModel = require('../../studio/bgm-model.js');
const Model3DModel = require('../../studio/model3d-model.js');

for (const [Model, limit] of [[BgmModel, 40], [Model3DModel, 50]]) {
  test(`${Model.name} preserves its undo limit and redo across empty batches`, () => {
    const model = new Model();
    const change = () => model instanceof BgmModel ? model.setBpm(model.bpm + 1) : model.addVertex();
    for (let i = 0; i <= limit; i++) change();
    for (let i = 0; i < limit; i++) assert.equal(model.undo(), true);
    assert.equal(model.undo(), false);
    model.beginBatch();
    model.mutate(() => false);
    assert.equal(model.endBatch(), false);
    assert.equal(model.redo(), true);
    change();
    assert.equal(model.redo(), false);
  });
}
