const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { planBusStops, SHELTER } = loadModule(readFileSync(join(__dirname, '../js/bus-stops.js'), 'utf8'), {
  filename: 'bus-stops.js',
  imports: { 'three/webgpu': {}, 'three/addons/utils/BufferGeometryUtils.js': {}, './city-signs.js': { createAtlas() {}, fitText() {} } }
});

const roads = [{ street: { width: 8, points: [[0, 0], [200, 0]] }, half: 4, walk: 3 }];
const pavement = (x, z) => Math.abs(z) > 4 && Math.abs(z) < 7;

test('a stop stands at its kerb, the shelter facing the road, named as mapped', () => {
  const [stop] = planBusStops([[50, 6, 'Cova da Piedade']], roads, pavement);
  assert.equal(stop.name, 'Cova da Piedade');
  assert.equal(stop.shelter, true);
  assert.ok(Math.abs(stop.z - (4 + 0.6 + SHELTER.depth / 2)) < 1e-9);
  assert.ok(Math.cos(stop.heading) < -0.99, 'faces -z, the road');
});

test('a stop and its platform node are one stop; a narrow pavement gets the pole alone', () => {
  const plan = planBusStops([[50, 6, ''], [52, 5.5, 'Almada Forum']], roads, (x, z) => Math.abs(z) > 4 && Math.abs(z) < 5.2);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].name, 'Almada Forum');
  assert.equal(plan[0].shelter, false);
});

test('a stop far from any road, or with no free ground, is left out', () => {
  assert.equal(planBusStops([[50, 60, 'x']], roads, pavement).length, 0);
  assert.equal(planBusStops([[50, 6, 'x']], roads, () => false).length, 0);
});
