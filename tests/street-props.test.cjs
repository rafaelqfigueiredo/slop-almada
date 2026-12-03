const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');
const { mulberry32 } = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'));

// Where the bins and ecopontos go (planStreetProps), on a plain street layout.
const { planStreetProps, KINDS } = loadModule(readFileSync(join(__dirname, '../js/street-props.js'), 'utf8'), {
  imports: { 'three/webgpu': {}, 'three/addons/utils/BufferGeometryUtils.js': {}, './random.js': { mulberry32 } }
});

const road = (width, walk, length = 600) => ({ street: { width, points: [[0, 0], [length, 0]] }, half: width / 2, walk });

test('bins line both pavements at the kerb, ecopontos only where the pavement is wide enough', () => {
  const narrow = planStreetProps({ roads: [road(6, 1.6)], ok: () => true });
  const wide = planStreetProps({ roads: [road(9, 2.1)], ok: () => true });
  const kinds = (plan) => plan.reduce((n, p) => ({ ...n, [p.kind]: (n[p.kind] || 0) + 1 }), {});
  assert.ok(kinds(narrow).bin >= 20, `${kinds(narrow).bin} bins on 2 x 600 m`);
  assert.equal(kinds(narrow).ecoBlue, undefined, 'no ecopontos on a 1.6 m pavement');
  const w = kinds(wide);
  assert.ok(w.ecoBlue >= 2 && w.ecoBlue === w.ecoYellow && w.ecoYellow === w.ecoGreen, 'the three bells come together');
  assert.equal(w.container, w.ecoBlue * 2, 'two waste containers per ecoponto');
  for (const p of wide) {
    const off = Math.abs(p.z);
    assert.ok(off > 4.5 && off < 4.5 + 2.1, `${p.kind} stands on the pavement (${off.toFixed(2)} m from the axis)`);
  }
});

test('nothing goes where the spot is not clear, and roads without pavements get none', () => {
  assert.equal(planStreetProps({ roads: [road(9, 2.1)], ok: () => false }).length, 0);
  assert.equal(planStreetProps({ roads: [road(4, 0)], ok: () => true }).length, 0);
});

test('an ecoponto is placed whole or not at all', () => {
  const plan = planStreetProps({ roads: [road(9, 2.1)], ok: (x) => x < 300 || x > 330 });
  const n = (k) => plan.filter((p) => p.kind === k).length;
  assert.equal(n('ecoBlue'), n('pilhao'));
  assert.equal(n('container'), 2 * n('ecoGreen'));
  assert.ok(KINDS.container.mass > KINDS.bin.mass);
});

test('surveyed benches stay where they are; park paths get benches facing them', () => {
  const plan = planStreetProps({
    roads: [], benches: [[5, 5, 1.2]],
    parkPaths: [{ width: 3, points: [[0, 50], [200, 50]] }],
    ok: () => true
  });
  const benches = plan.filter((p) => p.kind === 'bench');
  assert.ok(benches.some((b) => b.x === 5 && b.z === 5 && b.heading === 1.2));
  const along = benches.filter((b) => b.z !== 5);
  assert.ok(along.length >= 6, `${along.length} benches along 200 m`);
  for (const b of along) {
    assert.ok(Math.abs(Math.abs(b.z - 50) - 2.05) < 1e-6, 'at the path edge');
    // Facing the path: the heading points from the bench back toward z = 50.
    assert.ok(Math.cos(b.heading) * Math.sign(50 - b.z) > 0.99);
  }
});
