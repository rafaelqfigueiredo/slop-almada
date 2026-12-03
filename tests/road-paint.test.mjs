import assert from 'node:assert/strict';
import test from 'node:test';
import { roadPaint, PAINT_LIFT } from '../js/road-paint.js';

const flat = () => 2;
const quads = (paint) => paint.indices.length / 6;
const cross = [
  { width: 8, points: [[-60, 0], [0, 0], [60, 0]] },
  { width: 8, points: [[0, -60], [0, 0]] }
];

test('a T junction gets a crossing on each of its three approaches, and two-way roads a centre line', () => {
  const paint = roadPaint(cross, flat);
  assert.ok(quads(paint) > 30);
  // Bars of a crossing stand 4 m + 2.5 m back from the junction, across the road.
  const ys = new Set();
  let nearJunction = 0;
  for (let i = 0; i < paint.positions.length; i += 3) {
    ys.add(paint.positions[i + 1]);
    const x = paint.positions[i], z = paint.positions[i + 2];
    if (Math.hypot(x, z) < 6) nearJunction++;
  }
  assert.equal(ys.size, 1);
  assert.ok(Math.abs([...ys][0] - (2 + PAINT_LIFT)) < 1e-6, 'draped on the ground');
  assert.equal(nearJunction, 0, 'the junction box itself stays clear');
});

test('one-way lanes, alleys and pedestrian streets get no centre line', () => {
  const lane = roadPaint([{ width: 5, points: [[0, 0], [100, 0]] }], flat);
  const alley = roadPaint([{ width: 4, points: [[0, 0], [100, 0]] }], flat);
  const walk = roadPaint([{ width: 8, pedestrian: true, points: [[0, 0], [100, 0]] }], flat);
  const road = roadPaint([{ width: 7, points: [[0, 0], [100, 0]] }], flat);
  assert.equal(quads(lane) + quads(alley) + quads(walk), 0);
  assert.ok(quads(road) >= 14, 'a dash every 7 m');
});
