const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const read = (name) => readFileSync(join(__dirname, '../js', name), 'utf8');
const random = loadModule(read('random.js'));
const collision = loadModule(read('building-collision.js'));
const placement = loadModule(read('pigeon-placement.js'), { imports: { './building-collision.js': collision, './random.js': random } });
const flockModule = loadModule(read('pigeon-flock.js'), { imports: { './random.js': random } });
const { PigeonFlock, scareRadius, IDLE, FLYING, SETTLING } = flockModule;

const wall = {
  minX: 12, maxX: 14, minZ: -50, maxZ: 50,
  polygon: { outer: [{ x: 12, z: -50 }, { x: 14, z: -50 }, { x: 14, z: 50 }, { x: 12, z: 50 }], holes: [] }
};
const field = placement.createClearanceField([wall]);
const spot = { x: -30, z: 0, clearance: 9 };
const openEnv = { segmentClear: () => true, landingSpots: () => [spot] };
const site = { x: 0, z: 0, size: 8, clearance: 10, seed: 42 };
const stander = (x, speed = 0) => ({ x, z: 0, speed });
const step = (flock, player, env, seconds, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) flock.update(dt, player, env); };

test('the scare distance is 8 m standing and grows with walking speed', () => {
  assert.equal(scareRadius(0), 8);
  assert.equal(scareRadius(2), 8);
  assert.ok(scareRadius(5) > 10);
  assert.ok(scareRadius(8.2) > scareRadius(5));
  assert.ok(scareRadius(100) <= 16);
});

test('a flock stays idle near its home while the player is far away', () => {
  const flock = new PigeonFlock(site);
  step(flock, stander(40), openEnv, 20);
  assert.equal(flock.phase, IDLE);
  for (const bird of flock.birds) {
    assert.ok(Math.hypot(bird.x, bird.z) <= flock.radius + 0.01);
    assert.equal(bird.h, 0);
  }
});

test('idle birds peck and shuffle', () => {
  const flock = new PigeonFlock(site);
  const start = flock.birds.map((b) => [b.x, b.z]);
  let pecked = false;
  for (let t = 0; t < 20; t += 1 / 30) {
    flock.update(1 / 30, stander(40), openEnv);
    if (flock.birds.some((b) => b.pecking > 0.9)) pecked = true;
  }
  assert.ok(pecked);
  assert.ok(flock.birds.some((b, i) => Math.hypot(b.x - start[i][0], b.z - start[i][1]) > 0.2));
});

test('the flock scatters when the player comes within 8 m and calls onScatter once', () => {
  let scatters = 0;
  const flock = new PigeonFlock(site, { onScatter: () => scatters++ });
  step(flock, stander(9), openEnv, 1);
  assert.equal(flock.phase, IDLE);
  step(flock, stander(7.5), openEnv, 0.1);
  assert.equal(flock.phase, FLYING);
  step(flock, stander(1), openEnv, 2);
  assert.equal(scatters, 1);
});

test('a fast player scares the flock from further than a slow one', () => {
  const slow = new PigeonFlock(site), fast = new PigeonFlock(site);
  step(slow, stander(14, 1), openEnv, 0.1);
  step(fast, stander(14, 8), openEnv, 0.1);
  assert.equal(slow.phase, IDLE);
  assert.equal(fast.phase, FLYING);
});

test('birds take off one after another, in different directions, and flap', () => {
  const flock = new PigeonFlock(site);
  step(flock, stander(5), openEnv, 0.1);
  assert.equal(flock.phase, FLYING);
  step(flock, stander(5), openEnv, 0.8);
  assert.ok(flock.birds.every((b) => b.h > 0 && b.flying > 0.9));
  const headings = new Set(flock.birds.map((b) => b.heading.toFixed(1)));
  assert.ok(headings.size >= 4);
  const delays = new Set(flock.birds.map((b) => b.path.delay.toFixed(2)));
  assert.ok(delays.size >= 4);
});

test('the flock lands at the other spot, settles, then idles there', () => {
  const flock = new PigeonFlock(site);
  step(flock, stander(5), openEnv, 0.1);
  let settling = false;
  for (let t = 0; t < 40 && flock.phase !== IDLE; t += 1 / 60) {
    flock.update(1 / 60, stander(5), openEnv);
    if (flock.phase === SETTLING) settling = true;
  }
  assert.ok(settling);
  assert.equal(flock.phase, IDLE);
  assert.equal(flock.homeX, spot.x);
  for (const bird of flock.birds) {
    assert.ok(Math.hypot(bird.x - spot.x, bird.z - spot.z) <= 3.5);
    assert.equal(bird.h, 0);
  }
  step(flock, stander(5), openEnv, 0.5);
  assert.equal(flock.phase, IDLE);
});

test('a flock that has just landed ignores a distant player but flies off from a close one', () => {
  const flock = new PigeonFlock(site);
  step(flock, stander(5), openEnv, 0.1);
  for (let t = 0; t < 40 && flock.phase !== SETTLING; t += 1 / 60) flock.update(1 / 60, stander(5), openEnv);
  assert.equal(flock.phase, SETTLING);
  flock.update(1 / 60, { x: spot.x + 6, z: 0, speed: 0 }, { ...openEnv, landingSpots: () => [{ x: 0, z: 0, clearance: 10 }] });
  assert.equal(flock.phase, SETTLING);
  flock.update(1 / 60, { x: spot.x + 3, z: 0, speed: 0 }, { ...openEnv, landingSpots: () => [{ x: 0, z: 0, clearance: 10 }] });
  assert.equal(flock.phase, FLYING);
});

test('a flock in the air is not scared again', () => {
  let scatters = 0;
  const flock = new PigeonFlock(site, { onScatter: () => scatters++ });
  step(flock, stander(5), openEnv, 3);
  assert.equal(scatters, 1);
});

test('when no landing path is clear the flock lands back at its own spot', () => {
  const flock = new PigeonFlock(site);
  const blocked = { segmentClear: () => false, landingSpots: () => [spot, spot] };
  step(flock, stander(5), blocked, 0.1);
  for (let t = 0; t < 40 && flock.phase !== SETTLING; t += 1 / 60) flock.update(1 / 60, stander(5), blocked);
  assert.equal(flock.phase, SETTLING);
  assert.equal(flock.homeX, 0);
  for (const bird of flock.birds) assert.ok(Math.hypot(bird.x, bird.z) <= flock.radius + 0.01);
});

test('a flock that finds the landing path blocked tries the next spot', () => {
  const flock = new PigeonFlock(site);
  const second = { x: 0, z: -30, clearance: 9 };
  const env = { segmentClear: (ax, az, bx) => bx > -10, landingSpots: () => [spot, second] };
  step(flock, stander(5), env, 0.1);
  assert.equal(flock.target.x, second.x);
  assert.equal(flock.target.z, second.z);
});

test('birds never touch a wall while they scatter, circle, fly off and land', () => {
  const player = { x: 5, z: 0, speed: 0 };
  const env = { segmentClear: field.segmentClear, landingSpots: () => [{ x: -30, z: 0, clearance: 9 }, { x: 0, z: 30, clearance: 9 }] };
  const flock = new PigeonFlock({ x: 0, z: 0, size: 12, clearance: 12 - 1, seed: 7 }, {});
  let nearest = Infinity;
  for (let t = 0; t < 40; t += 1 / 60) {
    flock.update(1 / 60, player, env);
    for (const bird of flock.birds) nearest = Math.min(nearest, field.clearance(bird.x, bird.z));
  }
  assert.ok(nearest >= 0.8, `closest approach ${nearest}`);
});

test('birds never pop: positions are continuous through the whole scatter', () => {
  const flock = new PigeonFlock(site);
  let previous = flock.birds.map((b) => [b.x, b.z, b.h]);
  step(flock, stander(5), openEnv, 0.02);
  for (let t = 0; t < 30; t += 1 / 60) {
    flock.update(1 / 60, stander(5), openEnv);
    flock.birds.forEach((b, i) => {
      const d = Math.hypot(b.x - previous[i][0], b.z - previous[i][1], b.h - previous[i][2]);
      assert.ok(d < 0.6, `jump ${d} at ${t} bird ${i} phase ${flock.phase}`);
    });
    previous = flock.birds.map((b) => [b.x, b.z, b.h]);
  }
});

test('finishing a flight lands every bird at once on the target', () => {
  const flock = new PigeonFlock(site);
  step(flock, stander(5), openEnv, 1);
  flock.finishFlight();
  assert.equal(flock.phase, SETTLING);
  assert.ok(flock.birds.every((b) => b.h === 0 && b.path === null));
});
