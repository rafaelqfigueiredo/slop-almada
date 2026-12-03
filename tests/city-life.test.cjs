const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { strikesFor, riverLane } = loadModule(readFileSync(join(__dirname, '../js/city-life.js'), 'utf8'), {
  filename: 'city-life.js', imports: { 'three/webgpu': {}, 'three/addons/utils/BufferGeometryUtils.js': {} }
});
const { hourDensity, marketBoost, setMarkets } = loadModule(readFileSync(join(__dirname, '../js/crowd-zones.js'), 'utf8'), { filename: 'crowd-zones.js' });

test('bells strike the hour twelve-hour style, silent at night', () => {
  assert.equal(strikesFor(8), 8);
  assert.equal(strikesFor(12.5), 12);
  assert.equal(strikesFor(15), 3);
  assert.equal(strikesFor(22), 10);
  assert.equal(strikesFor(23), 0);
  assert.equal(strikesFor(3), 0);
});

test('the river lane runs through the middle of the open water', () => {
  const bounds = { minX: 0, maxX: 1000, minZ: -1000, maxZ: 1000 };
  const isWater = (x, z) => z < (x > 400 && x < 500 ? -950 : -300);
  const lane = riverLane(isWater, bounds);
  assert.ok(lane.length >= 3);
  for (const [, z] of lane) assert.ok(z > -1000 && z < -300 && isWater(0, z));
});

test('the streets are busiest at the rush hours and emptiest before dawn; Sundays are calmer', () => {
  assert.ok(hourDensity(8) > 0.9 && hourDensity(18) > 0.9);
  assert.ok(hourDensity(3) < 0.1);
  assert.ok(hourDensity(8, 0) < hourDensity(8, 1));
  assert.ok(Math.abs(hourDensity(8.5) - (hourDensity(8) + hourDensity(9)) / 2) < 1e-9);
});

test('markets fill their streets on weekday mornings only', () => {
  setMarkets([{ x: 0, z: 0 }]);
  assert.ok(marketBoost(10, 10, 9, 3) > 0.5);
  assert.equal(marketBoost(10, 10, 16, 3), 0);
  assert.equal(marketBoost(10, 10, 9, 0), 0);
  assert.equal(marketBoost(500, 0, 9, 3), 0);
});
