const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { wallRuns, runOrigin, maxRiseOf } = loadModule(readFileSync(join(__dirname, '../js/building-foundations.js'), 'utf8'));
const slope = (rise) => (x) => 10 + rise * x;
const flat = () => 10;
const ground = (fn) => (x) => fn(x);

test('a flat wall is one run standing on its reference base with a skirt of a small margin', () => {
  const [run, ...rest] = wallRuns(flat, 0, 0, 20, 0, { base: 10, maxRise: 7 });
  assert.equal(rest.length, 0);
  assert.equal(run.origin, 10);
  assert.ok(Math.abs(run.floor - 9.7) < 1e-9);
  assert.deepEqual([run.t0, run.t1], [0, 1]);
});

test('a wall on a slope is cut into runs that each stand on their own ground', () => {
  const runs = wallRuns(ground(slope(0.1)), 0, 0, 20, 0, { base: 10, maxRise: 7 });
  assert.equal(runs.length, 5);
  runs.forEach((run, i) => {
    assert.ok(Math.abs(run.origin - (10 + 0.1 * (run.x0 + run.x1) / 2)) < 1e-9, `run ${i}`);
    assert.ok(run.floor < 10 + 0.1 * run.x0 && run.floor <= run.origin);
  });
  assert.equal(runs[0].t0, 0);
  assert.equal(runs[4].t1, 1);
  for (let i = 1; i < runs.length; i++) assert.equal(runs[i].t0, runs[i - 1].t1);
});

test('shop walls are cut into exactly their shops, flat or not', () => {
  assert.equal(wallRuns(flat, 0, 0, 22, 0, { base: 10, maxRise: 7, units: 3 }).length, 3);
  assert.equal(wallRuns(slope(0.1), 0, 0, 22, 0, { base: 10, maxRise: 7, units: 3 }).length, 3);
});

test('the skirt reaches the lowest ground under the run minus a margin, but never deep into the water', () => {
  const [run] = wallRuns(slope(0.1), 0, 0, 4, 0, { base: 10, maxRise: 7 });
  assert.ok(Math.abs(run.floor - 9.7) < 1e-9);
  const [wet] = wallRuns(() => -0.6, 0, 0, 4, 0, { base: 0.25, maxRise: 7 });
  assert.equal(wet.floor, -0.2);
});

test('a run never starts below the reference base nor above the allowed rise', () => {
  assert.equal(runOrigin(() => 5, 0, 0, 4, 0, 10, 7), 10);
  assert.equal(runOrigin(() => 30, 0, 0, 4, 0, 10, 3.6), 13.6);
  assert.equal(runOrigin(() => 30, 0, 0, 4, 0, 10, -1), 10);
});

test('two storeys of a building stay above the ground it rises from', () => {
  assert.ok(Math.abs(maxRiseOf(10.2, 3.3) - 3.6) < 1e-9);
  assert.equal(maxRiseOf(6, 3.3), 0);
});
