const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));
const { paintBuilding, PLASTERS } = loadModule(readFileSync(join(__dirname, '../js/building-paint.js'), 'utf8'), {
  imports: { './random.js': random }
});
const buildings = Array.from({ length: 4000 }, (_, i) => ({ cx: (i % 80) * 13.7 - 500, cz: Math.floor(i / 80) * 11.3 - 300, height: 6 + (i % 9) * 3 }));

test('a building keeps its paint, whatever else is around it', () => {
  for (const b of buildings.slice(0, 200)) assert.deepEqual(paintBuilding(b), paintBuilding({ ...b }));
});

test('azulejo is rare and never on low buildings', () => {
  const tiled = buildings.filter((b) => paintBuilding(b).style[0] > 0);
  assert.ok(tiled.length / buildings.length < 0.12 && tiled.length > 0);
  assert.ok(paintBuilding({ cx: 10, cz: 10, height: 4 }).style[0] === 0);
  assert.ok(buildings.every((b) => b.height >= 6 || paintBuilding(b).style[0] === 0));
});

test('a building steps past the plasters of the neighbours it touches', () => {
  for (const b of buildings.slice(0, 300)) {
    const { plaster } = paintBuilding(b);
    assert.notEqual(paintBuilding(b, [plaster]).plaster, plaster);
  }
  assert.ok(PLASTERS.length >= 7);
});
