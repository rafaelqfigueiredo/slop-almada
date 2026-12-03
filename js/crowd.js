import * as THREE from 'three/webgpu';
import { PersonCrowd } from './pedestrians.js';
import { buildWalkNetwork } from './crowd-network.js';
import { densityAt, timeDensity } from './crowd-zones.js';
import { createPerson } from './crowd-people.js';
import { createBagMesh } from './crowd-bags.js';
import { createClearanceField, createSpatialIndex } from './pigeon-placement.js';
import { TRAM_WIDTH } from './tram-vehicle.js';
import { mulberry32 } from './random.js';

const POOL_SIZE = 280;
const DRAW_RANGE = 150;
const SPAWN_MIN = 30;
const SPAWN_MAX = 165;
const DESPAWN_RANGE = 185;
const NO_POP_RANGE = 85;
const LOCAL_RADIUS = 40;
const LOCAL_CAP = 13;
const SPAWN_ATTEMPTS = 10;
const BAG_RANGE = 70;
const MIN_CLEARANCE = 0.75;
const PLAYER_ROOM = 1.5;
const PERSONAL_SPACE = 0.7;
const TRAM_SIDE_MARGIN = 0.9;
const TRAM_END_MARGIN = 2;
const TRAM_LOOKAHEAD = 1.6;
const POPULATION_EASE = 0.4;
const SHOP_REACH = 12;
const PLACE_REACH = 28;
const PLACE_KINDS = new Set(['park', 'viewpoint', 'market', 'church', 'heritage', 'museum']);

const TAU = Math.PI * 2;
const wrap = (a) => a - Math.round(a / TAU) * TAU;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function createCrowd(scene, { streets, colliders, groundHeight, isWater, isWalkable, shops, places, tram, traffic, playerVehicle = null }) {
  const network = buildWalkNetwork(streets);
  const field = createClearanceField(colliders);
  const shopIndex = createSpatialIndex(shops.map(([x, z]) => ({ x, z })), 30);
  const placeIndex = createSpatialIndex(places.filter((p) => PLACE_KINDS.has(p.kind)).map((p) => ({ x: p.x, z: p.z })), 60);
  const random = mulberry32(20260418);

  const crowd = new PersonCrowd(POOL_SIZE, { farDistance: 34, castShadow: true });
  crowd.meshes.forEach((mesh) => scene.add(mesh));
  const people = Array.from({ length: POOL_SIZE }, (_, i) => createPerson(i));
  const bags = createBagMesh(POOL_SIZE);
  scene.add(bags.mesh);

  const walkers = people.map((person) => ({
    person, active: false, drawn: false, x: 0, z: 0, edge: null, s: 0, offset: 0, heading: 0,
    speed: 0, pauseLeft: 0, faceHeading: 0, gaze: 0, blocked: 0, aware: 0, spawnedAt: 0
  }));
  const idle = [...walkers];
  const active = [];
  const ground = (_owner, x, z) => groundHeight(x, z);

  const state = { time: 1, targetTime: 1, boxes: [], drawn: 0, activeCount: 0 };
  const player = { x: 0, z: 0, speed: 0 };
  const separation = new Map();

  const walkable = (x, z) => isWalkable(x, z) && field.clearance(x, z) >= MIN_CLEARANCE;

  function offsetLadder(edge, person) {
    const half = edge.width / 2;
    if (edge.pedestrian) {
      const base = person.lane * half * 0.7;
      return [base, base * 0.5, 0, -base];
    }
    const kerb = half + 1;
    return [person.side * kerb, person.side * (half * 0.75), 0, -person.side * kerb, -person.side * half * 0.75];
  }

  function chooseOffset(edge, person) {
    const a = network.nodes[edge.from];
    const nx = edge.dz, nz = -edge.dx;
    for (const offset of offsetLadder(edge, person)) {
      let clear = true;
      for (const t of [0.1, 0.5, 0.9]) {
        const px = a.x + edge.dx * edge.length * t + nx * offset;
        const pz = a.z + edge.dz * edge.length * t + nz * offset;
        if (!walkable(px, pz)) { clear = false; break; }
      }
      if (clear) return offset;
    }
    return null;
  }

  function enterEdge(walker, edge) {
    const offset = chooseOffset(edge, walker.person);
    if (offset === null) return false;
    walker.edge = edge;
    walker.s = 0;
    walker.offset = offset;
    return true;
  }

  function pathPoint(walker, s, out) {
    const edge = walker.edge, a = network.nodes[edge.from];
    out.x = a.x + edge.dx * s + edge.dz * walker.offset;
    out.z = a.z + edge.dz * s - edge.dx * walker.offset;
    return out;
  }

  function pointsOfInterest(node) {
    if (node.poi) return node.poi;
    let weight = 0, faceX = 0, faceZ = 0;
    const nearShop = shopIndex.within(node.x, node.z, 0, SHOP_REACH);
    if (nearShop.length) { weight += 0.22; faceX = nearShop[0].x; faceZ = nearShop[0].z; }
    const nearPlace = placeIndex.within(node.x, node.z, 0, PLACE_REACH);
    if (nearPlace.length) { weight += 0.3; faceX = nearPlace[0].x; faceZ = nearPlace[0].z; }
    for (let k = 0; k < 8 && weight < 0.5; k++) {
      const angle = k * Math.PI / 4;
      if (isWater(node.x + Math.cos(angle) * 14, node.z + Math.sin(angle) * 14)) {
        weight += 0.18; faceX = node.x + Math.cos(angle) * 14; faceZ = node.z + Math.sin(angle) * 14;
        break;
      }
    }
    return (node.poi = { weight, faceX, faceZ });
  }

  function arriveAtNode(walker) {
    const edge = walker.edge;
    const node = network.nodes[edge.to];
    const poi = pointsOfInterest(node);
    const pauseChance = (0.03 + poi.weight) * (0.4 + walker.person.sociability) * (walker.person.kind === 'child' ? 0.5 : 1);
    if (random() < pauseChance) {
      walker.pauseLeft = 4 + random() * 14;
      walker.faceHeading = poi.weight > 0 ? Math.atan2(poi.faceX - node.x, poi.faceZ - node.z) : walker.heading + (random() - 0.5) * 1.6;
    }
    const options = node.edges.filter((next) => !(next.to === edge.from && node.edges.length > 1));
    const weighted = options.map((next) => {
      const straight = next.dx * edge.dx + next.dz * edge.dz;
      const target = network.nodes[next.to];
      return { next, weight: (0.25 + Math.max(0, straight + 0.6)) * (0.3 + densityAt(target.x, target.z)) };
    });
    let total = weighted.reduce((sum, w) => sum + w.weight, 0);
    while (weighted.length) {
      let pick = random() * total, index = 0;
      while (index < weighted.length - 1 && pick > weighted[index].weight) pick -= weighted[index++].weight;
      const [chosen] = weighted.splice(index, 1);
      total -= chosen.weight;
      if (enterEdge(walker, chosen.next)) return true;
    }
    return false;
  }

  function localCount(x, z) {
    let n = 0;
    for (const w of active) if (Math.abs(w.x - x) < LOCAL_RADIUS && Math.abs(w.z - z) < LOCAL_RADIUS && Math.hypot(w.x - x, w.z - z) < LOCAL_RADIUS) n++;
    return n;
  }

  const forwardOf = (camera, out) => camera.getWorldDirection(out);
  const cameraForward = new THREE.Vector3();

  function trySpawn(camera, simTime) {
    if (!idle.length) return;
    const angle = random() * TAU;
    const distance = SPAWN_MIN + Math.sqrt(random()) * (SPAWN_MAX - SPAWN_MIN);
    const cx = camera.position.x + Math.cos(angle) * distance;
    const cz = camera.position.z + Math.sin(angle) * distance;
    const hit = network.nearestEdge(cx, cz, 30);
    if (!hit) return;
    const a = network.nodes[hit.edge.from];
    const x = a.x + hit.edge.dx * hit.s, z = a.z + hit.edge.dz * hit.s;
    const density = densityAt(x, z) * state.time;
    if (random() > densityAt(x, z)) return;
    if (localCount(x, z) >= Math.ceil(LOCAL_CAP * density)) return;
    const dx = x - camera.position.x, dz = z - camera.position.z;
    const range = Math.hypot(dx, dz);
    if (range < NO_POP_RANGE && (dx * cameraForward.x + dz * cameraForward.z) / range > 0.25) return;
    let pick = -1;
    for (let i = 0; i < idle.length; i++) if (idle[i].person.timeRank <= state.time) { pick = i; break; }
    if (pick < 0) return;
    const walker = idle[pick];
    if (!enterEdge(walker, hit.edge)) return;
    idle.splice(pick, 1);
    walker.s = Math.min(hit.s, hit.edge.length);
    const point = pathPoint(walker, walker.s, walker);
    walker.x = point.x; walker.z = point.z;
    walker.heading = Math.atan2(hit.edge.dx, hit.edge.dz);
    walker.speed = walker.person.speed;
    walker.pauseLeft = random() < 0.12 ? 2 + random() * 8 : 0;
    walker.faceHeading = walker.heading;
    walker.blocked = 0;
    walker.gaze = 0;
    walker.person.rig.placed = false;
    walker.active = true;
    walker.spawnedAt = simTime;
    active.push(walker);
  }

  function despawn(walker) {
    walker.active = false;
    walker.drawn = false;
    walker.edge = null;
    active.splice(active.indexOf(walker), 1);
    idle.push(walker);
  }

  function buildVehicleBoxes() {
    state.boxes.length = 0;
    if (traffic) traffic.collectBoxes(state.boxes);
    // The player's own car clears the crowd ahead of it; its urgency makes them dive, not stroll.
    const driven = playerVehicle && playerVehicle();
    if (driven) state.boxes.push(driven);
    if (!tram) return;
    for (const t of tram.trams) {
      if (t.runner.hidden) continue;
      const end = TRAM_END_MARGIN + t.runner.speed * TRAM_LOOKAHEAD;
      for (const module of t.obstacles) {
        const p = module.pose;
        if (!p) continue;
        state.boxes.push({ x: p.x, z: p.z, fx: p.forwardX, fz: p.forwardZ, hl: module.halfLength + end, hw: TRAM_WIDTH / 2 + TRAM_SIDE_MARGIN });
      }
    }
  }

  function vehicleBoxAt(x, z) {
    for (const box of state.boxes) {
      const dx = x - box.x, dz = z - box.z;
      const along = dx * box.fx + dz * box.fz, across = dx * box.fz - dz * box.fx;
      if (Math.abs(along) < box.hl && Math.abs(across) < box.hw) return { box, across };
    }
    return null;
  }

  const probe = { x: 0, z: 0 };

  function clearVehicles(walker, dt) {
    const hit = vehicleBoxAt(walker.x, walker.z);
    if (!hit) return;
    const { box, across } = hit;
    const step = (3.2 + (box.urgency || 0)) * dt;
    // Dive out of the near side; against a wall, take the far side; boxed in on both,
    // scramble backwards along the lane instead of freezing under the car.
    for (const side of [across >= 0 ? 1 : -1, across >= 0 ? -1 : 1]) {
      const x = walker.x + box.fz * side * step;
      const z = walker.z - box.fx * side * step;
      if (!walkable(x + box.fz * side, z - box.fx * side)) continue;
      walker.x = x;
      walker.z = z;
      return;
    }
    const along = (walker.x - box.x) * box.fx + (walker.z - box.z) * box.fz;
    const sign = along >= 0 ? 1 : -1;
    walker.x += box.fx * sign * step;
    walker.z += box.fz * sign * step;
  }

  function steer(walker, dt) {
    const target = pathPoint(walker, walker.s, probe);
    let hold = walker.pauseLeft > 0;

    const lookS = Math.min(walker.edge.length, walker.s + 1);
    const ahead = pathPoint(walker, lookS, { x: 0, z: 0 });
    if (vehicleBoxAt(ahead.x, ahead.z) || vehicleBoxAt(target.x, target.z)) hold = true;

    const dpx = walker.x - player.x, dpz = walker.z - player.z;
    const playerDistance = Math.hypot(dpx, dpz);
    const room = PLAYER_ROOM + Math.min(2.2, player.speed * 0.3);
    walker.aware = playerDistance < room + 2.5 ? 1 : 0;
    if (playerDistance < room) {
      const away = (room - playerDistance) / room;
      const inv = 1 / (playerDistance || 1);
      walker.x += dpx * inv * away * 2.6 * dt * 2;
      walker.z += dpz * inv * away * 2.6 * dt * 2;
      hold = true;
    }

    const person = walker.person;
    const lag = Math.hypot(target.x - walker.x, target.z - walker.z);
    if (!hold) {
      walker.speed += (person.speed - walker.speed) * Math.min(1, dt * 2.2);
      if (lag < 1.5) walker.s += walker.speed * dt;
      const chase = Math.min(lag, Math.max(walker.speed * 1.6, 0.5) * dt * 1.5);
      if (lag > 1e-4) {
        walker.x += (target.x - walker.x) / lag * chase;
        walker.z += (target.z - walker.z) / lag * chase;
      }
      walker.heading = Math.atan2(walker.edge.dx, walker.edge.dz);
      if (walker.s >= walker.edge.length) {
        const entered = arriveAtNode(walker);
        if (!entered) return false;
      }
    } else {
      walker.speed *= Math.max(0, 1 - dt * 6);
      if (walker.pauseLeft > 0) {
        walker.pauseLeft -= dt;
        walker.heading = walker.faceHeading;
      }
      if (walker.aware && playerDistance < 5) {
        const toPlayer = Math.atan2(-dpx, -dpz);
        walker.heading = walker.pauseLeft > 0 || playerDistance < room ? toPlayer : walker.heading;
      }
    }
    clearVehicles(walker, dt);
    return true;
  }

  function updateGaze(walker, dt) {
    let wanted = 0;
    if (walker.aware || walker.pauseLeft > 0) {
      const dx = player.x - walker.x, dz = player.z - walker.z;
      if (dx * dx + dz * dz < 36) wanted = Math.max(-0.9, Math.min(0.9, wrap(Math.atan2(dx, dz) - walker.person.rig.yaw)));
    }
    walker.gaze += (wanted - walker.gaze) * Math.min(1, dt * 4);
    walker.person.rig.gaze = walker.gaze;
  }

  function separate(dt) {
    separation.clear();
    const key = (cx, cz) => cx * 100003 + cz;
    for (const w of active) {
      const k = key(Math.floor(w.x / 2), Math.floor(w.z / 2));
      const list = separation.get(k);
      if (list) list.push(w); else separation.set(k, [w]);
    }
    for (const w of active) {
      if (!w.drawn) continue;
      const cx = Math.floor(w.x / 2), cz = Math.floor(w.z / 2);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const o of separation.get(key(cx + i, cz + j)) || []) {
            if (o === w) continue;
            const dx = w.x - o.x, dz = w.z - o.z, d = Math.hypot(dx, dz);
            if (d >= PERSONAL_SPACE || d < 1e-4) continue;
            const push = (PERSONAL_SPACE - d) / PERSONAL_SPACE * 0.8 * dt;
            w.x += dx / d * push;
            w.z += dz / d * push;
          }
        }
      }
    }
  }

  function keepOnWalkableGround(walker, previous, dt) {
    if (walkable(walker.x, walker.z)) { walker.blocked = 0; return; }
    walker.x = previous.x;
    walker.z = previous.z;
    walker.blocked += dt;
    if (walker.blocked > 0.8) {
      const point = pathPoint(walker, walker.s, probe);
      walker.x = point.x;
      walker.z = point.z;
      walker.blocked = 0;
    }
  }

  const previous = { x: 0, z: 0 };

  function update(dt, time, camera, playerState, presetId) {
    player.x = playerState.position.x;
    player.z = playerState.position.z;
    player.speed = Math.abs(playerState.speed || 0);
    state.targetTime = timeDensity(presetId);
    state.time += (state.targetTime - state.time) * Math.min(1, dt * POPULATION_EASE);
    forwardOf(camera, cameraForward);
    buildVehicleBoxes();

    const cx = camera.position.x, cz = camera.position.z;
    const attempts = active.length < POOL_SIZE * 0.5 ? SPAWN_ATTEMPTS * 3 : SPAWN_ATTEMPTS;
    for (let i = 0; i < attempts; i++) trySpawn(camera, time);

    crowd.begin();
    bags.begin();
    let drawn = 0;
    for (let i = active.length - 1; i >= 0; i--) {
      const walker = active[i];
      const distance = Math.hypot(walker.x - cx, walker.z - cz);
      const outOfTime = walker.person.timeRank > state.time + 0.05 && distance > NO_POP_RANGE * 0.6;
      if (distance > DESPAWN_RANGE || outOfTime) { despawn(walker); continue; }
      previous.x = walker.x; previous.z = walker.z;
      if (!steer(walker, dt)) { despawn(walker); continue; }
      if (distance < DRAW_RANGE) keepOnWalkableGround(walker, previous, dt);

      const toX = walker.x - cx, toZ = walker.z - cz;
      const inView = distance < 22 || (toX * cameraForward.x + toZ * cameraForward.z) / distance > 0.15;
      walker.drawn = distance < DRAW_RANGE && inView;
      if (!walker.drawn) { walker.person.rig.placed = false; continue; }
    }

    separate(dt);

    for (const walker of active) {
      if (!walker.drawn) continue;
      const rig = walker.person.rig;
      updateGaze(walker, dt);
      const distance = Math.hypot(walker.x - cx, walker.z - cz);
      rig.update(dt, walker.x, walker.z, walker.heading, ground, null, 0, true);
      crowd.add(rig, distance);
      drawn++;
      if (distance < BAG_RANGE) {
        bags.add(walker.person, walker.x, groundHeight(walker.x, walker.z), walker.z, rig.yaw, Math.sin(rig.phase * TAU) * rig.gait);
      }
    }
    crowd.end();
    bags.end();
    state.drawn = drawn;
    state.activeCount = active.length;
  }

  console.info(`[crowd] ${network.nodes.length} nodes, ${network.edges.length} edges, pool ${POOL_SIZE}`);
  return { update, state, meshes: [...crowd.meshes, bags.mesh], walkers, network };
}

export { createCrowd };
