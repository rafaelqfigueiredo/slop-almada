const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));
const family = loadModule(readFileSync(join(__dirname, '../js/building-family.js'), 'utf8'), { imports: { './random.js': random } });
const paint = loadModule(readFileSync(join(__dirname, '../js/building-paint.js'), 'utf8'), {
  imports: { './random.js': random, './building-family.js': family, './building-levels.js': { storeyHeight: (b, fallback) => (b.levels ? b.height / b.levels : fallback) } }
});
const { OVERRIDES, overrideFor } = loadModule(readFileSync(join(__dirname, '../js/building-overrides.js'), 'utf8'), {
  imports: { './building-family.js': family }
});
const { paintBuilding } = paint;
const { FAMILY } = family;

test('every override names a real OSM way once, with world coordinates', () => {
  assert.ok(OVERRIDES.length >= 20);
  const ids = new Set();
  for (const o of OVERRIDES) {
    assert.ok(Number.isInteger(o.id) && o.id > 0, `way id of ${JSON.stringify(o)}`);
    assert.ok(!ids.has(o.id), `way ${o.id} listed twice`);
    ids.add(o.id);
    assert.ok(Number.isFinite(o.x) && Number.isFinite(o.z));
    if (o.family !== undefined) assert.ok(Object.values(FAMILY).includes(o.family));
    if (o.wall !== undefined) assert.ok(o.wall >= 0 && o.wall <= 0xffffff);
  }
});

test('a building at the surveyed centre finds its override, a street away finds none', () => {
  for (const o of OVERRIDES) {
    assert.equal(overrideFor({ cx: o.x + 0.4, cz: o.z - 0.4 }), o);
  }
  assert.equal(overrideFor({ cx: 0, cz: 0 }), null);
  const first = OVERRIDES[0];
  assert.notEqual(overrideFor({ cx: first.x + 20, cz: first.z + 20 }), first);
});

test('an override pins the wall, accent and family and silences the azulejo dice', () => {
  const b = { cx: 468.9, cz: -416.9, height: 8.25 };
  const o = overrideFor(b);
  assert.ok(o);
  const painted = paintBuilding(b, [], o.family, o);
  assert.equal(painted.wall, o.wall);
  assert.equal(painted.accent, o.accent);
  assert.equal(painted.family, o.family);
  assert.equal(painted.style[0], 0);
  assert.equal(painted.look[0], o.family);
});

test('without an override the paint is untouched', () => {
  const b = { cx: 123.5, cz: 987.5, height: 12 };
  assert.equal(overrideFor(b), null);
  assert.deepEqual(paintBuilding(b, [], undefined, null), paintBuilding(b));
});

test('neighbour avoidance still steps colours under an override', () => {
  const b = { cx: 468.9, cz: -416.9, height: 8.25 };
  const o = overrideFor(b);
  const { plaster } = paintBuilding(b, [], o.family, o);
  const stepped = paintBuilding(b, [plaster], o.family, o);
  assert.notEqual(stepped.plaster, plaster);
  assert.equal(stepped.wall, o.wall);
});
