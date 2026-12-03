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
const { classifyStreet, laneLayout, laneClear, buildRoadNetwork, CAR_HALF_WIDTH, PARKING_LANE_DEPTH } = lanes;

const road = (width, points = [[0, 0], [100, 0]]) => ({ pedestrian: false, steps: false, width, points });
const oneway = (width, direction = 1) => ({ ...road(width), oneway: direction });

test('pedestrian ways, stairs and alleys carry no cars', () => {
  assert.equal(classifyStreet({ pedestrian: true, steps: false, width: 5, points: [] }), null);
  assert.equal(classifyStreet({ pedestrian: false, steps: true, width: 2, points: [] }), null);
  assert.equal(classifyStreet(road(3.5)), null);
});

test('street class and speed follow the OSM width', () => {
  assert.equal(classifyStreet(road(12)).kind, 'motorway');
  assert.equal(classifyStreet(road(9)).kind, 'avenue');
  assert.equal(classifyStreet(road(7)).kind, 'street');
  assert.equal(classifyStreet(road(6)).kind, 'lane');
  assert.ok(classifyStreet(road(9)).speed > classifyStreet(road(6)).speed);
  assert.ok(classifyStreet(road(9)).spawnWeight > classifyStreet(road(6)).spawnWeight);
});

test('streets OSM tags one-way get one lane that way; untagged streets are two-way', () => {
  assert.equal(laneLayout(road(7)).twoWay, true);
  assert.equal(laneLayout(road(7)).lanes.length, 2);
  assert.equal(laneLayout(road(6)).twoWay, true, 'untagged: two-way, whatever the width');
  assert.equal(laneLayout(oneway(6)).twoWay, false);
  assert.equal(JSON.stringify(laneLayout(oneway(6)).lanes.map((l) => l.direction)), '[1]');
  assert.equal(JSON.stringify(laneLayout(oneway(9, -1)).lanes.map((l) => l.direction)), '[-1]', 'against the drawn direction');
});

test('opposing lanes keep right and clear each other', () => {
  for (const width of [6.5, 7, 8, 9, 12]) {
    const layout = laneLayout(road(width));
    const [a, b] = layout.lanes;
    assert.ok(a.offset > 0 && b.offset > 0, `offsets right of travel at ${width} m`);
    assert.ok(a.offset + b.offset >= 2 * CAR_HALF_WIDTH - 1e-9, `no head-on overlap at ${width} m`);
  }
});

test('parking exists only where the width allows, and clears the moving lane', () => {
  assert.equal(laneLayout(road(5)).parking.length, 0);
  assert.equal(laneLayout(road(12)).parking.length, 0, 'no parking on the motorway');
  assert.equal(laneLayout(oneway(6)).parking.length, 1);
  assert.equal(laneLayout(road(6)).parking.length, 0, 'a narrow two-way street has no room to park');
  for (const layout of [oneway(6), oneway(6.5), road(7), road(8)].map(laneLayout)) {
    const width = layout.width;
    for (const parking of layout.parking) {
      const kerbEdge = Math.abs(parking.offset) - PARKING_LANE_DEPTH / 2;
      for (const lane of layout.lanes) {
        // Positions in the street frame: a reversed lane's right-hand offset lies on the other side.
        const laneEdge = parking.side * lane.direction * lane.offset + CAR_HALF_WIDTH;
        assert.ok(laneEdge <= kerbEdge + 1e-9, `lane clears parked row at ${width} m`);
      }
      assert.ok(Math.abs(parking.offset) + PARKING_LANE_DEPTH / 2 <= width / 2 + 1e-9, `parked car stays on the street at ${width} m`);
    }
  }
});

test('laneClear drops lanes the tram corridor covers', () => {
  const blockedRight = (x, z, tx, tz, nx, nz, half) => [[-half, 0.4], [0, 0]];
  assert.equal(laneClear(blockedRight, 0, 0, 1, 0, 100, 4.5, 1.6), false);
  assert.equal(laneClear(blockedRight, 0, 0, 1, 0, 100, 4.5, -1.6), true);
  assert.equal(laneClear(null, 0, 0, 1, 0, 100, 4.5, 1.6), true, 'no corridor, no restriction');
});

test('a two-way street yields one directed lane edge each way, on its own side', () => {
  const network = buildRoadNetwork([road(8)]);
  assert.equal(network.edges.length, 2);
  const [forward, backward] = network.edges;
  assert.equal(forward.escape, false);
  assert.equal(backward.escape, false);
  assert.ok(forward.dx * backward.dx < 0, 'opposite directions');
  const lanePoint = (edge) => {
    const a = network.nodes[edge.from];
    return { x: a.x + edge.dx * 50 - edge.dz * edge.offset, z: a.z + edge.dz * 50 + edge.dx * edge.offset };
  };
  const east = forward.dx > 0 ? forward : backward;
  const west = forward.dx > 0 ? backward : forward;
  assert.ok(lanePoint(east).z > 0, 'eastbound drives on the south side (right-hand)');
  assert.ok(lanePoint(west).z < 0, 'westbound drives on the north side');
});

test('a one-way lane gets a single drive edge and an escape back out', () => {
  const network = buildRoadNetwork([oneway(6)]);
  const drive = network.edges.filter((e) => !e.escape);
  const escape = network.edges.filter((e) => e.escape);
  assert.equal(drive.length, 1);
  assert.equal(escape.length, 1);
  assert.equal(escape[0].from, drive[0].to);
  assert.equal(escape[0].to, drive[0].from);
});

test('streets meeting at a shared point share a node', () => {
  const network = buildRoadNetwork([road(8, [[0, 0], [50, 0]]), road(8, [[50, 0], [50, 40]])]);
  const total = new Set(network.edges.flatMap((e) => [e.from, e.to]));
  assert.equal(total.size, 3);
});

test('nearestEdge never offers an escape edge', () => {
  const network = buildRoadNetwork([road(6)]);
  const hit = network.nearestEdge(50, 1, 20);
  assert.ok(hit);
  assert.equal(hit.edge.escape, false);
});

test('a corridor over the whole street removes its lanes', () => {
  const blockAll = () => [[0, 0], [0, 0]];
  const network = buildRoadNetwork([road(8)], { carve: blockAll });
  assert.equal(network.edges.length, 0);
});
