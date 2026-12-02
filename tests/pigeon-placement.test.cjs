const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const read = (name) => readFileSync(join(__dirname, '../js', name), 'utf8');
const random = loadModule(read('random.js'));
const collision = loadModule(read('building-collision.js'));
const placement = loadModule(read('pigeon-placement.js'), {
  imports: { './building-collision.js': collision, './random.js': random }
});

const rect = (minX, minZ, maxX, maxZ) => ({
  minX, minZ, maxX, maxZ,
  polygon: { outer: [{ x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ }], holes: [] }
});

const colliders = [];
for (let x = -300; x < 300; x += 40) {
  colliders.push(rect(x, -40, x + 34, -6), rect(x, 6, x + 34, 40));
}
colliders.push(rect(-300, -200, 300, -120));
const streets = [
  { pedestrian: false, width: 8, points: [[-300, 0], [300, 0]] },
  { pedestrian: true, width: 6, points: [[0, 0], [0, 150]] },
  { pedestrian: false, width: 6, points: [[-300, 100], [300, 100]] }
];
const isWater = (x) => x > 250;
const isWalkable = (x) => x <= 250;
const city = () => placement.placePigeonFlocks({ streets, colliders, isWater, isWalkable });

test('the same city gives the same flocks', () => {
  const a = city(), b = city();
  assert.ok(a.flocks.length > 0);
  assert.deepEqual(a.flocks, b.flocks);
});

test('flocks have 5 to 12 birds', () => {
  for (const flock of city().flocks) assert.ok(flock.size >= 5 && flock.size <= 12, `size ${flock.size}`);
});

test('flocks stand in the open, away from buildings and the water', () => {
  const { flocks, field } = city();
  for (const flock of flocks) {
    assert.ok(flock.clearance >= placement.MIN_FLOCK_CLEARANCE);
    assert.ok(field.clearance(flock.x, flock.z) >= placement.MIN_FLOCK_CLEARANCE);
    for (const c of colliders) assert.ok(!collision.polygonContains(c.polygon, flock.x, flock.z));
    assert.ok(!isWater(flock.x + 2.5, flock.z) && isWalkable(flock.x, flock.z));
  }
});

test('flocks are spread apart', () => {
  const { flocks } = city();
  for (let i = 0; i < flocks.length; i++) {
    for (let j = i + 1; j < flocks.length; j++) {
      assert.ok(Math.hypot(flocks[i].x - flocks[j].x, flocks[i].z - flocks[j].z) >= placement.FLOCK_SEPARATION);
    }
  }
});

test('no perch is inside a building or too close to one', () => {
  const { perches, field } = city();
  assert.ok(perches.length > 20);
  for (const perch of perches) {
    assert.ok(perch.clearance >= placement.MIN_PERCH_CLEARANCE);
    assert.ok(field.clearance(perch.x, perch.z) >= placement.MIN_PERCH_CLEARANCE);
  }
});

test('the clearance field measures the distance to the nearest wall and zero inside', () => {
  const field = placement.createClearanceField([rect(0, 0, 10, 10)]);
  assert.equal(field.clearance(5, 5), 0);
  assert.ok(Math.abs(field.clearance(13, 5) - 3) < 1e-9);
  assert.equal(field.clearance(100, 100), 16);
});

test('a segment through a building is not clear', () => {
  const field = placement.createClearanceField([rect(0, 0, 10, 10)]);
  assert.equal(field.segmentClear(-20, 5, 30, 5, 1), false);
  assert.equal(field.segmentClear(-20, 30, 30, 30, 1), true);
  assert.equal(field.segmentClear(-20, 11, 30, 11, 2), false);
});

test('the spatial index finds points in a ring around a position', () => {
  const index = placement.createSpatialIndex([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 25, z: 0 }, { x: 80, z: 0 }], 30);
  assert.deepEqual([...index.within(0, 0, 5, 30).map((p) => p.x).sort((a, b) => a - b)], [10, 25]);
});
