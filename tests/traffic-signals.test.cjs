const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'), { filename: 'random.js' });
const { buildRoadNetwork } = loadModule(readFileSync(join(__dirname, '../js/traffic-lanes.js'), 'utf8'), { filename: 'traffic-lanes.js', imports: { './random.js': random } });
const signals = loadModule(readFileSync(join(__dirname, '../js/traffic-signals.js'), 'utf8'), { filename: 'traffic-signals.js', imports: { 'three/webgpu': {} } });
const { createSignalPlan, phaseOf, CYCLE, GREEN, AMBER, ALL_RED } = signals;

const road = (points) => ({ pedestrian: false, steps: false, width: 8, points });
// A crossroads at the origin.
const network = () => buildRoadNetwork([road([[-100, 0], [0, 0], [100, 0]]), road([[0, -100], [0, 0], [0, 100]])]);

test('the two groups never have green at once, and each gets its turn', () => {
  let greens = [0, 0];
  for (let t = 0; t < CYCLE; t += 0.25) {
    const a = phaseOf(0, t), b = phaseOf(1, t);
    assert.ok(!(a !== 'red' && b !== 'red'), `both moving at t = ${t}`);
    if (a === 'green') greens[0]++;
    if (b === 'green') greens[1]++;
  }
  assert.equal(greens[0], greens[1]);
  assert.equal(CYCLE, 2 * (GREEN + AMBER + ALL_RED));
});

test('a mapped signal controls the junction near it; crossing roads get opposite phases', () => {
  const net = network();
  const plan = createSignalPlan(net, [[3, 2], [500, 500]]);
  assert.equal(plan.nodes.length, 1, 'the far signal controls nothing');
  const arriving = plan.arriving.get(plan.nodes[0].signal.id);
  assert.equal(arriving.length, 4);
  const groups = arriving.map((e) => plan.groupOf(e));
  assert.equal(groups.filter((g) => g === 0).length, 2);
  for (let t = 0; t < CYCLE; t += 1) {
    plan.time = t;
    const ew = arriving.find((e) => Math.abs(e.dx) > 0.9), ns = arriving.find((e) => Math.abs(e.dz) > 0.9);
    const stopsEW = plan.stopDistance(ew, 30, 0, 4) !== Infinity, stopsNS = plan.stopDistance(ns, 30, 0, 4) !== Infinity;
    assert.ok(stopsEW || stopsNS, `one direction holds at t = ${t}`);
  }
});

test('on red a car is held at the stop line; on amber only if it can still stop', () => {
  const net = network();
  const plan = createSignalPlan(net, [[0, 0]]);
  const edge = plan.arriving.get(plan.nodes[0].signal.id).find((e) => plan.groupOf(e) === 0);
  const offset = plan.nodes[0].signal.offset;
  plan.time = GREEN + AMBER + 1 - offset; // Red for group 0.
  assert.equal(plan.stopDistance(edge, 20, 5, 4), 20 - plan.STOP_BACK);
  assert.equal(plan.stopDistance(edge, 2, 5, 4), Infinity, 'already past the line: clear the junction');
  plan.time = GREEN + 1 - offset; // Amber.
  assert.equal(plan.stopDistance(edge, 40, 5, 4), 40 - plan.STOP_BACK);
  assert.equal(plan.stopDistance(edge, 6, 9, 4), Infinity, 'too close to stop: go');
});
