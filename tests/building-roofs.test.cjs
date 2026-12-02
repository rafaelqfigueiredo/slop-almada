const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));
const family = loadModule(readFileSync(join(__dirname, '../js/building-family.js'), 'utf8'), { imports: { './random.js': random } });
const { planRoof } = loadModule(readFileSync(join(__dirname, '../js/building-roofs.js'), 'utf8'), {
  imports: { './random.js': random, './building-family.js': family }
});
const { FAMILY } = family;
const ring = (points) => points.map(([x, z]) => ({ x, z }));
const building = (outer, extra = {}) => ({ cx: 5, cz: 5, height: 9, polygons: [{ outer: ring(outer), holes: [] }], ...extra });
const rectangle = (w, d, angle = 0) => [[0, 0], [w, 0], [w, d], [0, d]].map(([x, z]) =>
  [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)]);

test('rectangles of the house families get pitched roofs, whatever their rotation', () => {
  for (const angle of [0, 0.6, 2.2]) {
    const roof = planRoof(building(rectangle(14, 8, angle)), FAMILY.oldTown);
    assert.ok(['hip', 'gable'].includes(roof.kind));
    assert.ok(roof.rise > 1 && roof.rise <= 2.6);
    assert.equal(roof.ordered.length, 4);
  }
});

test('the ridge of a hipped roof runs along the long side, a hip width short of each end', () => {
  const roof = planRoof(building(rectangle(20, 8), { cx: 500, cz: 10 }), FAMILY.cacilhas);
  assert.equal(roof.kind, 'hip');
  const [r0, r1] = roof.ridge;
  assert.ok(Math.abs(Math.hypot(r1.x - r0.x, r1.z - r0.z) - 12) < 0.01);
  assert.ok(Math.abs(r0.z - 4) < 0.01 && Math.abs(r1.z - 4) < 0.01);
});

test('square footprints get a pyramid with the ridge at the centre', () => {
  const roof = planRoof(building(rectangle(8, 8)), FAMILY.cacilhas);
  assert.equal(roof.kind, 'pyramid');
  assert.deepEqual(roof.ridge[0], roof.ridge[1]);
});

test('blocks, towers, low sheds and irregular footprints stay flat', () => {
  assert.equal(planRoof(building(rectangle(14, 8)), FAMILY.block), null);
  assert.equal(planRoof(building(rectangle(14, 8)), FAMILY.tower), null);
  assert.equal(planRoof(building(rectangle(14, 8), { height: 3 }), FAMILY.oldTown), null);
  assert.equal(planRoof(building([[0, 0], [14, 0], [14, 4], [6, 4], [6, 10], [0, 10]]), FAMILY.oldTown), null);
  assert.equal(planRoof(building(rectangle(14, 3)), FAMILY.oldTown), null);
  assert.equal(planRoof({ ...building(rectangle(14, 8)), polygons: [{ outer: ring(rectangle(14, 8)), holes: [ring(rectangle(3, 3))] }] }, FAMILY.oldTown), null);
});

test('extra vertices along a straight wall do not stop a roof', () => {
  const outer = [[0, 0], [7, 0], [14, 0], [14, 8], [0, 8]];
  assert.ok(planRoof(building(outer), FAMILY.oldTown));
});

test('the roof of a building is a pure function of the building', () => {
  const a = planRoof(building(rectangle(14, 8)), FAMILY.oldTown), b = planRoof(building(rectangle(14, 8)), FAMILY.oldTown);
  assert.deepEqual(a, b);
});
