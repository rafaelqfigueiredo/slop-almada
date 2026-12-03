import assert from 'node:assert/strict';
import test from 'node:test';
import { dropElevatedStreets } from '../js/elevated-streets.js';

test('ways on a bridge deck are dropped; ways crossing under it stay', () => {
  const deck = [[-10, -500], [10, -500], [10, 500], [-10, 500]];
  const streets = [
    { width: 20, points: [[0, -400], [0, 0], [0, 400]] },
    { width: 6, points: [[-100, 0], [0, 0], [100, 0]] },
    { width: 6, points: [[300, 0], [400, 0]] }
  ];
  assert.equal(dropElevatedStreets(streets, [deck]), 1);
  assert.deepEqual(streets.map((s) => s.width), [6, 6]);
  assert.equal(dropElevatedStreets(streets, []), 0);
});
