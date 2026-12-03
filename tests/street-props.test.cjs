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

test('bins line both pavements at the kerb', () => {
  const plan = planStreetProps({ roads: [road(6, 1.6)], ok: () => true });
  const bins = plan.filter((p) => p.kind === 'bin');
  assert.ok(bins.length >= 20, `${bins.length} bins on 2 x 600 m`);
  assert.equal(plan.filter((p) => p.kind === 'ecoBlue').length, 0, 'no ecopontos where none is mapped');
  for (const p of bins) assert.ok(Math.abs(Math.abs(p.z) - 3.45) < 1e-6, 'at the kerb');
});

test('nothing goes where the spot is not clear, and roads without pavements get none', () => {
  assert.equal(planStreetProps({ roads: [road(9, 2.1)], recycling: [[100, 6]], ok: () => false }).length, 0);
  assert.equal(planStreetProps({ roads: [road(4, 0)], ok: () => true }).length, 0);
});

test('mapped ecopontos stand at their spot, along the road, lids to it, whole or not at all', () => {
  const plan = planStreetProps({ roads: [road(9, 2.1)], recycling: [[100, 5.5], [300, -6]], ok: (x) => x < 290 || x > 320 });
  const n = (k) => plan.filter((p) => p.kind === k).length;
  assert.equal(n('ecoBlue'), 1, 'the blocked one is left out');
  assert.equal(n('ecoBlue'), n('ecoYellow'));
  assert.equal(n('ecoGreen'), n('pilhao'));
  const yellow = plan.find((p) => p.kind === 'ecoYellow');
  assert.equal(yellow.x, 100);
  assert.equal(yellow.z, 5.5);
  assert.ok(Math.cos(yellow.heading) < -0.99, 'faces the road (toward -z)');
  assert.equal(plan.realEcopontos, 1);
  assert.ok(!plan.some((p) => p.kind === 'bin' && Math.abs(p.x - 100) < 3 && Math.abs(p.z - 5.5) < 1.6), 'no bin in the ecoponto');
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
