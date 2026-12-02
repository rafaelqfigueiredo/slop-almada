import assert from 'node:assert/strict';
import test from 'node:test';
import { stairTreads, isFlight, createStairIndex } from '../js/stairs.js';

const hill = (x) => x * 0.3;
const ground = (x) => hill(x);

test('stairs climb from the low end to the high end whatever the way direction', () => {
  const up = stairTreads([[0, 0], [10, 0]], ground, 2);
  const down = stairTreads([[10, 0], [0, 0]], ground, 2);
  assert.equal(up.length, down.length);
  assert.ok(up[0].top < up[up.length - 1].top);
  assert.ok(up[0].x < up[up.length - 1].x);
  assert.ok(down[0].x < down[down.length - 1].x);
});

test('treads rise by one riser and never fall', () => {
  const treads = stairTreads([[0, 0], [10, 0]], ground, 2);
  for (let i = 1; i < treads.length; i++) assert.ok(treads[i].top >= treads[i - 1].top);
  const risers = treads.map((t) => t.top - t.previousTop);
  assert.ok(Math.max(...risers) <= 0.17 * 2 + 1e-9);
  assert.ok(treads.length >= Math.round(3 / 0.17));
});

test('treads follow the ground so they stay above it across the stair width', () => {
  const treads = stairTreads([[0, 0], [10, 0]], (x, z) => hill(x) + z * 0.2, 2);
  for (const t of treads) assert.ok(t.top >= hill(t.x) - 0.01);
});

test('a steep flight never gets treads shallower than the minimum', () => {
  const treads = stairTreads([[0, 0], [3, 0]], (x) => x * 2, 2);
  assert.ok(treads.every((t) => t.depth >= 0.28));
});

test('a gentle way gets many shallow treads rather than a few long slabs', () => {
  const treads = stairTreads([[0, 0], [20, 0]], (x) => x * 0.03, 2);
  assert.ok(treads.every((t) => t.depth <= 1.2 + 1e-9));
});

test('a flat way still gets treads of equal height', () => {
  const treads = stairTreads([[0, 0], [5, 0]], () => 4, 2);
  assert.ok(treads.every((t) => Math.abs(t.top - treads[0].top) < 0.02));
});

test('the stair index finds points on and beside a flight but not away from it', () => {
  const index = createStairIndex([{ steps: true, width: 2, points: [[0, 0], [20, 0]] }, { steps: false, width: 6, points: [[0, 50], [20, 50]] }]);
  assert.equal(index.contains(10, 0), true);
  assert.equal(index.contains(10, 1.3), true);
  assert.equal(index.contains(10, 4), false);
  assert.equal(index.contains(25, 0), false);
  assert.equal(index.contains(10, 50), false);
});

test('only ways that climb at least two risers are drawn as flights', () => {
  assert.equal(isFlight([[0, 0], [10, 0]], ground), true);
  assert.equal(isFlight([[0, 0], [1, 0]], ground), false);
  assert.equal(isFlight([[0, 0], [10, 0]], () => 3), false);
});
