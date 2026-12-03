const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

// Entering and leaving a parked car: the walk/drive state machine of controllers.js, with the
// world (terrain, parked fleet, rig) stubbed out.

const source = readFileSync(join(__dirname, '../js/controllers.js'), 'utf8');
const polygonCollision = loadModule(readFileSync(join(__dirname, '../js/building-collision.js'), 'utf8'));
const worldConfig = loadModule(readFileSync(join(__dirname, '../js/world-config.js'), 'utf8'));

function vec3(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  };
}

function harness({ walkable = () => true, traffic = null } = {}) {
  const dressed = [];
  const { PlayerController } = loadModule(source, {
    globals: { window: { addEventListener() {} }, document: { addEventListener() {}, hidden: false } },
    imports: {
      'three/webgpu': {},
      './world-config.js': worldConfig,
      './tsl-materials.js': {},
      './pedestrians.js': {},
      './building-collision.js': polygonCollision,
      './terrain.js': { groundHeight: () => 2, isWalkable: walkable, isDrivable: () => true, isWater: () => false },
      './player-car.js': {
        createPlayerCar: () => ({}),
        dressPlayerCar: (car, body, colorHex) => dressed.push({ body, colorHex }),
        updatePlayerCar: () => {}
      }
    }
  });

  const controller = Object.create(PlayerController.prototype);
  controller.colliders = [];
  controller._colliderCells = null;
  controller.movingObstacles = [];
  controller.mode = 'walk';
  controller.activeSpot = null;
  controller.nearSpot = null;
  controller._crashCooldown = 0;
  controller.player = {
    position: vec3(0, 2, 0),
    heading: 0,
    speed: 0,
    verticalVel: 0,
    jumping: false,
    jumpPrep: 0,
    mesh: { visible: true, position: vec3(), rotation: { y: 0 } },
    rig: { placed: true, reset() { this.placed = true; } },
    crowd: { begin() {}, add() {}, end() {} }
  };
  controller.car = {
    position: vec3(),
    heading: 0,
    speed: 0, vx: 0, vz: 0, angularVel: 0, steerAngle: 0,
    verticalVel: 0, groundY: 0, grounded: true, sinkTimer: 0, airTime: 0,
    lastDryX: 0, lastDryZ: 0, slip: 0, throttle: 0,
    basePitch: 0, baseRoll: 0, pitchVel: 0, rollVel: 0, heaveY: 0, heaveVel: 0,
    body: { halfLength: 2.2, halfWidth: 0.9 },
    chassisPivot: { rotation: { x: 0, z: 0 }, position: { y: 0 } },
    mesh: { visible: false, position: vec3(), rotation: { set() {} } },
    shadow: { position: { y: 0 }, scale: { set() {} } },
    headlights: [],
    variants: []
  };

  const fleet = {
    taken: [],
    released: [],
    spot: { x: 5, z: 3, heading: 1.2, body: 2, colorHex: 0xc9a22d, taken: false },
    nearestSpot() { return this.spot.taken ? null : this.spot; },
    takeSpot(spot) {
      if (spot.taken) return null;
      spot.taken = true;
      this.taken.push(spot);
      return { colorHex: spot.colorHex };
    },
    releaseSpot(spot, x, z, heading) {
      spot.taken = false;
      this.released.push({ spot, x, z, heading });
    },
    displacedSpots: (out) => out
  };
  const modeChanges = [];
  const events = [];
  controller.setDriving({
    parkedCars: fleet,
    traffic,
    onEvent: (kind, value) => events.push({ kind, value }),
    onModeChange: (mode) => modeChanges.push(mode)
  });
  return { controller, fleet, modeChanges, events, dressed };
}

test('entering the nearest parked car takes its spot, wears its paint and hides the walker', () => {
  const { controller, fleet, modeChanges, dressed } = harness();
  assert.equal(controller.enterCar(fleet.spot), true);
  assert.equal(controller.mode, 'drive');
  assert.equal(fleet.spot.taken, true);
  assert.deepEqual(dressed, [{ body: 2, colorHex: 0xc9a22d }]);
  assert.equal(controller.car.position.x, 5);
  assert.equal(controller.car.position.z, 3);
  assert.equal(controller.car.heading, 1.2);
  assert.equal(controller.car.mesh.visible, true);
  assert.equal(controller.player.mesh.visible, false);
  assert.deepEqual(modeChanges, ['drive']);
  assert.equal(controller.getActiveEntity(), controller.car);
});

test('a spot cannot be taken twice', () => {
  const { controller, fleet } = harness();
  fleet.spot.taken = true;
  assert.equal(controller.enterCar(fleet.spot), false);
  assert.equal(controller.mode, 'walk');
});

test('exiting rests the car where it stands and steps the walker out beside it', () => {
  const { controller, fleet, modeChanges } = harness();
  controller.enterCar(fleet.spot);
  controller.car.position.set(40, 3, -12);
  controller.car.heading = 0.4;
  assert.equal(controller.exitCar(), true);
  assert.equal(controller.mode, 'walk');
  assert.equal(fleet.released.length, 1);
  assert.equal(fleet.released[0].x, 40);
  assert.equal(fleet.released[0].z, -12);
  assert.equal(fleet.released[0].heading, 0.4);
  assert.equal(controller.car.mesh.visible, false);
  assert.equal(controller.player.mesh.visible, true);
  const side = Math.hypot(controller.player.position.x - 40, controller.player.position.z + 12);
  assert.ok(side > 1 && side < 4, `the walker stands beside the car (${side.toFixed(2)} m away)`);
  assert.deepEqual(modeChanges, ['drive', 'walk']);
});

test('exit stays in the car when no side is walkable, and keeps the spot taken', () => {
  const { controller, fleet, events } = harness({ walkable: () => false });
  controller.enterCar(fleet.spot);
  assert.equal(controller.exitCar(), false);
  assert.equal(controller.mode, 'drive');
  assert.equal(fleet.spot.taken, true, 'the car is re-taken after the probe release');
  assert.ok(events.some((e) => e.kind === 'blocked-exit'));
});

test('exit is refused mid-air and while being fished out of the river', () => {
  const { controller, fleet } = harness();
  controller.enterCar(fleet.spot);
  controller.car.grounded = false;
  assert.equal(controller.exitCar(), false);
  controller.car.grounded = true;
  controller.car.sinkTimer = 1;
  assert.equal(controller.exitCar(), false);
  assert.equal(controller.mode, 'drive');
});

test('map travel abandons the car at its last dry spot and returns on foot', () => {
  const { controller, fleet, modeChanges } = harness();
  controller.enterCar(fleet.spot);
  controller.car.lastDryX = 18;
  controller.car.lastDryZ = 22;
  controller.car.heading = 2;
  controller.abandonCar();
  assert.equal(controller.mode, 'walk');
  assert.equal(fleet.released[0].x, 18);
  assert.equal(fleet.released[0].z, 22);
  assert.equal(controller.car.mesh.visible, false);
  assert.deepEqual(modeChanges, ['drive', 'walk']);
});

test('the drive state feeds the engine audio only while driving', () => {
  const { controller, fleet } = harness();
  assert.equal(controller.getDriveState(), null);
  controller.enterCar(fleet.spot);
  controller.car.speed = -7;
  controller.car.throttle = -1;
  controller.car.slip = 2.5;
  controller.car.grounded = false;
  const state = controller.getDriveState();
  assert.equal(state.speed, 7);
  assert.equal(state.throttle, 1);
  assert.equal(state.slip, 2.5);
  assert.equal(state.airborne, true);
});

function trafficStub(car = { x: 9, z: -4, heading: 0.7, speed: 6, body: 0, colorHex: 0x2d5fa8, active: true }) {
  return {
    car,
    left: [],
    nearestCar(x, z, range) {
      return this.car.active && Math.hypot(this.car.x - x, this.car.z - z) < range + 2.5 ? this.car : null;
    },
    takeCar(c) {
      if (!c.active) return null;
      c.active = false;
      return { body: c.body, colorHex: c.colorHex, x: c.x, z: c.z, heading: c.heading, speed: c.speed };
    },
    leaveCar(left) { this.left.push(left); }
  };
}

test('a moving traffic car can be taken: the player drives on with its paint and its speed', () => {
  const traffic = trafficStub();
  const { controller, fleet, dressed } = harness({ traffic });
  fleet.spot.taken = true; // no parked car in reach
  controller.player.position.set(8, 2, -3);
  controller.nearSpot = controller.nearestCar(8, -3);
  assert.equal(controller.nearSpot.traffic, traffic.car);
  assert.equal(controller.enterCar(controller.nearSpot), true);
  assert.equal(controller.mode, 'drive');
  assert.equal(traffic.car.active, false, 'the car leaves the traffic pool');
  assert.deepEqual(dressed, [{ body: 0, colorHex: 0x2d5fa8 }]);
  assert.equal(controller.car.position.x, 9);
  assert.equal(controller.car.heading, 0.7);
  assert.equal(controller.car.speed, 6, 'it keeps rolling rather than stopping dead');
});

test('getting out of a car taken from traffic leaves it standing in the traffic pool, not the parked fleet', () => {
  const traffic = trafficStub();
  const { controller, fleet } = harness({ traffic });
  controller.enterCar({ traffic: traffic.car });
  controller.car.position.set(30, 2, 12);
  controller.car.heading = -0.5;
  assert.equal(controller.exitCar(), true);
  assert.equal(fleet.released.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(traffic.left)), [{ body: 0, colorHex: 0x2d5fa8, x: 30, z: 12, heading: -0.5 }]);
  assert.equal(controller.activeTraffic, null);
});

test('the closer of a parked car and a traffic car is the one in reach', () => {
  const traffic = trafficStub({ x: 1, z: 0, heading: 0, speed: 0, body: 1, colorHex: 0xffffff, active: true });
  const { controller, fleet } = harness({ traffic });
  assert.equal(controller.nearestCar(0, 0).traffic, traffic.car);
  traffic.car.x = 20;
  assert.equal(controller.nearestCar(5, 3), fleet.spot);
});
