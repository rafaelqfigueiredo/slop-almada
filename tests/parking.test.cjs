const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const random = loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8'), { filename: 'random.js' });
const lanes = loadModule(readFileSync(join(__dirname, '../js/traffic-lanes.js'), 'utf8'), {
  filename: 'traffic-lanes.js',
  imports: { './random.js': random }
});
const { planParkingSpots, JUNCTION_MARGIN } = loadModule(readFileSync(join(__dirname, '../js/parking.js'), 'utf8'), {
  filename: 'parking.js',
  imports: { './random.js': random, './traffic-lanes.js': lanes }
});

// One-way unless said otherwise, as most narrow residential streets in Almada are tagged.
const road = (width, points = [[0, 0], [200, 0]], oneway = 1) => ({ pedestrian: false, steps: false, width, points, oneway });

test('spots line only the streets whose width allows parking', () => {
  assert.ok(planParkingSpots([road(6)]).length > 0, 'residential street gets parked cars');
  assert.equal(planParkingSpots([road(5)]).length, 0, 'the narrowest lanes stay empty');
  assert.equal(planParkingSpots([road(12)]).length, 0, 'no parking on the motorway');
  assert.equal(planParkingSpots([{ pedestrian: true, steps: false, width: 6, points: [[0, 0], [200, 0]] }]).length, 0);
  assert.equal(planParkingSpots([{ pedestrian: false, steps: true, width: 6, points: [[0, 0], [200, 0]] }]).length, 0);
});

test('spots hug the right kerb and face along the street', () => {
  const street = road(6);
  const spots = planParkingSpots([street]);
  for (const spot of spots) {
    assert.ok(spot.z > 1.8 && spot.z < 2.3, `kerbside offset, got ${spot.z}`);
    assert.ok(spot.x > 6 && spot.x < 194, 'inside the end margins');
    const along = Math.abs(Math.sin(spot.heading));
    assert.ok(along > 0.99, 'parked parallel to the street');
  }
});

test('spots keep away from junctions', () => {
  const junction = { x: 100, z: 0 };
  const spots = planParkingSpots([road(6)], { junctions: [junction] });
  for (const spot of spots) {
    assert.ok(Math.hypot(spot.x - junction.x, spot.z - junction.z) >= JUNCTION_MARGIN);
  }
  assert.ok(spots.length > 0);
});

test('the clear callback vetoes spots', () => {
  const all = planParkingSpots([road(6)]);
  const none = planParkingSpots([road(6)], { clear: () => false });
  assert.ok(all.length > 0);
  assert.equal(none.length, 0);
  const halfLine = planParkingSpots([road(6)], { clear: (x) => x < 100 });
  assert.ok(halfLine.length > 0 && halfLine.length < all.length);
  for (const spot of halfLine) assert.ok(spot.x < 100);
});

test('the tram corridor vetoes the kerb it covers', () => {
  const blockAll = () => [[0, 0], [0, 0]];
  assert.equal(planParkingSpots([road(6)], { carve: blockAll }).length, 0);
});

test('neighbouring spots never overlap', () => {
  const spots = planParkingSpots([road(6, [[0, 0], [400, 0]]), road(6, [[0, 0.5], [400, 0.5]])]);
  assert.ok(spots.length > 0);
  for (let i = 0; i < spots.length; i++) {
    for (let j = i + 1; j < spots.length; j++) {
      assert.ok(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z) >= 4.6);
    }
  }
});

test('maxSpots caps the total and placement is deterministic', () => {
  const streets = [road(6, [[0, 0], [600, 0]])];
  const all = planParkingSpots(streets);
  const capped = planParkingSpots(streets, { maxSpots: 10 });
  assert.ok(all.length > 15);
  assert.ok(capped.length <= 15 && capped.length > 0);
  assert.deepEqual(planParkingSpots(streets), all);
});
