import * as THREE from 'three/webgpu';
import { WORLD_BOUNDS, SPAWN, isTypingInField } from './world-config.js';
import { createContactShadowMaterial, cityUniforms } from './tsl-materials.js';
import { PersonCrowd, PersonRig } from './pedestrians.js';
import { polygonContact } from './building-collision.js';
import { groundHeight, isWalkable, isDrivable, isWater } from './terrain.js';
import { createPlayerCar, dressPlayerCar, updatePlayerCar } from './player-car.js';

// The player on foot and behind the wheel: keyboard, touch and gamepad input, walking,
// jumping, entering and driving any parked or moving car, and collision with the buildings.

const PLAYER_RADIUS = 0.48;
const PLAYER_HEIGHT = 1.9;
const CAR_HEIGHT = 1.5;
const ENTER_RANGE = 3.6;
const TRAFFIC_ENTER_RANGE = 1.8; // From the car's outline, about the centre range for a parked car.
const walkingGround = (_owner, x, z) => groundHeight(x, z);

const circleBody = { car: false, radius: 0 };

function buildingContact(c, x, y, z, radius, contact) {
  if (c.disabled) return false;
  if (y >= c.maxY || y + PLAYER_HEIGHT <= (c.minY ?? 0)) return false;
  if (x + radius <= c.minX || x - radius >= c.maxX || z + radius <= c.minZ || z - radius >= c.maxZ) return false;
  circleBody.radius = radius;
  return polygonContact(c.polygon, x, z, circleBody, contact);
}

function carContact(c, x, y, z, body, extX, extZ, contact) {
  if (c.disabled) return false;
  if (y >= c.maxY || y + CAR_HEIGHT <= (c.minY ?? 0)) return false;
  if (x + extX <= c.minX || x - extX >= c.maxX || z + extZ <= c.minZ || z - extZ >= c.maxZ) return false;
  return polygonContact(c.polygon, x, z, body, contact);
}

class PlayerController {
  constructor(scene, colliders = []) {
    this.scene = scene;
    this.colliders = colliders;
    this.movingObstacles = [];
    this._colliderCells = null;

    this.keys = { forward: false, backward: false, left: false, right: false, up: false, enter: false };
    this.player = this.createPlayer();
    this.player.mesh.traverse((child) => {
      if (child.isMesh && !child.material?.isMeshBasicNodeMaterial && !child.material?.transparent) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    this.mode = 'walk';
    this.car = createPlayerCar(scene);
    this.driving = null;
    this.activeSpot = null;
    this.activeTraffic = null; // the look of a car taken from traffic, handed back on the way out
    this.nearSpot = null; // the car in reach on foot: a parked spot or { traffic: car }
    this._enterHeld = false;
    this._crashCooldown = 0;
    this._carEnv = {
      groundHeight,
      isDrivable,
      isWater,
      resolveStatic: (car) => this.resolveCarStatic(car),
      resolveMoving: (car) => this.resolveCarMoving(car),
      onEvent: (kind, value) => this.driving?.onEvent?.(kind, value, this.car)
    };

    this.bindKeyboard();
    this.teleportTo(SPAWN.x, SPAWN.z, SPAWN.heading);
  }

  // Wires the world the car interacts with (main.js): the parked-car fleet it borrows from and
  // the feedback hooks for sound, toasts and the HUD.
  setDriving({ parkedCars, traffic = null, onEvent, onModeChange }) {
    this.driving = { parkedCars, traffic, onEvent, onModeChange };
  }

  bindKeyboard() {
    const bindings = {
      forward: ['KeyW', 'ArrowUp'],
      backward: ['KeyS', 'ArrowDown'],
      left: ['KeyA', 'ArrowLeft'],
      right: ['KeyD', 'ArrowRight'],
      up: ['Space', 'KeyE'],
      enter: ['KeyF']
    };
    const actionsByCode = new Map(Object.entries(bindings).flatMap(([action, codes]) => codes.map((code) => [code, action])));
    this._pressedCodes = new Set();
    this._keyboardKeys = {};
    this._touchKeys = {};
    this._gamepadKeys = {};

    const onKey = (e, isDown) => {
      const action = actionsByCode.get(e.code);
      if (!action || (isDown && isTypingInField(e))) return;
      if (isDown) this._pressedCodes.add(e.code);
      else this._pressedCodes.delete(e.code);
      this._keyboardKeys[action] = bindings[action].some((code) => this._pressedCodes.has(code));
      this._blendInput(action);
    };

    window.addEventListener('keydown', (e) => onKey(e, true));
    window.addEventListener('keyup', (e) => onKey(e, false));
    window.addEventListener('blur', () => this.resetInput());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.resetInput();
    });
  }

  _blendInput(action) {
    const keyboard = this._keyboardKeys[action] || false;
    const touch = this._touchKeys[action] || false;
    const gamepad = this._gamepadKeys[action] || false;
    const strength = Math.max(keyboard, touch, gamepad);
    this.keys[action] = keyboard === true || touch === true || gamepad === true ? true : strength || false;
  }

  _setAnalogInput(source, action, value) {
    if (!Object.hasOwn(this.keys, action)) return;
    const strength = Number(value);
    source[action] = typeof value === 'boolean' ? value : Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0;
    this._blendInput(action);
  }

  setTouchInput(action, value) {
    this._setAnalogInput(this._touchKeys, action, value);
  }

  setGamepadInput(action, value) {
    this._setAnalogInput(this._gamepadKeys, action, value);
  }

  clearTouchInput() {
    this._touchKeys = {};
    for (const action of Object.keys(this.keys)) this._blendInput(action);
  }

  clearGamepadInput() {
    this._gamepadKeys = {};
    for (const action of Object.keys(this.keys)) this._blendInput(action);
  }

  resetInput() {
    this._pressedCodes.clear();
    this._keyboardKeys = {};
    this._touchKeys = {};
    this._gamepadKeys = {};
    for (const action of Object.keys(this.keys)) this.keys[action] = false;
  }

  getPlayer() {
    return this.player;
  }

  getActiveEntity() {
    return this.mode === 'drive' ? this.car : this.player;
  }

  // What the engine and tyre audio follows (audio-sources.js); null while on foot.
  getDriveState() {
    if (this.mode !== 'drive') return null;
    const car = this.car;
    const state = this._driveState ??= { speed: 0, throttle: 0, slip: 0, airborne: false, sinking: false };
    state.speed = Math.abs(car.speed);
    state.throttle = Math.abs(car.throttle);
    state.slip = car.slip;
    state.airborne = !car.grounded;
    state.sinking = car.sinkTimer > 0;
    return state;
  }

  createPlayer() {
    const root = new THREE.Group();
    root.name = 'Player';

    const crowd = new PersonCrowd(1, { farDistance: Infinity });
    crowd.meshes.forEach((m) => this.scene.add(m));
    const rig = new PersonRig({ seed: 4.2, scale: 1.0, girth: 1.02, hair: 0.18, armSwing: 1.0 });

    const shadowGeo = new THREE.PlaneGeometry(0.95, 0.95);
    shadowGeo.rotateX(-Math.PI * 0.5);
    const shadow = new THREE.Mesh(shadowGeo, createContactShadowMaterial());
    shadow.position.y = 0.02;
    shadow.renderOrder = 998;
    root.add(shadow);

    this.scene.add(root);

    return {
      label: 'Pedestrian',
      mesh: root,
      shadow,
      crowd,
      rig,
      position: new THREE.Vector3(SPAWN.x, groundHeight(SPAWN.x, SPAWN.z), SPAWN.z),
      heading: SPAWN.heading,
      speed: 0,
      verticalVel: 0,
      jumping: false,
      jumpPrep: 0,
      cameraTargetOffset: new THREE.Vector3(0, 1.55, 0),
      chaseDistance: 4.3,
      chaseHeight: 1.95
    };
  }

  teleportTo(x, z, heading = Math.PI) {
    if (this.mode === 'drive') this.abandonCar();
    const p = this.player;
    this.resetInput();
    const destination = this.findClearPosition(x, z);
    if (destination) {
      p.position.x = destination.x;
      p.position.z = destination.z;
      p.heading = heading;
    }
    p.position.y = groundHeight(p.position.x, p.position.z);
    p.speed = 0;
    p.verticalVel = 0;
    p.jumping = false;
    p.jumpPrep = 0;
    p.shadow.position.y = 0.02;
    p.shadow.scale.set(1, 1, 1);
    p.mesh.visible = true;
    p.rig.reset(p.position.x, p.position.z, p.heading, walkingGround, this);
    p.crowd.begin();
    p.crowd.add(p.rig, 0);
    p.crowd.end();
    p.mesh.position.copy(p.position);
    p.mesh.rotation.y = p.heading;
    return { x: p.position.x, z: p.position.z };
  }

  clampToWorld(x, z) {
    return {
      x: Math.max(WORLD_BOUNDS.minX, Math.min(WORLD_BOUNDS.maxX, x)),
      z: Math.max(WORLD_BOUNDS.minZ, Math.min(WORLD_BOUNDS.maxZ, z))
    };
  }

  isClear(x, z) {
    if (!isWalkable(x, z)) return false;
    const y = groundHeight(x, z);
    for (const c of this.nearColliders(x, z, PLAYER_RADIUS + 0.1)) {
      if (buildingContact(c, x, y, z, PLAYER_RADIUS + 0.1)) return false;
    }
    return true;
  }

  findClearPosition(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const origin = this.clampToWorld(x, z);
    if (this.isClear(origin.x, origin.z)) return origin;
    for (let distance = 2; distance <= 128; distance += 2) {
      for (let i = 0; i < 32; i++) {
        const angle = i * Math.PI / 16;
        const p = this.clampToWorld(origin.x + Math.cos(angle) * distance, origin.z + Math.sin(angle) * distance);
        if (this.isClear(p.x, p.z)) return p;
      }
    }
    return null;
  }

  getGroundHeight(x = this.player.position.x, z = this.player.position.z) {
    return groundHeight(x, z);
  }

  // Static colliders within `r` of (x, z), kept in their original order and indexed once into 48 m cells.
  nearColliders(x, z, r) {
    const CELL = 48;
    const key = (ix, iz) => (ix + 4096) * 8192 + (iz + 4096);
    if (!this._colliderCells) {
      this._colliderCells = new Map();
      this.colliders.forEach((c, i) => {
        c._order = i;
        for (let ix = Math.floor(c.minX / CELL); ix <= Math.floor(c.maxX / CELL); ix++) {
          for (let iz = Math.floor(c.minZ / CELL); iz <= Math.floor(c.maxZ / CELL); iz++) {
            const k = key(ix, iz);
            let list = this._colliderCells.get(k);
            if (!list) this._colliderCells.set(k, (list = []));
            list.push(c);
          }
        }
      });
      this._nearList = [];
      this._nearStamp = 0;
    }
    const out = this._nearList;
    out.length = 0;
    const stamp = ++this._nearStamp;
    for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
        const list = this._colliderCells.get(key(ix, iz));
        if (!list) continue;
        for (const c of list) {
          if (c._seen === stamp) continue;
          c._seen = stamp;
          out.push(c);
        }
      }
    }
    if (out.length > 1) out.sort((a, b) => a._order - b._order);
    return out;
  }

  resolveHorizontalCollision(pos, radius) {
    pos.x = Math.max(WORLD_BOUNDS.minX, Math.min(WORLD_BOUNDS.maxX, pos.x));
    pos.z = Math.max(WORLD_BOUNDS.minZ, Math.min(WORLD_BOUNDS.maxZ, pos.z));

    const contact = this._buildingContact ??= { nx: 0, nz: 0, depth: 0 };
    const reach = radius + 6;
    let gx = pos.x;
    let gz = pos.z;
    let near = this.nearColliders(gx, gz, reach);
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      if (!buildingContact(c, pos.x, pos.y, pos.z, radius, contact)) continue;
      pos.x += contact.nx * contact.depth;
      pos.z += contact.nz * contact.depth;
      // A push that carried it far from where the candidates were gathered: gather them again around where it is now,
      // carrying on in the same order
      if (Math.abs(pos.x - gx) > 5 || Math.abs(pos.z - gz) > 5) {
        gx = pos.x;
        gz = pos.z;
        const order = c._order;
        near = this.nearColliders(gx, gz, reach);
        i = -1;
        while (i + 1 < near.length && near[i + 1]._order <= order) i++;
      }
    }
  }

  enterCar(spot) {
    if (spot.traffic) return this.enterTrafficCar(spot.traffic);
    const taken = this.driving.parkedCars.takeSpot(spot);
    if (!taken) return false;
    this.activeSpot = spot;
    this.startDriving(spot.body, spot.colorHex, spot.x, spot.z, spot.heading, 0);
    return true;
  }

  // Takes a car out of traffic, moving or not: the player's car carries on with its motion.
  enterTrafficCar(trafficCar) {
    const taken = this.driving.traffic?.takeCar(trafficCar);
    if (!taken) return false;
    this.activeTraffic = { body: taken.body, colorHex: taken.colorHex };
    this.startDriving(taken.body, taken.colorHex, taken.x, taken.z, taken.heading, taken.speed);
    return true;
  }

  startDriving(bodyIndex, colorHex, x, z, heading, speed) {
    const car = this.car;
    dressPlayerCar(car, bodyIndex, colorHex);
    car.position.set(x, groundHeight(x, z), z);
    car.heading = heading;
    car.cameraHeading = heading;
    car.speed = speed;
    car.vx = car.vz = car.angularVel = car.steerAngle = car.steerInput = car.verticalVel = 0;
    car.pitchVel = car.rollVel = car.heaveY = car.heaveVel = 0;
    car.basePitch = car.baseRoll = 0;
    car.chassisPivot.rotation.x = car.chassisPivot.rotation.z = 0;
    car.groundY = car.position.y;
    car.grounded = true;
    car.sinkTimer = 0;
    car.airTime = 0;
    car.lastDryX = x;
    car.lastDryZ = z;
    car.mesh.visible = true;
    this.poseCar();

    const p = this.player;
    p.mesh.visible = false;
    p.rig.placed = false;
    p.crowd.begin();
    p.crowd.end();

    this.mode = 'drive';
    this.nearSpot = null;
    this.driving.onModeChange?.('drive');
  }

  // Puts the driven car, at rest, at the start of a time trial (drive-games.js).
  placeCar(x, z, heading) {
    if (this.mode !== 'drive') return false;
    const car = this.car;
    this.resetInput();
    this.startDriving(car.bodyIndex, car.paintMaterial.color.getHex(), x, z, heading, 0);
    return true;
  }

  // Steps out beside the car and leaves it resting where it stands: back in the parked fleet, or
  // standing in traffic's pool when it was taken from traffic.
  exitCar() {
    const car = this.car;
    if (!car.grounded || car.sinkTimer > 0) return false;
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const side = car.body.halfWidth + 0.85;
    const ends = car.body.halfLength + 1.1;
    if (this.activeSpot) {
      this.driving.parkedCars.releaseSpot(this.activeSpot, car.position.x, car.position.z, car.heading);
      this._colliderCells = null;
    }
    const candidates = [
      [car.position.x - cos * side, car.position.z + sin * side],
      [car.position.x + cos * side, car.position.z - sin * side],
      [car.position.x - sin * ends, car.position.z - cos * ends],
      [car.position.x + sin * ends, car.position.z + cos * ends]
    ];
    const clear = candidates.find(([x, z]) => this.isClear(x, z));
    if (!clear) {
      if (this.activeSpot) {
        this.driving.parkedCars.takeSpot(this.activeSpot);
        this._colliderCells = null;
      }
      this.driving.onEvent?.('blocked-exit', 0, car);
      return false;
    }
    this.activeSpot = null;
    this.leaveTrafficCar(car.position.x, car.position.z);
    car.mesh.visible = false;

    const p = this.player;
    p.position.set(clear[0], groundHeight(clear[0], clear[1]), clear[1]);
    p.heading = car.heading;
    p.speed = 0;
    p.verticalVel = 0;
    p.jumping = false;
    p.jumpPrep = 0;
    p.mesh.visible = true;
    p.mesh.position.copy(p.position);
    p.mesh.rotation.y = p.heading;
    p.rig.reset(p.position.x, p.position.z, p.heading, walkingGround, this);
    p.crowd.begin();
    p.crowd.add(p.rig, 0);
    p.crowd.end();

    this.mode = 'walk';
    this.driving.onModeChange?.('walk');
    return true;
  }

  // Map travel while driving: the car stays behind, resting where it was left.
  abandonCar() {
    const car = this.car;
    if (this.activeSpot) {
      this.driving.parkedCars.releaseSpot(this.activeSpot, car.lastDryX, car.lastDryZ, car.heading);
      this._colliderCells = null;
      this.activeSpot = null;
    }
    this.leaveTrafficCar(car.lastDryX, car.lastDryZ);
    car.mesh.visible = false;
    this.player.mesh.visible = true;
    this.mode = 'walk';
    this.driving?.onModeChange?.('walk');
  }

  leaveTrafficCar(x, z) {
    if (!this.activeTraffic) return;
    this.driving.traffic?.leaveCar({ ...this.activeTraffic, x, z, heading: this.car.heading });
    this.activeTraffic = null;
  }

  // A ball of radius r at (x, y, z) against static collider c (from nearColliders): the push out of
  // it in `out` (nx, nz, depth). Ragdolls bounce off buildings and street furniture with it.
  sphereContact(c, x, y, z, r, out) {
    if (c.disabled) return false;
    if (y - r >= c.maxY || y + r <= (c.minY ?? -Infinity)) return false;
    if (x + r <= c.minX || x - r >= c.maxX || z + r <= c.minZ || z - r >= c.maxZ) return false;
    circleBody.radius = r;
    return polygonContact(c.polygon, x, z, circleBody, out);
  }

  // Oriented-box push out of the static world, ported from the upstream taxi: bounce off walls,
  // spin on glancing hits, nose-dip and heave on impact.
  resolveCarStatic(car) {
    const pos = car.position;
    const clampedX = Math.max(WORLD_BOUNDS.minX, Math.min(WORLD_BOUNDS.maxX, pos.x));
    const clampedZ = Math.max(WORLD_BOUNDS.minZ, Math.min(WORLD_BOUNDS.maxZ, pos.z));
    if (clampedX !== pos.x || clampedZ !== pos.z) {
      pos.x = clampedX;
      pos.z = clampedZ;
      car.speed *= 0.4;
    }

    const sinH = Math.sin(car.heading), cosH = Math.cos(car.heading);
    const body = this._carBody ??= { car: true, hx: 0, hz: 0, sin: 0, cos: 0 };
    body.hx = car.body.halfWidth;
    body.hz = car.body.halfLength;
    body.sin = sinH;
    body.cos = cosH;
    const extX = Math.abs(cosH) * body.hx + Math.abs(sinH) * body.hz;
    const extZ = Math.abs(sinH) * body.hx + Math.abs(cosH) * body.hz;
    const contact = this._buildingContact ??= { nx: 0, nz: 0, depth: 0 };

    const reach = Math.max(extX, extZ) + 6;
    let gx = pos.x;
    let gz = pos.z;
    let near = this.nearColliders(gx, gz, reach);
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      if (!carContact(c, pos.x, pos.y, pos.z, body, extX, extZ, contact)) continue;
      const { nx, nz, depth } = contact;
      pos.x += nx * depth;
      pos.z += nz * depth;

      const totalVx = sinH * car.speed + car.vx;
      const totalVz = cosH * car.speed + car.vz;
      const vn = -(totalVx * nx + totalVz * nz);
      if (vn > 0.5) {
        const headOn = Math.abs(sinH * nx + cosH * nz);
        const sideDot = cosH * nx - sinH * nz;
        car.vx += nx * vn * 0.3;
        car.vz += nz * vn * 0.3;
        if (headOn > 0.72) {
          car.speed = -car.speed * 0.25;
        } else {
          // Glancing: scrape along the wall, turning the nose a little toward its line instead of spinning.
          car.speed *= 1.0 - 0.45 * headOn;
          car.angularVel += sideDot * (sinH * nx + cosH * nz >= 0 ? -1 : 1) * Math.min(1.2, vn * 0.08);
        }
        car.pitchVel += (sinH * nx + cosH * nz) * Math.min(14.0, vn) * 0.16;
        car.rollVel -= sideDot * Math.min(14.0, vn) * 0.22;
        car.heaveVel += Math.min(1.4, vn * 0.11);
        if (vn > 2.2 && this._crashCooldown <= 0) {
          this._crashCooldown = 0.25;
          this.driving?.onEvent?.('crash', vn, car);
        }
      }

      if (Math.abs(pos.x - gx) > 5 || Math.abs(pos.z - gz) > 5) {
        gx = pos.x;
        gz = pos.z;
        const order = c._order;
        near = this.nearColliders(gx, gz, reach);
        i = -1;
        while (i + 1 < near.length && near[i + 1]._order <= order) i++;
      }
    }
  }

  // Soft bounces off the AI traffic and the tram: three probe circles along the car's axis
  // push it out, the closing speed turns into a bounce and a spin, never a stop.
  resolveCarMoving(car) {
    if (!this.movingObstacles.length) return;
    const pos = car.position;
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const radius = car.body.halfWidth + 0.15;
    const probe = this._movingProbe ??= new THREE.Vector3();
    for (const along of [0.7, 0, -0.7]) {
      const ox = sin * along * car.body.halfLength;
      const oz = cos * along * car.body.halfLength;
      probe.set(pos.x + ox, pos.y + 0.6, pos.z + oz);
      let moved = false;
      for (const obstacle of this.movingObstacles) {
        if (obstacle.resolveCollision(probe, radius)) moved = true;
      }
      if (!moved) continue;
      const dx = probe.x - (pos.x + ox), dz = probe.z - (pos.z + oz);
      const depth = Math.hypot(dx, dz);
      if (depth < 1e-6) continue;
      const nx = dx / depth, nz = dz / depth;
      pos.x += dx;
      pos.z += dz;
      const totalVx = sin * car.speed + car.vx;
      const totalVz = cos * car.speed + car.vz;
      const vn = -(totalVx * nx + totalVz * nz);
      if (vn > 0.3) {
        car.vx += nx * vn * 0.9;
        car.vz += nz * vn * 0.9;
        car.speed *= 0.82;
        car.angularVel += (sin * nz - cos * nx) * -Math.sign(along || 1) * Math.min(0.9, vn * 0.08);
        car.heaveVel += Math.min(1.2, vn * 0.1);
        if (vn > 1.5 && this._crashCooldown <= 0) {
          this._crashCooldown = 0.25;
          this.driving?.onEvent?.('crash', vn, car);
        }
      }
    }
  }

  poseCar() {
    const car = this.car;
    car.mesh.position.copy(car.position);
    car.mesh.rotation.set(car.basePitch, car.heading, car.baseRoll);
    const air = Math.max(0, car.position.y - car.groundY);
    car.shadow.position.y = car.groundY - car.position.y + 0.03;
    const fade = Math.max(0.4, 1 - air * 0.2);
    car.shadow.scale.set(car.body.halfWidth * 2.3 * fade, car.body.halfLength * 2.15 * fade, 1);
    // Low beams fade in with the city's interior glow (dusk and night), as the traffic lamps do.
    const glow = cityUniforms?.uInteriorGlow ? cityUniforms.uInteriorGlow.value : 0;
    const beam = Math.max(0, Math.min(1.28, (glow - 0.6) * 1.45));
    for (const spot of car.headlights) spot.intensity = 920 * beam;
  }

  layShadowOnGround() {
    const p = this.player, x = p.position.x, z = p.position.z;
    const gx = (groundHeight(x + 0.5, z) - groundHeight(x - 0.5, z)) / 1;
    const gz = (groundHeight(x, z + 0.5) - groundHeight(x, z - 0.5)) / 1;
    const sin = Math.sin(p.heading), cos = Math.cos(p.heading);
    this._shadowUp ??= new THREE.Vector3(0, 1, 0);
    this._shadowNormal ??= new THREE.Vector3();
    this._shadowNormal.set(-gx * cos + gz * sin, 1, -gx * sin - gz * cos).normalize();
    p.shadow.quaternion.setFromUnitVectors(this._shadowUp, this._shadowNormal);
  }

  poseCharacter(dt) {
    const p = this.player;
    const groundY = groundHeight(p.position.x, p.position.z);
    const air = p.position.y - groundY;
    const jumpAir = p.jumping ? Math.max(0.006, air) : p.jumpPrep > 0 ? -(1 - p.jumpPrep / 0.085) : air > 0.3 ? air : 0;
    p.shadow.position.y = groundY - p.position.y + 0.02;
    this.layShadowOnGround();
    const shadowScale = Math.max(0.45, 1 - Math.max(0, jumpAir) * 0.35);
    p.shadow.scale.set(shadowScale, shadowScale, 1);
    p.rig.update(dt, p.position.x, p.position.z, p.heading, walkingGround, this, jumpAir);
    p.crowd.begin();
    p.crowd.add(p.rig, 0);
    p.crowd.end();
  }

  update(dt) {
    const enterEdge = !!this.keys.enter && !this._enterHeld;
    this._enterHeld = !!this.keys.enter;
    this._crashCooldown = Math.max(0, this._crashCooldown - dt);

    if (this.mode === 'drive') {
      updatePlayerCar(this.car, this.keys, dt, this._carEnv);
      this.poseCar();
      if (enterEdge) this.exitCar();
      return;
    }

    this.updatePlayer(dt);
    const p = this.player;
    p.mesh.position.copy(p.position);
    p.mesh.rotation.y = p.heading;
    this.poseCharacter(dt);

    this.nearSpot = this.driving ? this.nearestCar(p.position.x, p.position.z) : null;
    if (enterEdge && this.nearSpot) this.enterCar(this.nearSpot);
  }

  // The parked spot (measured to its centre) or traffic car (measured to its outline) in reach.
  nearestCar(x, z) {
    const spot = this.driving.parkedCars.nearestSpot(x, z, ENTER_RANGE);
    const moving = this.driving.traffic?.nearestCar(x, z, TRAFFIC_ENTER_RANGE);
    if (!moving) return spot;
    if (spot && Math.hypot(spot.x - x, spot.z - z) < Math.hypot(moving.x - x, moving.z - z)) return spot;
    const near = this._nearTraffic ??= { traffic: null };
    near.traffic = moving;
    return near;
  }

  updatePlayer(dt) {
    if (dt <= 0) return;
    const p = this.player;
    const maxSpeed = 8.2;
    const turnRate = 2.6;

    let targetSpeed = 0;
    if (this.keys.forward) targetSpeed = maxSpeed * this.keys.forward;
    else if (this.keys.backward) targetSpeed = -maxSpeed * 0.65 * this.keys.backward;

    if (this.keys.left) p.heading += turnRate * dt * this.keys.left;
    if (this.keys.right) p.heading -= turnRate * dt * this.keys.right;

    const accelerating = Math.abs(targetSpeed) > Math.abs(p.speed) && p.speed * targetSpeed >= 0;
    const acceleration = accelerating ? 5.5 * Math.abs(targetSpeed) / maxSpeed : 12;
    p.speed += Math.max(-acceleration * dt, Math.min(acceleration * dt, targetSpeed - p.speed));

    const prevX = p.position.x;
    const prevZ = p.position.z;
    const sinH = Math.sin(p.heading);
    const cosH = Math.cos(p.heading);
    const nextX = prevX + sinH * p.speed * dt;
    const nextZ = prevZ + cosH * p.speed * dt;
    const reach = Math.sign(p.speed) * PLAYER_RADIUS;
    const canStand = (x, z) => isWalkable(x, z) && isWalkable(x + sinH * reach, z + cosH * reach);
    const stepped = canStand(nextX, nextZ) ? [nextX, nextZ]
      : canStand(nextX, prevZ) ? [nextX, prevZ]
        : canStand(prevX, nextZ) ? [prevX, nextZ] : [prevX, prevZ];
    p.position.x = stepped[0];
    p.position.z = stepped[1];
    for (const obstacle of this.movingObstacles) obstacle.resolveCollision(p.position, PLAYER_RADIUS);
    this.resolveHorizontalCollision(p.position, PLAYER_RADIUS);
    if (!isWalkable(p.position.x, p.position.z)) {
      p.position.x = prevX;
      p.position.z = prevZ;
    }

    // Prevent phantom speed buildup when blocked head-on by a building or the edge of the world
    if (Math.abs(p.position.x - nextX) > 1e-6 || Math.abs(p.position.z - nextZ) > 1e-6) {
      const actualFwd = ((p.position.x - prevX) * sinH + (p.position.z - prevZ) * cosH) / dt;
      if (p.speed > 0 && actualFwd < p.speed) p.speed = Math.max(0, actualFwd);
      else if (p.speed < 0 && actualFwd > p.speed) p.speed = Math.min(0, actualFwd);
    }

    const groundY = groundHeight(p.position.x, p.position.z);
    if (!p.jumping && !(p.jumpPrep > 0)) p.position.y = groundY;
    const JumpLeadTime = 0.085;
    if (this.keys.up && p.position.y <= groundY + 0.02 && !p.jumping && !(p.jumpPrep > 0)) {
      p.jumpPrep = JumpLeadTime;
    }
    if (p.jumpPrep > 0) {
      p.jumpPrep = Math.max(0, p.jumpPrep - dt);
      p.position.y = groundY;
      if (p.jumpPrep === 0) {
        p.verticalVel = 5.2;
        p.jumping = true;
      }
    }
    if (p.jumping) {
      p.verticalVel -= 14.5 * dt;
      p.position.y += p.verticalVel * dt;
      if (p.position.y <= groundY) {
        p.position.y = groundY;
        p.verticalVel = 0;
        p.jumping = false;
      }
    }
  }
}

export { PlayerController };
