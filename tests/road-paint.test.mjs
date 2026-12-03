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

test('given the mapped crossings, zebras go there and only there, and the centre line breaks for them', () => {
  const road = [{ width: 8, points: [[0, 0], [100, 0]] }];
  const none = roadPaint(road, flat, { crossings: [] });
  assert.equal(none.crossings, 0);
  const one = roadPaint(road, flat, { crossings: [[40, 0.3, 'zebra'], [70, 0, 'unmarked'], [40, 30, 'zebra']] });
  assert.equal(one.crossings, 1, 'the unmarked one and the one off the road are not painted');
  const xs = [];
  for (let i = 0; i < one.positions.length; i += 3) xs.push(one.positions[i]);
  assert.ok(xs.some((x) => Math.abs(x - 38.5) < 0.01) && xs.some((x) => Math.abs(x - 41.5) < 0.01), 'a 3 m zebra centred on x = 40');
  const centreLine = [];
  for (let i = 0; i < one.positions.length; i += 3) if (Math.abs(one.positions[i + 2]) < 0.07) centreLine.push(one.positions[i]);
  assert.ok(!centreLine.some((x) => x > 38.1 && x < 41.9), 'no centre line through the zebra');
});

test('one-way roads get no centre line', () => {
  const paint = roadPaint([{ width: 8, oneway: 1, points: [[0, 0], [100, 0]] }], flat, { crossings: [] });
  assert.equal(paint.indices.length, 0);
});
