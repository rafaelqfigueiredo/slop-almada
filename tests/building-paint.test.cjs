const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));
const family = loadModule(readFileSync(join(__dirname, '../js/building-family.js'), 'utf8'), { imports: { './random.js': random } });
const { paintBuilding, PLASTERS } = loadModule(readFileSync(join(__dirname, '../js/building-paint.js'), 'utf8'), {
  imports: { './random.js': random, './building-family.js': family }
});
const { FAMILY } = family;
const buildings = Array.from({ length: 4000 }, (_, i) => ({ cx: (i % 80) * 13.7 - 500, cz: Math.floor(i / 80) * 11.3 - 300, height: 6 + (i % 9) * 3 }));

test('a building keeps its paint, whatever else is around it', () => {
  for (const b of buildings.slice(0, 200)) assert.deepEqual(paintBuilding(b), paintBuilding({ ...b }));
});

test('azulejo is rare, never on low buildings and only on the houses', () => {
  const tiled = buildings.filter((b) => paintBuilding(b).style[0] > 0);
  assert.ok(tiled.length / buildings.length < 0.03 && tiled.length > 0);
  assert.ok(paintBuilding({ cx: 10, cz: 10, height: 4 }).style[0] === 0);
  assert.ok(buildings.every((b) => b.height >= 6 || paintBuilding(b).style[0] === 0));
  assert.ok(tiled.every((b) => paintBuilding(b).look[0] <= FAMILY.cacilhas));
});

test('a building steps past the plasters of the neighbours it touches', () => {
  for (const b of buildings.slice(0, 300)) {
    const { plaster } = paintBuilding(b);
    assert.notEqual(paintBuilding(b, [plaster]).plaster, plaster);
  }
  assert.ok(PLASTERS.length >= 7);
});

test('every family paints from its own plasters', () => {
  for (const b of buildings.slice(0, 600)) {
    const paint = paintBuilding(b);
    assert.equal(PLASTERS[paint.plaster].family, paint.look[0]);
  }
  for (const f of Object.values(FAMILY)) assert.ok(PLASTERS.filter((p) => p.family === f).length >= 4);
});

test('external shutters are rare and blocks get roller boxes instead', () => {
  const paints = buildings.map((b) => paintBuilding(b));
  const houses = paints.filter((p) => p.look[0] <= FAMILY.cacilhas);
  assert.ok(houses.filter((p) => p.style[3] === 1).length / houses.length < 0.12);
  assert.ok(paints.filter((p) => p.look[0] === FAMILY.block).some((p) => p.style[3] === 2));
  assert.ok(paints.filter((p) => p.look[0] === FAMILY.tower).every((p) => p.style[3] === 0));
});

test('the storey height divides the building into whole storeys', () => {
  for (const b of buildings.slice(0, 400)) {
    const [, floor] = paintBuilding(b).look;
    assert.ok(Math.abs(b.height / floor - Math.round(b.height / floor)) < 1e-9);
    assert.ok(floor >= 2.7 && floor <= 4.2);
  }
});
