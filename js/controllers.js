import * as THREE from 'three/webgpu';
import { WORLD_BOUNDS, SPAWN, isTypingInField } from './world-config.js';
import { createContactShadowMaterial } from './tsl-materials.js';
import { PersonCrowd, PersonRig } from './pedestrians.js';
import { polygonContact } from './building-collision.js';
import { groundHeight, isWalkable } from './terrain.js';

// The player on foot: keyboard, touch and gamepad input, movement, jumping and collision with the buildings.

const PLAYER_RADIUS = 0.48;
const PLAYER_HEIGHT = 1.9;
const walkingGround = (_owner, x, z) => groundHeight(x, z);

const circleBody = { car: false, radius: 0 };

function buildingContact(c, x, y, z, radius, contact) {
  if (y >= c.maxY || y + PLAYER_HEIGHT <= (c.minY ?? 0)) return false;
  if (x + radius <= c.minX || x - radius >= c.maxX || z + radius <= c.minZ || z - radius >= c.maxZ) return false;
  circleBody.radius = radius;
  return polygonContact(c.polygon, x, z, circleBody, contact);
}

class PlayerController {
  constructor(scene, colliders = []) {
    this.scene = scene;
    this.colliders = colliders;
    this.movingObstacles = [];
    this._colliderCells = null;

    this.keys = { forward: false, backward: false, left: false, right: false, up: false };
    this.player = this.createPlayer();
    this.player.mesh.traverse((child) => {
      if (child.isMesh && !child.material?.isMeshBasicNodeMaterial && !child.material?.transparent) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    this.bindKeyboard();
    this.teleportTo(SPAWN.x, SPAWN.z, SPAWN.heading);
  }

  bindKeyboard() {
    const bindings = {
      forward: ['KeyW', 'ArrowUp'],
      backward: ['KeyS', 'ArrowDown'],
      left: ['KeyA', 'ArrowLeft'],
      right: ['KeyD', 'ArrowRight'],
      up: ['Space', 'KeyE']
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
    this.updatePlayer(dt);
    const p = this.player;
    p.mesh.position.copy(p.position);
    p.mesh.rotation.y = p.heading;
    this.poseCharacter(dt);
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
