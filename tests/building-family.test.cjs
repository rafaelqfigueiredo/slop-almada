const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));
const { FAMILY, familyOf, floorHeightOf } = loadModule(readFileSync(join(__dirname, '../js/building-family.js'), 'utf8'), {
  imports: { './random.js': random }
});
const rect = (cx, cz, w, d) => ({ outer: [{ x: cx - w / 2, z: cz - d / 2 }, { x: cx + w / 2, z: cz - d / 2 },
  { x: cx + w / 2, z: cz + d / 2 }, { x: cx - w / 2, z: cz + d / 2 }], holes: [] });
const at = (cx, cz, height, extra = {}) => ({ cx, cz, height, year: 0, polygons: [rect(cx, cz, 12, 10)], ...extra });

test('zones decide the family of low and middling buildings', () => {
  assert.equal(familyOf(at(-330, -30, 9)), FAMILY.oldTown);
  assert.equal(familyOf(at(540, -450, 10)), FAMILY.cacilhas);
  assert.equal(familyOf(at(-330, -30, 18)), FAMILY.block);
});

test('height alone makes blocks and towers outside the zones', () => {
  assert.equal(familyOf(at(-900, 900, 16)), FAMILY.block);
  assert.equal(familyOf(at(-900, 900, 40)), FAMILY.tower);
  assert.equal(familyOf(at(-330, -30, 40)), FAMILY.tower);
});

test('a surveyed decade overrides everything but the bake default', () => {
  assert.equal(familyOf(at(-900, 900, 9, { year: 1850 })), FAMILY.oldTown);
  assert.equal(familyOf(at(-330, -30, 9, { year: 1960 })), FAMILY.block);
  assert.equal(familyOf(at(-330, -30, 9, { year: 2000 })), FAMILY.tower);
  assert.equal(familyOf(at(-330, -30, 9, { year: 1930 })), FAMILY.oldTown);
});

test('large compact mid-rise footprints are blocks and the rest split between the two house families', () => {
  const big = at(-900, 900, 10, { polygons: [rect(-900, 900, 30, 20)] });
  assert.equal(familyOf(big), FAMILY.block);
  const families = new Set(Array.from({ length: 200 }, (_, i) => familyOf(at(-900 + i * 7, 900, 7))));
  assert.deepEqual([...families].sort(), [FAMILY.oldTown, FAMILY.cacilhas]);
});

test('the family is a pure function of the building', () => {
  for (let i = 0; i < 100; i++) assert.equal(familyOf(at(i * 31, i * 17, 5 + (i % 30))), familyOf(at(i * 31, i * 17, 5 + (i % 30))));
});

test('storeys fit the baked height exactly', () => {
  assert.ok(Math.abs(floorHeightOf(FAMILY.block, 15) - 3) < 1e-9);
  assert.ok(Math.abs(floorHeightOf(FAMILY.oldTown, 10) - 10 / 3) < 1e-9);
  assert.ok(floorHeightOf(FAMILY.cacilhas, 3) <= 4.2);
});
