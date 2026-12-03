const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { clipRoute, pathOf, ferryState, SPEED, DWELL } = loadModule(readFileSync(join(__dirname, '../js/ferries.js'), 'utf8'), {
  filename: 'ferries.js', imports: { 'three/webgpu': {}, 'three/addons/utils/BufferGeometryUtils.js': {} }
});
const bounds = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };

test('the route is cut at the world edge and stops short of the pier', () => {
  const clipped = clipRoute([[0, -3000], [0, 500]], bounds);
  assert.ok(Math.abs(clipped[0][1] - (-960)) < 0.01, `enters at the edge, got ${clipped[0][1]}`);
  assert.ok(clipped[clipped.length - 1][1] < 500 && clipped[clipped.length - 1][1] > 450);
  assert.equal(clipRoute([[0, -3000], [0, -2000]], bounds), null, 'a route wholly outside');
});

test('a ferry sails in, waits alongside, and sails out bow first', () => {
  const path = pathOf([[0, -900], [0, 100]]);
  const leg = path.total / SPEED;
  const arriving = ferryState(path, leg / 2), berthed = ferryState(path, leg + DWELL / 2), leaving = ferryState(path, leg + DWELL + leg / 2);
  assert.ok(arriving.moving && Math.abs(arriving.z - -400) < 1e-6);
  assert.ok(!berthed.moving && berthed.z === 100);
  assert.ok(leaving.moving && Math.abs(leaving.z - -400) < 1e-6);
  assert.ok(Math.abs(Math.cos(arriving.heading) - 1) < 1e-9 && Math.abs(Math.cos(leaving.heading) + 1) < 1e-9);
});
