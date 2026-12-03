const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const playerCar = loadModule(readFileSync(join(__dirname, '../js/player-car.js'), 'utf8'), {
  imports: {
    'three/webgpu': {},
    './car-model.js': {},
    './tsl-materials.js': {}
  }
});
const { CAR_DRIVE, driveSpeed, gradeAlongHeading, gradeAcceleration, handbrakeGrip, verticalStep, updatePlayerCar } = playerCar;

test('driveSpeed accelerates from rest, caps at top speed and lets excess momentum decay', () => {
  let speed = 0;
  for (let i = 0; i < 60; i++) speed = driveSpeed(speed, 1, 1 / 60, CAR_DRIVE);
  assert.ok(speed > 5, `one second of full throttle reaches ${speed.toFixed(2)} m/s`);

  speed = CAR_DRIVE.speed;
  const capped = driveSpeed(speed, 1, 1 / 60, CAR_DRIVE);
  assert.ok(capped <= CAR_DRIVE.speed + 1e-9, 'the engine cannot push past the top speed');

  const over = driveSpeed(CAR_DRIVE.speed + 10, 1, 1 / 60, CAR_DRIVE);
  assert.ok(over < CAR_DRIVE.speed + 10, 'downhill or impact momentum above the limit decays');
  assert.ok(over > CAR_DRIVE.speed, 'but is not clamped away in one step');
});

test('driveSpeed brakes hard against opposite throttle and coasts to a stop', () => {
  const braked = driveSpeed(10, -1, 0.5, CAR_DRIVE);
  const coasted = driveSpeed(10, 0, 0.5, CAR_DRIVE);
  assert.ok(braked < coasted, 'braking sheds more speed than coasting');
  assert.ok(braked >= 0, 'braking never reverses through zero in one step');
  assert.equal(driveSpeed(0.01, -1, 0.1, CAR_DRIVE) <= 0.01, true);
});

test('grade along the heading reads uphill ahead as positive and gravity opposes it', () => {
  const ground = (x) => x * 0.2; // 20 % climb toward +x
  const east = gradeAlongHeading(ground, 0, 0, 1, 0);
  assert.ok(Math.abs(east - 0.2) < 1e-9);
  const west = gradeAlongHeading(ground, 0, 0, -1, 0);
  assert.ok(Math.abs(west + 0.2) < 1e-9);
  assert.ok(gradeAcceleration(east) < 0, 'climbing costs speed');
  assert.ok(gradeAcceleration(west) > 0, 'descending gains speed');
  assert.ok(Math.abs(gradeAcceleration(0.2)) > 1.8 && Math.abs(gradeAcceleration(0.2)) < 2.0,
    'a 20 % Almada street pulls with about 1.9 m/s²');
});

test('the handbrake sheds lateral grip but keeps the steering grip', () => {
  const grip = 8;
  const loose = handbrakeGrip(grip, CAR_DRIVE.grip, 1);
  assert.ok(loose.lateral < grip * 0.3, 'the rear lets go for the drift');
  assert.ok(loose.steering >= CAR_DRIVE.grip - 1e-9, 'the front keeps turning the car');
  const firm = handbrakeGrip(grip, CAR_DRIVE.grip, 0);
  assert.equal(firm.lateral, grip);
  assert.equal(firm.steering, grip);
});

test('verticalStep follows rising ground, launches over a crest and lands with the impact speed', () => {
  const step = 1 / 120;
  const state = { y: 0, verticalVel: 0, groundY: 0, grounded: true };

  // Climb: the terrain carries the car and stores its climb rate.
  verticalStep(state, 0.05, step);
  assert.equal(state.grounded, true);
  assert.equal(state.y, 0.05);
  assert.ok(state.verticalVel > 5, 'climbing at 6 m/s vertically');

  // Crest: the ground falls away faster than gravity can pull the car down.
  const impactAtCrest = verticalStep(state, -0.2, step);
  assert.equal(state.grounded, false);
  assert.equal(impactAtCrest, 0);
  assert.ok(state.y > -0.2, 'the car is airborne above the dropping road');

  // Fall until landing on level ground far below; the impact is the closing speed.
  let impact = 0;
  for (let i = 0; i < 1200 && !state.grounded; i++) impact = verticalStep(state, -0.2, step);
  assert.equal(state.grounded, true);
  assert.equal(state.y, -0.2);
  assert.ok(impact > 3, `landing reports a real thud (${impact.toFixed(2)} m/s)`);
});

function makeCar() {
  return {
    position: { x: 0, y: 0, z: 0 },
    heading: 0,
    speed: 0, vx: 0, vz: 0, angularVel: 0, steerAngle: 0,
    verticalVel: 0, groundY: 0, grounded: true, airTime: 0, sinkTimer: 0,
    lastDryX: 0, lastDryZ: 0, throttle: 0, slip: 0,
    basePitch: 0, baseRoll: 0, pitchVel: 0, rollVel: 0, heaveY: 0, heaveVel: 0,
    body: { halfLength: 2.2, halfWidth: 0.9 },
    chassisPivot: { rotation: { x: 0, z: 0 }, position: { y: 0 } }
  };
}

function makeEnv(overrides = {}) {
  const events = [];
  return {
    events,
    groundHeight: () => 0,
    isDrivable: () => true,
    isWater: () => false,
    resolveStatic: () => {},
    resolveMoving: () => {},
    onEvent: (kind, value) => events.push({ kind, value }),
    ...overrides
  };
}

test('full throttle moves the car forward along its heading', () => {
  const car = makeCar();
  const env = makeEnv();
  const keys = { forward: 1, backward: 0, left: 0, right: 0, up: 0 };
  for (let i = 0; i < 120; i++) updatePlayerCar(car, keys, 1 / 60, env);
  assert.ok(car.speed > 8, `two seconds of throttle reach ${car.speed.toFixed(1)} m/s`);
  assert.ok(car.position.z > 10, 'heading 0 drives toward +z');
  assert.ok(Math.abs(car.position.x) < 0.5, 'and holds its line');
});

test('water ahead is a wall at low speed: the car bounces back with a thud', () => {
  const car = makeCar();
  car.speed = 6;
  const env = makeEnv({
    isDrivable: (x, z) => z < 4,
    isWater: (x, z) => z >= 4
  });
  const keys = { forward: 0, backward: 0, left: 0, right: 0, up: 0 };
  for (let i = 0; i < 60; i++) updatePlayerCar(car, keys, 1 / 60, env);
  assert.ok(car.position.z < 4, 'the quay edge stops the car');
  assert.ok(env.events.some((e) => e.kind === 'crash'), 'hitting the edge thuds');
});

test('a fast run takes the quay as a ramp, splashes into the Tejo and is fished out dry', () => {
  const car = makeCar();
  car.speed = 20;
  car.position.z = 0;
  const env = makeEnv({
    groundHeight: (x, z) => (z < 4 ? 2 : -0.6),
    isDrivable: (x, z) => z < 4,
    isWater: (x, z) => z >= 4
  });
  car.position.y = car.groundY = 2;
  const keys = { forward: 1, backward: 0, left: 0, right: 0, up: 0 };
  for (let i = 0; i < 300 && !env.events.some((e) => e.kind === 'splash'); i++) {
    updatePlayerCar(car, keys, 1 / 60, env);
  }
  assert.ok(env.events.some((e) => e.kind === 'splash'), 'the car flies off the quay and splashes');
  assert.ok(car.sinkTimer > 0, 'it sinks for a moment');
  for (let i = 0; i < 300 && car.sinkTimer > 0; i++) updatePlayerCar(car, keys, 1 / 60, env);
  assert.ok(env.events.some((e) => e.kind === 'recovered'));
  assert.ok(env.isDrivable(car.position.x, car.position.z), 'recovered onto dry land');
  assert.equal(car.speed, 0);
});

test('stairs stay walls even at speed when they are not water', () => {
  const car = makeCar();
  car.speed = 25;
  const env = makeEnv({
    isDrivable: (x, z) => z < 6,
    isWater: () => false
  });
  const keys = { forward: 1, backward: 0, left: 0, right: 0, up: 0 };
  for (let i = 0; i < 90; i++) updatePlayerCar(car, keys, 1 / 60, env);
  assert.ok(car.position.z < 6, 'a stair flight never becomes a ramp');
});

test('the handbrake turns a fast corner into a drift: the car slides sideways', () => {
  const keys = { forward: 1, backward: 0, left: 1, right: 0, up: 0 };
  const run = (handbrake) => {
    const car = makeCar();
    car.speed = 18;
    const env = makeEnv();
    let peakSlip = 0;
    for (let i = 0; i < 90; i++) {
      updatePlayerCar(car, { ...keys, up: handbrake }, 1 / 60, env);
      peakSlip = Math.max(peakSlip, car.slip);
    }
    return peakSlip;
  };
  const gripSlip = run(0);
  const driftSlip = run(1);
  assert.ok(driftSlip > gripSlip * 1.5, `handbrake slides harder (${driftSlip.toFixed(2)} vs ${gripSlip.toFixed(2)} m/s)`);
  assert.ok(driftSlip > 1.5, 'enough slide to screech the tyres');
});

test('a crest at speed gives real air time and a weighty landing', () => {
  const car = makeCar();
  car.speed = 25;
  // A 20 % climb to a crest at z = 30, then flat below.
  const env = makeEnv({
    groundHeight: (x, z) => (z < 30 ? Math.max(0, z) * 0.2 : 0)
  });
  const keys = { forward: 1, backward: 0, left: 0, right: 0, up: 0 };
  let peakAir = 0;
  let landed = false;
  for (let i = 0; i < 600; i++) {
    updatePlayerCar(car, keys, 1 / 60, env);
    if (!car.grounded) peakAir = Math.max(peakAir, car.airTime);
    if (peakAir > 0 && car.grounded) { landed = true; break; }
  }
  assert.ok(peakAir > 0.5, `the crest launches the car (${peakAir.toFixed(2)} s of air)`);
  assert.ok(landed, 'and it lands again');
  assert.ok(env.events.some((e) => e.kind === 'land'), 'with a felt landing');
  assert.ok(car.speed > 10, 'landing is forgiving: most speed survives');
});

test('a tapped steering key makes a small correction; a held key reaches full lock', () => {
  const tap = makeCar();
  tap.speed = 10;
  const env = makeEnv();
  updatePlayerCar(tap, { forward: 0, backward: 0, left: 1, right: 0, up: 0 }, 1 / 20, env);
  const held = makeCar();
  held.speed = 10;
  for (let i = 0; i < 40; i++) updatePlayerCar(held, { forward: 0, backward: 0, left: 1, right: 0, up: 0 }, 1 / 60, env);
  assert.ok(tap.steerInput > 0 && tap.steerInput < 0.25, `a 50 ms tap steers ${tap.steerInput.toFixed(2)} of lock`);
  assert.ok(held.steerInput > 0.85, `two thirds of a second steers ${held.steerInput.toFixed(2)} of lock`);
  for (let i = 0; i < 20; i++) updatePlayerCar(held, { forward: 0, backward: 0, left: 0, right: 0, up: 0 }, 1 / 60, env);
  assert.ok(held.steerInput < 0.1, 'letting go springs back to centre faster than it turned in');
});

test('hills pull at two-thirds strength: a coasting car on a 20 % descent does not run away', () => {
  const car = makeCar();
  const env = makeEnv({ groundHeight: (x, z) => -z * 0.2 });
  const keys = { forward: 0, backward: 0, left: 0, right: 0, up: 0 };
  for (let i = 0; i < 300; i++) updatePlayerCar(car, keys, 1 / 60, env);
  assert.ok(car.speed > 0.5, `the slope still rolls the car downhill (${car.speed.toFixed(2)} m/s)`);
  assert.ok(car.speed < 6, `five seconds downhill reach only ${car.speed.toFixed(1)} m/s`);
});

test('the chase camera heading leans toward the direction of travel in a slide', () => {
  const car = makeCar();
  car.speed = 12;
  car.vx = 6; // sliding sideways toward +x while pointing along +z
  car.cameraHeading = 0;
  const keys = { forward: 0, backward: 0, left: 0, right: 0, up: 1 };
  for (let i = 0; i < 10; i++) updatePlayerCar(car, keys, 1 / 60, makeEnv());
  const travel = Math.atan2(Math.sin(car.heading) * car.speed + car.vx, Math.cos(car.heading) * car.speed + car.vz);
  assert.ok(car.cameraHeading > car.heading + 0.02, 'the view turns toward the slide');
  assert.ok(car.cameraHeading < travel, 'but stays between the nose and the travel direction');
});

test('rolling up a kerb bumps the car without launching it', () => {
  const step = 1 / 120;
  const state = { y: 0, verticalVel: 0, groundY: 0, grounded: true };
  verticalStep(state, 0.18, step, CAR_DRIVE.stickGravity);
  assert.equal(state.y, 0.18);
  assert.ok(state.verticalVel <= 0.7, `the kerb lifts at ${state.verticalVel.toFixed(2)} m/s`);
  let airborne = 0;
  for (let i = 0; i < 120; i++) { verticalStep(state, 0.18, step, CAR_DRIVE.gravity); if (!state.grounded) airborne += step; }
  assert.ok(airborne < 0.2, `a hop of ${airborne.toFixed(2)} s at most`);
});
