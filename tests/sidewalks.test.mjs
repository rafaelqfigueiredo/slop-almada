import assert from 'node:assert/strict';
import test from 'node:test';
import { createSidewalkIndex, pavementWidth, KERB_HEIGHT } from '../js/sidewalks.js';

// A 6 m road along x, crossed by a 9 m road along z at x = 50, a 4 m alley along x further up, and a square.
const streets = [
  { width: 6, points: [[0, 0], [100, 0]] },
  { width: 9, points: [[50, -40], [50, 40]] },
  { width: 4, points: [[0, 30], [40, 30]] },
  { width: 3, pedestrian: true, points: [[0, -20], [40, -20]] }
];
const pavedAreas = [{ points: [[80, -10], [95, -10], [95, -3], [80, -3]] }];
const index = createSidewalkIndex(streets, { pavedAreas });

test('pavements widen with the road and skip alleys and motorways', () => {
  assert.equal(pavementWidth(4), 0);
  assert.equal(pavementWidth(6), 1.6);
  assert.equal(pavementWidth(9), 2.1);
  assert.equal(pavementWidth(12), 2.6);
  assert.equal(pavementWidth(20), 0);
});

test('the pavement stands a kerb above the terrain beside the road, never on a carriageway', () => {
  assert.equal(index.lift(20, 0), 0, 'the carriageway');
  assert.equal(index.lift(20, 3.8), KERB_HEIGHT, 'the pavement beside it');
  assert.equal(index.lift(20, -3.8), KERB_HEIGHT, 'both sides');
  assert.equal(index.lift(20, 6), 0, 'past the pavement');
  assert.equal(index.lift(50, 3.8), 0, 'cut where it crosses the other road');
  assert.equal(index.lift(20, 32), 0, 'no pavement on the alley');
  assert.equal(index.lift(88, -4), 0, 'none inside a paved square');
});

test('the pavement runs on to a facade standing a little back from it, but not across open ground', () => {
  // A building whose front stands 6 m from the axis of the 6 m road (3 m behind the 1.6 m pavement).
  const building = { polygons: [{ outer: [{ x: 10, z: 6 }, { x: 30, z: 6 }, { x: 30, z: 16 }, { x: 10, z: 16 }], holes: [] }] };
  const withFacade = createSidewalkIndex(streets, { buildings: [building] });
  assert.equal(withFacade.lift(20, 5.4), KERB_HEIGHT, 'up to the facade');
  assert.equal(withFacade.lift(20, -5.4), 0, 'the other side has no building');
  assert.equal(withFacade.lift(40, 5.4), 0, 'past the end of the building');
});
