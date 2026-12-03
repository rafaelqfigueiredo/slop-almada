const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));
const three = { Color: class Color { constructor(hex) { this.r = (hex >> 16 & 255) / 255; this.g = (hex >> 8 & 255) / 255; this.b = (hex & 255) / 255; } } };
const { SITES } = loadModule(readFileSync(join(__dirname, '../js/street-furniture.js'), 'utf8'), {
  imports: {
    'three/webgpu': three,
    'three/addons/utils/BufferGeometryUtils.js': { mergeGeometries: () => null },
    './random.js': random
  }
});
const { WORLD_BOUNDS } = loadModule(readFileSync(join(__dirname, '../js/world-config.js'), 'utf8'));

const inWorld = (x, z) => x >= WORLD_BOUNDS.minX && x <= WORLD_BOUNDS.maxX && z >= WORLD_BOUNDS.minZ && z <= WORLD_BOUNDS.maxZ;

test('each furniture site stays inside the world and keeps sane dimensions', () => {
  assert.ok(SITES.length >= 2);
  for (const site of SITES) {
    assert.ok(site.name);
    for (const row of site.bollardRows) {
      assert.ok(row.spacing >= 1.5, `${site.name} bollards closer than a stride`);
      for (const [x, z] of [row.from, row.to]) assert.ok(inWorld(x, z), `${site.name} bollard row leaves the world`);
    }
    for (const [x, z] of site.bins) assert.ok(inWorld(x, z));
    for (const t of site.terraces) {
      assert.ok(t.rows >= 1 && t.cols >= 1 && t.rows * t.cols <= 12, `${site.name} terrace size`);
      assert.ok(inWorld(t.x, t.z));
    }
    for (const m of site.monuments) assert.ok(inWorld(m.x, m.z));
  }
});

test('the ferry square carries the esplanade and its monument', () => {
  const largo = SITES.find((s) => s.name === 'Largo Alfredo Dinis');
  assert.ok(largo);
  assert.equal(largo.monuments.length, 1);
  assert.ok(largo.terraces.length >= 4);
  assert.ok(largo.bollardRows.length >= 2);
});
