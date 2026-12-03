const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const square = (x, z, h) => [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];
const FEATURES = [
  { name: 'Pórtico da Lisnave', tags: { man_made: 'crane' }, centre: [100, 0], rings: [square(100, 0, 20)], line: null },
  { name: 'Fragata Dom Fernando II e Glória', tags: { building: 'ship', 'ship:type': 'frigate' }, centre: [0, 0], rings: [[[-30, -5], [30, -5], [30, 5], [-30, 5]]], line: null },
  { name: 'Pilar Sul', tags: { 'bridge:support': 'pylon', building: 'service' }, centre: [0, 300], rings: [square(0, 300, 6)], line: null }
];
const { landmarkHides, axesOf } = loadModule(readFileSync(join(__dirname, '../js/landmarks.js'), 'utf8'), {
  imports: { 'three/webgpu': { Vector3: class {}, Quaternion: class {}, Matrix4: class {} }, 'three/addons/utils/BufferGeometryUtils.js': {}, './amenity-geodata.js': { LANDMARK_FEATURES: FEATURES, FOUNTAINS: [] } }
});

test('the plain boxes of modelled landmarks are hidden; the crane drops its solid collider, the rest keep theirs', () => {
  assert.equal(landmarkHides({ cx: 100, cz: 5 }).collider, false);
  assert.equal(landmarkHides({ cx: 2, cz: 1 }).collider, true);
  assert.equal(landmarkHides({ cx: 0, cz: 302 }).collider, true);
  assert.equal(landmarkHides({ cx: 50, cz: 50 }), null);
});

test('a footprint gives its long axis, length and width', () => {
  const axes = axesOf([[-30, -5], [30, -5], [30, 5], [-30, 5]]);
  assert.ok(Math.abs(Math.abs(axes.u[0]) - 1) < 1e-9);
  assert.ok(Math.abs(axes.length - 60) < 1e-9 && Math.abs(axes.width - 10) < 1e-9);
  assert.ok(Math.abs(axes.x) < 1e-9 && Math.abs(axes.z) < 1e-9);
});
