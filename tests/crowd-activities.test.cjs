const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { buildActivitySpots, busy, openBy } = loadModule(readFileSync(join(__dirname, '../js/crowd-activities.js'), 'utf8'), {
  filename: 'crowd-activities.js', imports: { './opening-hours.js': { parseOpeningHours: () => null } }
});
const q = (yaw) => ({ y: Math.sin(yaw / 2), w: Math.cos(yaw / 2) });

test('busy picks the peak of the spans the hour falls in, else the base', () => {
  assert.equal(busy(13, [[12, 14, 0.8], [18, 21, 0.6]], 0.2), 0.8);
  assert.equal(busy(16, [[12, 14, 0.8]], 0.2), 0.2);
  assert.equal(busy(23.5, [[22, 2, 0.5]], 0), 0.5, 'spans past midnight');
});

test('open by the real hours when known, else by the fallback', () => {
  const mask = (1 << 9) | (1 << 10);
  assert.equal(openBy(mask, [0, 24])(9.5), 1);
  assert.equal(openBy(mask, [0, 24])(12), 0);
  assert.equal(openBy(null, [9, 20])(12), 1);
  assert.equal(openBy(null, [9, 20])(21), 0);
});

test('four chairs round each café table, facing it, empty when the café is closed; two places per bench', () => {
  const table = { kind: 'cafeTable', x: 10, z: 10, quaternion: q(0), knocked: false };
  const bench = { kind: 'bench', x: 0, z: 0, quaternion: q(Math.PI / 2), knocked: false };
  const { spots } = buildActivitySpots({ props: [table, bench], groundHeight: () => 0, cafeHours: () => 1 << 13 });
  const chairs = spots.filter((s) => s.pose?.hands === 'table');
  assert.equal(chairs.length, 4);
  for (const c of chairs) {
    assert.ok(Math.abs(Math.hypot(c.x - 10, c.z - 10) - 0.62) < 1e-9);
    assert.ok(Math.cos(c.yaw - Math.atan2(10 - c.x, 10 - c.z)) > 0.999, 'faces the table');
    assert.ok(c.chance(13.5) > 0);
    assert.equal(c.chance(20), 0, 'closed at 20:00 by its hours');
  }
  assert.equal(spots.filter((s) => s.pose?.hands === 'lap').length, 2);
  table.knocked = true;
  assert.equal(chairs[0].valid(), false, 'a knocked table ends the sitting');
});

test('bus stops, playgrounds and school gates have their own people and hours', () => {
  const { spots } = buildActivitySpots({
    busStops: [{ x: 0, z: 0, heading: 0, tx: 1, tz: 0 }],
    city: { playgrounds: [{ points: [[0, 0], [10, 0], [10, 10]] }], institutions: [[50, 50, 'Escola', 'school'], [80, 80, 'Clínica', 'clinic']] },
    groundHeight: () => 0
  });
  assert.ok(spots.some((s) => s.tag === 'bus:0'));
  assert.ok(spots.filter((s) => s.who === 'child' && s.kind === 'wander').length >= 5);
  const gate = spots.filter((s) => Math.hypot(s.x - 50, s.z - 50) < 5);
  assert.equal(gate.length, 6);
  assert.ok(gate[0].chance(8.5) > 0.5 && gate[0].chance(11) === 0);
  assert.equal(spots.filter((s) => Math.hypot(s.x - 80, s.z - 80) < 5).length, 0, 'no gate crowd at a clinic');
});
