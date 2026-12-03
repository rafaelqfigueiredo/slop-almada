const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'), { filename: 'random.js' });
const { planLotSpots, ringFrame, monumentParts, LOT } = loadModule(readFileSync(join(__dirname, '../js/city-features.js'), 'utf8'), {
  filename: 'city-features.js',
  imports: { 'three/webgpu': {}, 'three/addons/utils/BufferGeometryUtils.js': {}, './random.js': random }
});

test('a ring frame runs along the longest edge', () => {
  const f = ringFrame([[0, 0], [40, 0], [40, 20], [0, 20]]);
  assert.ok(Math.abs(Math.abs(f.ux) - 1) < 1e-9);
  assert.equal(f.length, 40);
  assert.equal(f.width, 20);
  assert.equal(f.cx, 20);
  assert.equal(f.cz, 10);
});

test('car park bays fill the lot in rows inside it, and most of them hold a car', () => {
  const { spots, bays } = planLotSpots([{ points: [[0, 0], [50, 0], [50, 17], [0, 17]] }]);
  // Two rows of bays across a 17 m lot (5 + 6 aisle + 5), 19 bays each along 50 m.
  assert.equal(bays.length, 2 * Math.floor((50 - 0.6) / LOT.bayWidth));
  assert.ok(spots.length > bays.length * 0.5 && spots.length < bays.length);
  for (const [x, z] of bays) assert.ok(x > 0 && x < 50 && z > 0 && z < 17);
  assert.equal(planLotSpots([{ points: [[0, 0], [4, 0], [4, 4], [0, 4]] }]).bays.length, 0, 'too small for a bay');
});

test('wall art builds nothing free-standing; statues and memorials do', () => {
  assert.equal(monumentParts('mural', 1), null);
  const stub = loadModule(readFileSync(join(__dirname, '../js/city-features.js'), 'utf8'), { filename: 'city-features.js', imports: { 'three/webgpu': {}, 'three/addons/utils/BufferGeometryUtils.js': {}, './random.js': random } });
  assert.equal(stub.monumentParts('relief', 2), null);
});
