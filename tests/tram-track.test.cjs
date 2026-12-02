const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { TramTrack } = loadModule(readFileSync(join(__dirname, '../js/tram-track.js'), 'utf8'), { filename: 'tram-track.js' });

const flat = (x, z) => 10 + x * 0.1;
const lShape = [[0, 0, 0], [30, 0, 0], [30, 40, 0]];
const track = new TramTrack(lShape, flat);

test('the length is the length of the polyline', () => {
  assert.ok(Math.abs(track.length - 70) < 1e-9);
});

test('sampling returns position, height and heading along the route', () => {
  const a = track.sample(15);
  assert.ok(Math.abs(a.x - 15) < 1e-9 && Math.abs(a.z) < 1e-9);
  assert.ok(Math.abs(a.y - flat(15, 0)) < 1e-9);
  assert.ok(Math.abs(a.heading - Math.PI / 2) < 1e-9);
  const b = track.sample(50);
  assert.ok(Math.abs(b.x - 30) < 1e-9 && Math.abs(b.z - 20) < 1e-9);
  assert.ok(Math.abs(b.heading) < 1e-9);
});

test('beyond the ends the track carries on straight', () => {
  const before = track.sample(-10);
  assert.ok(Math.abs(before.x + 10) < 1e-9 && Math.abs(before.z) < 1e-9);
  const after = track.sample(track.length + 5);
  assert.ok(Math.abs(after.x - 30) < 1e-9 && Math.abs(after.z - 45) < 1e-9);
});

test('a point projects onto the nearest place along the route', () => {
  const hit = track.project(34, 20);
  assert.ok(Math.abs(hit.s - 50) < 1e-9);
  assert.ok(Math.abs(hit.distance - 4) < 1e-9);
});

test('a bridge keeps a straight deck between the ground at its ends', () => {
  const valley = (x) => (x > 5 && x < 95 ? 0 : 20);
  const deck = new TramTrack([[0, 0, 0], [100, 0, 1]].map((p, i) => (i ? [p[0], p[1], 1] : [0, 0, 1])), valley);
  assert.ok(Math.abs(deck.sample(50).y - 20) < 1e-9);
  const ground = new TramTrack([[0, 0, 0], [100, 0, 0]], valley);
  assert.equal(ground.sample(50).y, 0);
});
