import * as THREE from 'three/webgpu';
import { createCarBodies, createCarMaterials } from './car-model.js';
import { createContactShadowMaterial } from './tsl-materials.js';

// The player's car: arcade bicycle-model handling ported from the upstream taxi
// (mrdoob/slop-newyork controllers.js) and extended for Almada's LiDAR terrain. Gravity acts
// along the heading on the real grades, crests launch the car into ballistic air time, a
// dedicated handbrake drops lateral grip for drifting, and water and stair flights are walls
// while grounded. The mesh wears whichever parked car the player took (parked-cars.js).

const CAR_DRIVE = {
  // About 79 km/h flat out: quick off the line, but a top speed the narrow, steep streets can hold.
  speed: 22, reverseSpeed: 8, acceleration: 9,
  powerSpeed: 13, // Above ~47 km/h, engine power limits acceleration.
  rolling: 0.22, drag: 0.0011, coast: 0.8, brake: 11,
  wheelbase: 2.6, grip: 12.5, cornering: 14, // Wheelbase (m), tire and steering acceleration limits (m/s²).
  gravity: 9.81,
  gradeScale: 0.65, // Share of the real slope's pull along the heading: hills slow and help, without runaways.
  stickGravity: 22, // Downforce while the wheels touch: only a real crest at speed launches the car.
  steerIn: 3.2, steerOut: 9, // Rates (1/s) the steering input eases toward lock and back to centre.
  tireRecovery: 11, // Rate (1/s) the tyres cancel a sideways slide, within the grip limit.
  yawSettle: 9, // Rate (1/s) the car stops rotating once the steering is centred (5 while steering).
  airControl: 0.9, // Yaw authority in the air (rad/s² per unit steer), for styling jumps.
  handbrakeGripLoss: 0.78,
  handbrakeBrake: 5.5,
  quayLaunchSpeed: 12 // Fast enough and the quay edge is a ramp instead of a wall.
};

const SUBSTEP_RATE = 120;
const VERT_SCRATCH = { y: 0, verticalVel: 0, groundY: 0, grounded: true };
const GRADE_PROBE = 2.0;
const WATER_SURFACE = 0.08;
const LAND_THUD = 2.5;
const KERB_STEP = 0.08; // A rise this sudden in one substep is a kerb or a step edge...
const KERB_BUMP = 0.7; // ...which lifts the car at most this fast (m/s).
const SINK_SECONDS = 1.6;

function driveSpeed(speed, throttle, dt, drive) {
  // Turning can project tiny sideways motion back into speed after braking to zero.
  // Treat a crawl as stopped when changing direction, so this cannot hold the brakes forever.
  if (speed * throttle < 0 && Math.abs(speed) < 0.05) speed = 0;
  const braking = speed * throttle < 0;
  const magnitude = Math.abs(speed);
  const deceleration = drive.rolling + (!throttle ? drive.coast : braking ? Math.abs(throttle) * drive.brake : 0);
  const coasting = Math.max(0, magnitude - deceleration * dt) / (1 + drive.drag * magnitude * dt);
  if (!throttle || braking) return Math.sign(speed) * coasting;

  const limit = throttle < 0 ? drive.reverseSpeed : drive.speed;
  let acceleration = drive.acceleration;
  if (drive.powerSpeed) acceleration *= drive.powerSpeed / Math.max(drive.powerSpeed, magnitude);
  // Momentum above the powered limit (downhill runs, collisions) decays naturally instead of being clamped.
  return Math.sign(throttle) * Math.min(Math.max(limit, coasting), coasting + Math.abs(throttle) * acceleration * dt);
}

// Rise over run of the ground along the heading: positive means uphill ahead.
function gradeAlongHeading(groundHeight, x, z, sin, cos, probe = GRADE_PROBE) {
  return (groundHeight(x + sin * probe, z + cos * probe) - groundHeight(x - sin * probe, z - cos * probe)) / (2 * probe);
}

// Acceleration gravity puts along the heading on that grade (m/s², negative uphill).
function gradeAcceleration(grade, gravity = CAR_DRIVE.gravity) {
  return -gravity * grade / Math.hypot(1, grade);
}

// Grip under the handbrake: steering stays, the rear lets go sideways.
function handbrakeGrip(grip, fullGrip, handbrake, drive = CAR_DRIVE) {
  return {
    lateral: grip * (1 - drive.handbrakeGripLoss * handbrake),
    steering: grip + (fullGrip - grip) * handbrake
  };
}

// One vertical substep: follow the terrain while it stays under the wheels, fly when it falls
// away (crests), land with the measured impact speed. Returns the impact (m/s, 0 in the air
// and while rolling).
function verticalStep(state, groundY, step, gravity = CAR_DRIVE.gravity) {
  // A kerb is a step, not a ramp: the tyre rolls up it with a small bump rather than a launch.
  const rise = groundY - state.groundY;
  const terrainVel = rise > KERB_STEP ? Math.min(rise / step, KERB_BUMP) : rise / step;
  state.groundY = groundY;
  state.verticalVel -= gravity * step;
  state.y += state.verticalVel * step;
  if (state.y > groundY + 1e-4) {
    state.grounded = false;
    return 0;
  }
  const impact = state.grounded ? 0 : Math.max(0, terrainVel - state.verticalVel);
  state.y = groundY;
  state.verticalVel = terrainVel;
  state.grounded = true;
  return impact;
}

function createPlayerCar(scene) {
  const bodies = createCarBodies();
  const materials = createCarMaterials({ lit: true });
  const root = new THREE.Group();
  root.name = 'PlayerCar';
  root.rotation.order = 'YXZ';
  const chassisPivot = new THREE.Group();
  root.add(chassisPivot);

  const variants = bodies.map((body) => {
    const group = new THREE.Group();
    const parts = [
      { geometry: body.paint, material: materials.paint, castShadow: true },
      { geometry: body.trim, material: materials.trim, castShadow: true },
      { geometry: body.lamps, material: materials.lamps, castShadow: false },
      { geometry: body.glass, material: materials.glass, castShadow: false }
    ];
    for (const part of parts) {
      const mesh = new THREE.Mesh(part.geometry, part.material);
      mesh.castShadow = part.castShadow;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    group.visible = false;
    chassisPivot.add(group);
    return { body, group };
  });

  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI * 0.5);
  const shadow = new THREE.Mesh(shadowGeo, createContactShadowMaterial());
  shadow.position.y = 0.03;
  shadow.renderOrder = 998;
  root.add(shadow);

  const headlights = [];
  for (const side of [-1, 1]) {
    const spot = new THREE.SpotLight(0xfff8ec, 0, 42, 0.2, 0.85, 2);
    spot.position.set(side * 0.55, 0.72, 1.9);
    spot.target.position.set(side * (0.55 + 0.05), 0.72 - 10 * Math.tan(0.145), 1.9 + 10);
    chassisPivot.add(spot, spot.target);
    headlights.push(spot);
  }

  root.visible = false;
  scene.add(root);

  return {
    type: 'car',
    label: 'Borrowed car',
    mesh: root,
    chassisPivot,
    variants,
    shadow,
    headlights,
    paintMaterial: materials.paint,
    body: bodies[1],
    bodyIndex: 1,
    position: new THREE.Vector3(),
    heading: 0,
    speed: 0,
    vx: 0,
    vz: 0,
    angularVel: 0,
    steerAngle: 0,
    steerInput: 0,
    cameraHeading: 0,
    verticalVel: 0,
    groundY: 0,
    grounded: true,
    airTime: 0,
    sinkTimer: 0,
    lastDryX: 0,
    lastDryZ: 0,
    throttle: 0,
    slip: 0,
    basePitch: 0,
    baseRoll: 0,
    pitchVel: 0,
    rollVel: 0,
    heaveY: 0,
    heaveVel: 0,
    cameraTargetOffset: new THREE.Vector3(0, 0.95, 0),
    chaseDistance: 7.4,
    chaseHeight: 2.6,
    eyeHeight: 1.15,
    speedFov: 0.48,
    speedFovMax: 21
  };
}

// The chase camera looks between where the car points and where it is going, so a slide or a
// spin does not swing the view around with the chassis.
function updateCameraHeading(car, dt) {
  const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
  const vx = sin * car.speed + car.vx, vz = cos * car.speed + car.vz;
  let target = car.heading;
  if (car.speed > 2) {
    const travel = Math.atan2(vx, vz);
    target = car.heading + wrapAngle(travel - car.heading) * 0.65;
  }
  if (car.cameraHeading === undefined) car.cameraHeading = target;
  car.cameraHeading += wrapAngle(target - car.cameraHeading) * (1 - Math.exp(-dt * 4));
}

function wrapAngle(a) {
  return a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
}

// Show the taken parked car's silhouette and colour on the player's mesh.
function dressPlayerCar(car, bodyIndex, colorHex) {
  car.bodyIndex = bodyIndex;
  for (let i = 0; i < car.variants.length; i++) {
    car.variants[i].group.visible = i === bodyIndex;
    if (i === bodyIndex) car.body = car.variants[i].body;
  }
  car.paintMaterial.color.setHex(colorHex);
  car.shadow.scale.set(car.body.halfWidth * 2.3, car.body.halfLength * 2.15, 1);
  for (const spot of car.headlights) {
    const side = Math.sign(spot.position.x) || 1;
    spot.position.set(side * car.body.halfWidth * 0.62, 0.72, car.body.halfLength - 0.1);
    spot.target.position.set(spot.position.x + side * 0.05, 0.72 - 10 * Math.tan(0.145), spot.position.z + 10);
  }
}

// env: groundHeight(x, z), isDrivable(x, z), isWater(x, z),
//      resolveStatic(car) - push out of buildings, bollards and parked cars,
//      resolveMoving(car) - soft bounces off AI traffic and the tram,
//      onEvent(kind, value) - 'crash' | 'land' | 'splash' | 'recovered' feedback hooks.
function updatePlayerCar(car, keys, dt, env) {
  if (dt <= 0) return;
  car.steerInput ??= 0;

  if (car.sinkTimer > 0) {
    car.sinkTimer -= dt;
    car.position.y -= dt * 0.55;
    car.speed *= Math.max(0, 1 - dt * 4);
    car.vx *= Math.max(0, 1 - dt * 4);
    car.vz *= Math.max(0, 1 - dt * 4);
    car.throttle = 0;
    car.slip = 0;
    if (car.sinkTimer <= 0) {
      car.position.x = car.lastDryX;
      car.position.z = car.lastDryZ;
      car.position.y = car.groundY = env.groundHeight(car.lastDryX, car.lastDryZ);
      car.heading += Math.PI;
      car.speed = car.vx = car.vz = car.angularVel = car.verticalVel = 0;
      car.grounded = true;
      env.onEvent('recovered', 0);
    }
    return;
  }

  let throttle = 0;
  if (keys.forward) throttle = +keys.forward;
  else if (keys.backward) throttle = -keys.backward;
  const handbrakeInput = keys.up ? +keys.up : 0;

  let steerInput = 0;
  if (keys.left) steerInput = +keys.left;
  if (keys.right) steerInput = -keys.right;

  const D = CAR_DRIVE;
  const steps = Math.ceil(dt * SUBSTEP_RATE);
  const step = dt / steps;
  const steerResponse = 1 - Math.exp(-10 * step);
  const yawResponse = 1 - Math.exp(-5 * step);
  // Hands off the wheel and off the handbrake: the car settles its rotation quickly, so it holds a line.
  const settleResponse = 1 - Math.exp(-D.yawSettle * step);
  const tireResponse = 1 - Math.exp(-D.tireRecovery * step);
  // Keys are all-or-nothing: ease toward lock and spring back faster, so a tap is a small correction.
  const steerTarget = steerInput;
  car.throttle = throttle;
  let slipPeak = 0;

  for (let i = 0; i < steps; i++) {
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const vx = sin * car.speed + car.vx, vz = cos * car.speed + car.vz;
    const forward = vx * sin + vz * cos;
    const sideways = vx * cos - vz * sin;

    const handbrake = car.grounded ? handbrakeInput * Math.min(1, Math.abs(forward) / 5) : 0;
    let speed;
    if (car.grounded) {
      speed = driveSpeed(forward, throttle, step, D);
      const grade = gradeAlongHeading(env.groundHeight, car.position.x, car.position.z, sin, cos);
      speed += gradeAcceleration(grade) * D.gradeScale * step;
      if (handbrake) {
        speed = Math.sign(speed) * Math.max(0, Math.abs(speed) - D.handbrakeBrake * handbrake * step);
        if (!throttle && Math.abs(speed) < 0.6) speed = 0;
      }
    } else {
      speed = forward * (1 - 0.02 * step);
    }

    const acceleration = (speed - forward) / step;
    // Braking and cornering share tire grip; air resistance does not use it.
    const tireAcceleration = acceleration + D.drag * forward * Math.abs(forward);
    const grip = car.grounded ? Math.sqrt(Math.max(0, D.grip ** 2 - Math.min(D.grip ** 2, tireAcceleration ** 2))) : 0;
    const { lateral: lateralGrip, steering: steeringGrip } = handbrakeGrip(grip, D.grip, handbrake);

    // Full lock at parking speeds, progressively less steering at road speeds.
    const turn = D.wheelbase * D.cornering;
    const maxSteer = Math.atan(turn / Math.max(speed * speed, turn / Math.tan(0.60)));
    const toward = steerTarget - car.steerInput;
    const easing = Math.abs(steerTarget) > Math.abs(car.steerInput) && steerTarget * car.steerInput >= 0 ? D.steerIn : D.steerOut;
    car.steerInput += toward * (1 - Math.exp(-easing * step));
    car.steerAngle += (car.steerInput * maxSteer - car.steerAngle) * steerResponse;
    if (car.grounded) {
      const yawLimit = steeringGrip / Math.max(2, Math.abs(speed));
      const targetYaw = Math.max(-yawLimit, Math.min(yawLimit, speed * Math.tan(car.steerAngle) / D.wheelbase));
      // Collision spin remains part of the yaw velocity; the tires gradually regain control.
      const yawStep = steeringGrip * 0.65 * step;
      const response = !steerInput && !handbrake ? settleResponse : yawResponse;
      car.angularVel += Math.max(-yawStep, Math.min(yawStep, (targetYaw - car.angularVel) * response));
    } else {
      car.angularVel += (car.steerInput * D.airControl - car.angularVel * 0.4) * step;
    }
    car.heading += car.angularVel * step;

    // Turning the chassis must not instantly rotate its momentum. Tires remove sideways slip
    // with a bounded force; longitudinal momentum, including impacts, stays in speed.
    const nextSin = Math.sin(car.heading), nextCos = Math.cos(car.heading);
    const worldX = sin * speed + cos * sideways;
    const worldZ = cos * speed - sin * sideways;
    car.speed = worldX * nextSin + worldZ * nextCos;
    const slip = worldX * nextCos - worldZ * nextSin;
    const correction = Math.max(-lateralGrip * step, Math.min(lateralGrip * step, -slip * tireResponse));
    car.vx = nextCos * (slip + correction);
    car.vz = -nextSin * (slip + correction);
    slipPeak = Math.max(slipPeak, Math.abs(slip + correction));

    const prevX = car.position.x, prevZ = car.position.z;
    car.position.x += (nextSin * car.speed + car.vx) * step;
    car.position.z += (nextCos * car.speed + car.vz) * step;

    // Water and stair flights are walls while grounded; a fast run takes the quay edge as a ramp.
    if (car.grounded) {
      const noseX = car.position.x + nextSin * car.body.halfLength;
      const noseZ = car.position.z + nextCos * car.body.halfLength;
      const blockedAt = !env.isDrivable(car.position.x, car.position.z) ? 'centre'
        : !env.isDrivable(noseX, noseZ) ? 'nose' : null;
      const rampingOff = blockedAt && env.isWater(blockedAt === 'nose' ? noseX : car.position.x, blockedAt === 'nose' ? noseZ : car.position.z)
        && Math.abs(car.speed) > D.quayLaunchSpeed;
      if (blockedAt && !rampingOff) {
        car.position.x = prevX;
        car.position.z = prevZ;
        const hit = Math.abs(car.speed);
        car.speed = -car.speed * 0.35;
        car.vx *= 0.3;
        car.vz *= 0.3;
        if (hit > 2) env.onEvent('crash', hit);
      }
    }

    env.resolveStatic(car);

    const vert = VERT_SCRATCH;
    vert.y = car.position.y;
    vert.verticalVel = car.verticalVel;
    vert.groundY = car.groundY;
    vert.grounded = car.grounded;
    const impact = verticalStep(vert, env.groundHeight(car.position.x, car.position.z), step, vert.grounded ? D.stickGravity : D.gravity);
    car.position.y = vert.y;
    car.verticalVel = vert.verticalVel;
    car.groundY = vert.groundY;
    car.grounded = vert.grounded;
    if (car.grounded && env.isDrivable(car.position.x, car.position.z)) {
      car.lastDryX = car.position.x;
      car.lastDryZ = car.position.z;
    }
    if (impact > 0.5) {
      car.heaveVel += Math.min(1.6, impact * 0.16);
      car.pitchVel += Math.min(8, impact) * 0.05;
      if (impact > LAND_THUD) env.onEvent('land', impact);
      car.speed *= 1 - Math.min(0.22, impact * 0.015);
    }
    if (car.position.y <= WATER_SURFACE && env.isWater(car.position.x, car.position.z)) {
      car.position.y = WATER_SURFACE;
      car.verticalVel = 0;
      car.grounded = false;
      car.sinkTimer = SINK_SECONDS;
      env.onEvent('splash', Math.abs(car.speed));
      break;
    }

    // Suspension: pitch dips under acceleration, roll leans against lateral correction.
    const targetPitch = -Math.max(-1, Math.min(1, acceleration / D.acceleration)) * 0.026;
    const targetRoll = Math.max(-0.09, Math.min(0.09, correction / step * 0.012));
    car.pitchVel += ((targetPitch - car.chassisPivot.rotation.x) * 68 - car.pitchVel * 11.2) * step;
    car.rollVel += ((targetRoll - car.chassisPivot.rotation.z) * 68 - car.rollVel * 11.2) * step;
    car.chassisPivot.rotation.x = Math.max(-0.22, Math.min(0.22, car.chassisPivot.rotation.x + car.pitchVel * step));
    car.chassisPivot.rotation.z = Math.max(-0.26, Math.min(0.26, car.chassisPivot.rotation.z + car.rollVel * step));
    car.heaveVel += (-car.heaveY * 85 - car.heaveVel * 12) * step;
    car.heaveY = Math.max(-0.1, Math.min(0.16, car.heaveY + car.heaveVel * step));
  }

  env.resolveMoving(car);
  car.slip = slipPeak;
  car.airTime = car.grounded ? 0 : car.airTime + dt;
  car.chassisPivot.position.y = car.heaveY;
  updateCameraHeading(car, dt);

  // The body follows the ground under the axles and tracks; in the air the nose eases over.
  let targetPitch, targetRoll;
  if (car.grounded) {
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const axle = car.body.halfLength * 0.72, track = car.body.halfWidth;
    const front = env.groundHeight(car.position.x + sin * axle, car.position.z + cos * axle);
    const rear = env.groundHeight(car.position.x - sin * axle, car.position.z - cos * axle);
    const left = env.groundHeight(car.position.x - cos * track, car.position.z + sin * track);
    const right = env.groundHeight(car.position.x + cos * track, car.position.z - sin * track);
    targetPitch = -Math.atan2(front - rear, axle * 2);
    targetRoll = Math.atan2(left - right, track * 2);
  } else {
    targetPitch = Math.max(-0.35, Math.min(0.3, -car.verticalVel * 0.03));
    targetRoll = 0;
  }
  const poseEase = 1 - Math.exp(-dt * (car.grounded ? 11 : 2.6));
  car.basePitch += (targetPitch - car.basePitch) * poseEase;
  car.baseRoll += (targetRoll - car.baseRoll) * poseEase;
}

export {
  CAR_DRIVE, driveSpeed, gradeAlongHeading, gradeAcceleration, handbrakeGrip, verticalStep,
  createPlayerCar, dressPlayerCar, updatePlayerCar
};
