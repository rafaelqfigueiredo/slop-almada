const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { TramRunner, cycleSeconds } = loadModule(readFileSync(join(__dirname, '../js/tram-schedule.js'), 'utf8'), { filename: 'tram-schedule.js' });

const routes = () => [
  { stops: [{ s: 20, dwell: 10 }, { s: 500, dwell: 6 }, { s: 1000, dwell: 12, hidden: true }] },
  { stops: [{ s: 20, dwell: 5 }, { s: 480, dwell: 6 }, { s: 980, dwell: 10 }] }
];

test('a tram dwells at its first stop, then runs', () => {
  const runner = new TramRunner(routes());
  assert.equal(runner.state, 'dwelling');
  runner.advance(9.9);
  assert.equal(runner.state, 'dwelling');
  runner.advance(0.5);
  assert.equal(runner.state, 'running');
  assert.equal(runner.stopIndex, 1);
});

test('it accelerates up to its top speed and never exceeds it', () => {
  const runner = new TramRunner(routes(), { departing: true });
  let top = 0;
  for (let i = 0; i < 200; i++) { runner.update(0.25); top = Math.max(top, runner.speed); }
  assert.ok(top <= runner.maxSpeed + 1e-9);
  assert.ok(top > runner.maxSpeed - 1e-9);
});

test('it brakes to rest exactly at a stop and waits there', () => {
  const runner = new TramRunner(routes(), { departing: true });
  while (runner.state === 'running') {
    const before = runner.s;
    runner.update(0.05);
    assert.ok(runner.s >= before);
  }
  assert.equal(runner.s, 500);
  assert.equal(runner.speed, 0);
  assert.equal(runner.stopIndex, 1);
  runner.advance(5.9);
  assert.equal(runner.state, 'dwelling');
  runner.advance(0.3);
  assert.equal(runner.state, 'running');
});

test('braking never decelerates harder than the configured rate', () => {
  const runner = new TramRunner(routes(), { departing: true });
  let previous = 0;
  let hardest = 0;
  const dt = 0.05;
  while (runner.state === 'running') {
    runner.update(dt);
    if (runner.state === 'running') hardest = Math.max(hardest, (previous - runner.speed) / dt);
    previous = runner.speed;
  }
  assert.ok(previous < 0.5);
  assert.ok(hardest <= runner.braking * 2.5 + 1e-6);
});

test('at the end of a route it waits out its layover, then turns onto the next route', () => {
  const runner = new TramRunner(routes(), { route: 0, stopIndex: 2 });
  runner.advance(0.5);
  assert.equal(runner.hidden, true);
  assert.equal(runner.atTerminal, true);
  runner.advance(11.6);
  assert.equal(runner.route, 1);
  assert.equal(runner.s, 20);
  assert.equal(runner.stopIndex, 0);
  assert.equal(runner.state, 'dwelling');
  assert.equal(runner.hidden, false);
  runner.advance(5.1);
  assert.equal(runner.state, 'running');
  assert.equal(runner.stopIndex, 1);
});

test('a tram is hidden through the layover at the end of the line, after a visible pause', () => {
  const run = routes();
  run[0].stops[2].visibleFor = 4;
  const runner = new TramRunner(run, { route: 0, stopIndex: 2 });
  assert.equal(runner.hidden, false);
  runner.advance(4.1);
  assert.equal(runner.hidden, true);
  runner.advance(8);
  assert.equal(runner.route, 1);
  assert.equal(runner.hidden, false);
});

test('a hazard ahead makes it stop short of it', () => {
  const runner = new TramRunner(routes(), { departing: true });
  runner.advance(40);
  assert.ok(runner.speed > 5);
  runner.hazard = 40;
  for (let i = 0; i < 400; i++) { runner.update(0.05); runner.hazard -= runner.speed * 0.05; }
  assert.ok(runner.speed < 0.2);
  assert.ok(runner.hazard > 0);
});

test('the last route leads back to the first', () => {
  const runner = new TramRunner(routes(), { route: 1, stopIndex: 2 });
  runner.advance(10.5);
  assert.equal(runner.route, 0);
});

test('a tram started later on the cycle stays on the schedule', () => {
  const cycle = cycleSeconds(routes());
  assert.ok(cycle > 200 && cycle < 600);
  const runner = new TramRunner(routes(), { departing: true });
  runner.advance(cycle);
  assert.equal(runner.route, 0);
  assert.equal(runner.stopIndex, 1);
  assert.equal(runner.state, 'running');
  assert.ok(runner.s < 25);
});
