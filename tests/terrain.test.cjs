const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const cols = 4, rows = 4, step = 8;
const heights = Float32Array.from({ length: cols * rows }, (_, i) => {
  const c = i % cols, r = Math.floor(i / cols);
  return c === 0 ? 0 : 5 + r;
});
const terrain = loadModule(readFileSync(join(__dirname, '../js/terrain.js'), 'utf8'), {
  imports: {
    './terrain-geodata.js': { TERRAIN_GRID: { cols, rows, step, minX: -12, minZ: -12, heights } },
    './street-geodata.js': { STREETS: [] },
    './terrain-conditioning.js': { conditionStreets: (grid) => grid.heights },
    './stairs.js': { createStairIndex: () => ({ contains: () => false }) }
  }
});

test('ground height follows the grid triangles and clamps outside it', () => {
  const scaled = (h) => 0.25 + (h - 0.25) * 0.7;
  assert.ok(Math.abs(terrain.groundHeight(-4, -12) - scaled(5)) < 1e-5);
  assert.ok(Math.abs(terrain.groundHeight(-4, 0) - scaled(5 + 1.5)) < 1e-5);
  assert.equal(terrain.groundHeight(-1000, -4), terrain.groundHeight(-12, -4));
});

test('land below sea level is water and cannot be walked on', () => {
  assert.equal(terrain.isWater(-12, -4), true);
  assert.equal(terrain.isWalkable(-12, -4), false);
  assert.equal(terrain.isWater(4, 0), false);
  assert.equal(terrain.isWalkable(4, 0), true);
});

test('slopes too steep to climb are not walkable', () => {
  const steep = loadModule(readFileSync(join(__dirname, '../js/terrain.js'), 'utf8'), {
    imports: {
      './terrain-geodata.js': { TERRAIN_GRID: { cols, rows, step, minX: -12, minZ: -12,
        heights: Float32Array.from({ length: cols * rows }, (_, i) => 5 + (i % cols) * 6) } },
      './street-geodata.js': { STREETS: [] },
      './terrain-conditioning.js': { conditionStreets: (grid) => grid.heights },
    './stairs.js': { createStairIndex: () => ({ contains: () => false }) }
    }
  });
  assert.ok(steep.groundSlope(0, 0) > steep.MAX_WALKABLE_SLOPE);
  assert.equal(steep.isWalkable(0, 0), false);
  assert.ok(terrain.groundSlope(4, 0) < terrain.MAX_WALKABLE_SLOPE);
});

test('buildings stand on the lowest ground of their outline', () => {
  const outline = [{ x: 4, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 6 }, { x: 4, z: 6 }];
  const lowest = terrain.lowestGroundUnder([{ outer: outline, holes: [] }]);
  assert.equal(lowest, Math.min(...outline.map((p) => terrain.groundHeight(p.x, p.z))));
});
