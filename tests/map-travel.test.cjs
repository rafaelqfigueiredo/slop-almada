const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { resolveTravelTarget } = loadModule(readFileSync(join(__dirname, '../js/map-travel.js'), 'utf8'), { filename: 'map-travel.js' });

const bounds = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };
const streets = [{ pedestrian: false, width: 6, points: [[-100, 0], [100, 0]] }];
const water = [[[-100, -100], [100, -100], [100, -40], [-100, -40]]];
const building = { minX: 20, maxX: 40, minZ: 10, maxZ: 30 };
const isClear = (x, z) => !(x > building.minX && x < building.maxX && z > building.minZ && z < building.maxZ);
const context = { bounds, streets, water, isClear, currentHeading: 0 };

test('a walkable point is kept as it is', () => {
  const target = resolveTravelTarget({ x: -50, z: 20 }, context);
  assert.deepEqual([target.x, target.z, target.snapped], [-50, 20, null]);
});

test('a point inside a building moves to the nearest street', () => {
  const target = resolveTravelTarget({ x: 30, z: 20 }, context);
  assert.equal(target.snapped.reason, 'building');
  assert.equal(target.snapped.to, 'street');
  assert.ok(Math.abs(target.z) < 1e-9);
});

test('a point in the water moves onto land and the player faces along the street', () => {
  const target = resolveTravelTarget({ x: 10, z: -80 }, context);
  assert.equal(target.snapped.reason, 'water');
  assert.ok(Math.abs(target.z) < 1e-9);
  assert.ok(Math.abs(Math.sin(target.heading)) > 0.99);
});

test('a point outside the playable area is clamped inside it', () => {
  const target = resolveTravelTarget({ x: 500, z: 60 }, context);
  assert.equal(target.x, 100);
});
