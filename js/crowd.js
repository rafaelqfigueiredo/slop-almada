import * as THREE from 'three/webgpu';
import { PersonCrowd, PRONE_RISE, SUPINE_RISE, RISE_BLEND } from './pedestrians.js';
import { Ragdoll, RAGDOLL_POINTS, createMover, vehicleShape, moverLocal } from './ragdoll.js';
import { buildWalkNetwork } from './crowd-network.js';
import { densityAt as zoneDensity, timeDensity, hourDensity, marketBoost } from './crowd-zones.js';
import { createPerson } from './crowd-people.js';
import { createBagMesh, createUmbrellaMesh } from './crowd-bags.js';
import { createClearanceField, createSpatialIndex } from './pigeon-placement.js';
import { TRAM_WIDTH } from './tram-vehicle.js';
import { mulberry32 } from './random.js';

const POOL_SIZE = 340;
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
// Knock-downs (ragdoll.js): the closing speed that knocks a person off their feet, how long they
// lie before getting up, and the range their ragdoll is stepped in.
const KNOCK_SPEED = 2.5;
const LIE_MIN = 1.5, LIE_MAX = 6, LIE_LIMIT = 14;
const RAGDOLL_RANGE = 120;
const DIVE_URGENCY_MAX = 1.6; // A dive is a person's sprint: a fast car can still catch them.

const TAU = Math.PI * 2;
const wrap = (a) => a - Math.round(a / TAU) * TAU;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// knockdown (optional): { car() - the driven player car or null, world - what a ragdoll lands in
// and bounces off ({ ground, colliders, contact }, ragdoll.js), onHit(walker, speed) }
// avoid(x, z) (optional): ground walkers never choose to walk along, such as the tram tracks.
// pavement(width): the pavement width along a road that wide, where walkers keep to (sidewalks.js).
// Activities: people who sit, stand or mill about at a spot for a while (crowd-activities.js gives the spots), go in
// at a door, board a bus or get off one. A person at an activity leaves the walk network until it ends, then walks on.
const ACTIVITY_ATTEMPTS = 6;
const weekday = new Date().getDay();
const ACTIVITY_RANGE = 120;
const BOARD_TIMEOUT = 9;

function createCrowd(scene, { streets, colliders, groundHeight, isWater, isWalkable, shops, places, tram, traffic, playerVehicle = null, knockdown = null, avoid = null, pavement = null, activities = null, clock: hourOf = () => 13, crossings = [], crossingClear = null, rain: rainOf = () => 0 }) {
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
  const umbrellas = createUmbrellaMesh(POOL_SIZE);
  scene.add(umbrellas.mesh);

  const walkers = people.map((person) => ({
    person, active: false, drawn: false, x: 0, z: 0, edge: null, s: 0, offset: 0, heading: 0,
    speed: 0, pauseLeft: 0, faceHeading: 0, gaze: 0, blocked: 0, aware: 0, spawnedAt: 0,
    fall: null, ragdoll: null, activity: null
  }));
  const idle = [...walkers];
  const active = [];
  const ground = (_owner, x, z) => groundHeight(x, z);

  const state = { time: 1, targetTime: 1, boxes: [], drawn: 0, activeCount: 0 };
  const player = { x: 0, z: 0, speed: 0 };
  const separation = new Map();

  const walkable = (x, z) => isWalkable(x, z) && field.clearance(x, z) >= MIN_CLEARANCE;
  let hour = 13;
  // Where people gather: the busy zones, and the markets on their mornings.
  const densityAt = (x, z) => Math.min(1, zoneDensity(x, z) + marketBoost(x, z, hour, weekday));

  // The mapped crossings along each road edge (both directions), as distances along it: walkers may step across
  // there, after a gap in the traffic or, at a signalled junction, on the cars' red (crossingClear).
  const CROSS_CHANCE = 0.45;
  for (const node of network.nodes) {
    for (const edge of node.edges) {
      if (edge.pedestrian) continue;
      const a = network.nodes[edge.from];
      for (const [x, z, kind] of crossings) {
        if (kind === 'no') continue;
        if (Math.abs(x - a.x) > edge.length + 3 || Math.abs(z - a.z) > edge.length + 3) continue;
        // Crossings are nodes of the road: usually at an edge's end, sometimes along it.
        const t = (x - a.x) * edge.dx + (z - a.z) * edge.dz;
        if (t < -0.5 || t > edge.length + 0.5) continue;
        if (Math.abs((x - a.x) * -edge.dz + (z - a.z) * edge.dx) > 2.5) continue;
        (edge.crossings || (edge.crossings = [])).push(Math.max(0.2, Math.min(edge.length - 0.2, t)));
      }
    }
  }

  function offsetLadder(edge, person) {
    const half = edge.width / 2;
    if (edge.pedestrian) {
      const base = person.lane * half * 0.7;
      const edgeSide = (person.lane >= 0 ? 1 : -1) * half * 0.85;
      return [base, base * 0.5, 0, -base, edgeSide, -edgeSide];
    }
    const walk = pavement ? pavement(edge.width) : 0;
    if (walk) {
      const mid = half + walk * 0.55;
      return [person.side * mid, -person.side * mid, person.side * (half + 1), -person.side * (half + 1)];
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
        if (!walkable(px, pz) || avoid?.(px, pz)) { clear = false; break; }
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

  // ----------------------------------------------------------------------------------------------
  // Activities
  let doorTimer = 0;
  let spotsNear = activities ? createSpatialIndex(activities.spots, 40) : null;
  function setActivities(next) { activities = next; spotsNear = createSpatialIndex(next.spots, 40); }

  // An idle person of the right sort for the spot (children for the playgrounds, adults elsewhere unless any will do).
  function takeIdle(who) {
    for (let i = 0; i < idle.length; i++) {
      const p = idle[i].person;
      if (who === 'child' && p.kind !== 'child') continue;
      if (who === 'adult' && p.kind === 'child') continue;
      return idle.splice(i, 1)[0];
    }
    return null;
  }

  // Puts an idle person into play at (x, z), on the nearest walk edge for when they move on.
  function bring(walker, x, z, heading, simTime) {
    const hit = network.nearestEdge(x, z, 40);
    if (!hit || !enterEdge(walker, hit.edge)) { idle.push(walker); return false; }
    walker.s = Math.min(hit.s, hit.edge.length);
    walker.x = x; walker.z = z;
    walker.heading = heading;
    walker.speed = 0;
    walker.pauseLeft = 0;
    walker.faceHeading = heading;
    walker.blocked = 0;
    walker.gaze = 0;
    walker.person.rig.placed = false;
    walker.active = true;
    walker.spawnedAt = simTime;
    active.push(walker);
    return true;
  }

  function trySpawnActivity(camera, simTime) {
    if (idle.length < 8) return;
    const angle = random() * TAU, distance = 8 + Math.sqrt(random()) * (ACTIVITY_RANGE - 8);
    const near = spotsNear.within(camera.position.x + Math.cos(angle) * distance, camera.position.z + Math.sin(angle) * distance, 0, 25);
    if (!near.length) return;
    const spot = near[Math.floor(random() * near.length)];
    if (spot.occupant || (spot.valid && !spot.valid())) return;
    // In the rain, people shelter at the stops and leave the esplanadas, benches, playgrounds and pitches.
    const wet = rainOf();
    const weather = spot.tag && /^(bus|tram|ferry)/.test(spot.tag) ? 1 + wet : 1 - 0.9 * wet;
    if (random() > (spot.chance ? spot.chance(hour) : 0.5) * state.time * weather) return;
    const dx = spot.x - camera.position.x, dz = spot.z - camera.position.z, range = Math.hypot(dx, dz);
    if (range < NO_POP_RANGE && (dx * cameraForward.x + dz * cameraForward.z) / range > 0.25) return;
    const walker = takeIdle(spot.who || 'adult');
    if (!walker) return;
    if (!bring(walker, spot.x, spot.z, spot.yaw ?? 0, simTime)) return;
    const [lo, hi] = spot.duration || [40, 240];
    walker.activity = {
      kind: spot.kind, spot, time: 0, until: lo + random() * (hi - lo), tx: spot.x, tz: spot.z, retarget: 0,
      pose: spot.kind === 'sit' ? { ...(spot.pose || {}), crossed: random() < 0.3, look: (random() - 0.5) * 0.8 } : null
    };
    spot.occupant = walker;
  }

  // Ends the activity; `walkOn`: the person stands and goes back to their way.
  function endActivity(walker, walkOn = true) {
    const act = walker.activity;
    if (!act) return;
    if (act.spot && act.spot.occupant === walker) act.spot.occupant = null;
    walker.activity = null;
    if (walkOn) {
      walker.pauseLeft = 0;
      walker.speed = 0;
    }
  }

  // One frame of an activity. False when the person is gone (boarded, went in).
  function stepActivity(walker, dt) {
    const act = walker.activity;
    act.time += dt;
    const spot = act.spot;
    if (act.kind === 'board') {
      const dx = act.tx - walker.x, dz = act.tz - walker.z, d = Math.hypot(dx, dz);
      if (d < 0.6 || act.time > BOARD_TIMEOUT) return false;
      const step = Math.min(d, walker.person.speed * 1.15 * dt);
      walker.x += dx / d * step;
      walker.z += dz / d * step;
      walker.heading = Math.atan2(dx, dz);
      return true;
    }
    const closing = spot.chance && spot.chance(hour) <= 0;
    if (act.time > act.until || (spot.valid && !spot.valid()) || (closing && act.time > 5)) {
      endActivity(walker);
      return true;
    }
    if (act.kind === 'sit') {
      walker.x = spot.x; walker.z = spot.z;
      walker.heading = spot.yaw;
    } else if (act.kind === 'stand') {
      // Shifting on the feet now and then, mostly facing the way the spot looks.
      act.retarget -= dt;
      if (act.retarget <= 0) { act.retarget = 3 + random() * 8; act.face = (spot.yaw ?? 0) + (random() - 0.5) * 1.2; }
      walker.heading = act.face ?? spot.yaw ?? 0;
    } else if (act.kind === 'wander') {
      // Milling about the spot: to a random point within its radius, a pause, another point.
      const dx = act.tx - walker.x, dz = act.tz - walker.z, d = Math.hypot(dx, dz);
      if (d < 0.3) {
        act.retarget -= dt;
        if (act.retarget <= 0) {
          const a = random() * TAU, r = Math.sqrt(random()) * (spot.radius || 3);
          act.tx = spot.x + Math.cos(a) * r; act.tz = spot.z + Math.sin(a) * r;
          act.retarget = random() * (spot.restless ? 0.6 : 4);
        }
      } else {
        const pace = walker.person.speed * (spot.run ? 1.9 : 0.6);
        const step = Math.min(d, pace * dt);
        walker.x += dx / d * step;
        walker.z += dz / d * step;
        walker.heading = Math.atan2(dx, dz);
      }
    }
    return true;
  }

  // Everyone waiting at spots tagged `tag` walks to (x, z) and is gone (boards the bus, the tram or the ferry).
  function board(tag, x, z) {
    let n = 0;
    for (const w of active) {
      if (!w.activity || w.activity.spot?.tag !== tag || w.fall) continue;
      if (w.activity.spot.occupant === w) w.activity.spot.occupant = null;
      w.activity = { kind: 'board', spot: null, time: 0, tx: x + (random() - 0.5) * 0.8, tz: z + (random() - 0.5) * 0.8 };
      n++;
    }
    return n;
  }

  // `count` people step out at (x, z) and walk off: off the bus, out of a shop.
  function alight(x, z, count, simTime = clock, heading = random() * TAU) {
    let n = 0;
    for (let i = 0; i < count; i++) {
      const walker = takeIdle('any');
      if (!walker) break;
      if (bring(walker, x + (random() - 0.5) * 1.2, z + (random() - 0.5) * 1.2, heading, simTime)) n++;
    }
    return n;
  }

  // Shop doors: now and then someone passing goes in at an open door, or someone comes out of one.
  function useDoors(camera) {
    const doors = activities.doors;
    if (!doors?.length) return;
    const near = activities.doorsNear(camera.position.x, camera.position.z, 70);
    if (!near.length) return;
    const door = near[Math.floor(random() * near.length)];
    const open = door.chance ? door.chance(hour) : 0.5;
    if (open <= 0 || random() > open * 0.6) return;
    if (random() < 0.5) {
      alight(door.x, door.z, 1, clock, door.yaw ?? 0);
      return;
    }
    let best = null, bestDistance = 14;
    for (const w of active) {
      if (w.activity || w.fall || w.person.kind === 'child') continue;
      const d = Math.hypot(w.x - door.x, w.z - door.z);
      if (d < bestDistance) { bestDistance = d; best = w; }
    }
    if (best) best.activity = { kind: 'board', spot: null, time: 0, tx: door.x, tz: door.z };
  }

  function despawn(walker) {
    endActivity(walker, false);
    walker.crossing = null;
    walker.fall = null;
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
    if (driven) state.boxes.push({ ...driven, urgency: Math.min(DIVE_URGENCY_MAX, driven.urgency || 0) });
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

  // Crossing the road: wait at the kerb until it is clear, then walk straight over to the other pavement.
  function stepCrossing(walker, dt) {
    const c = walker.crossing;
    c.time += dt;
    const dx = c.x1 - walker.x, dz = c.z1 - walker.z, d = Math.hypot(dx, dz);
    if (c.phase === 'wait') {
      walker.heading = Math.atan2(c.x1 - c.x0, c.z1 - c.z0);
      walker.speed = 0;
      let clear = !crossingClear || crossingClear(c.x0, c.z0, walker.edge.dx, walker.edge.dz);
      for (let k = 1; clear && k <= 4; k++) {
        const px = c.x0 + (c.x1 - c.x0) * k / 5, pz = c.z0 + (c.z1 - c.z0) * k / 5;
        for (const [ox, oz] of [[0, 0], [walker.edge.dx * 7, walker.edge.dz * 7], [-walker.edge.dx * 7, -walker.edge.dz * 7]]) {
          if (vehicleBoxAt(px + ox, pz + oz)) { clear = false; break; }
        }
      }
      if (clear || c.time > 70) c.phase = 'go';
      return true;
    }
    if (d < 0.25) {
      walker.offset = -walker.offset;
      walker.crossing = null;
      return true;
    }
    const step = Math.min(d, walker.person.speed * 1.1 * dt);
    walker.x += dx / d * step;
    walker.z += dz / d * step;
    walker.heading = Math.atan2(dx, dz);
    return true;
  }

  function steer(walker, dt) {
    if (walker.crossing) return stepCrossing(walker, dt);
    const target = pathPoint(walker, walker.s, probe);
    let hold = walker.pauseLeft > 0;

    const lookS = Math.min(walker.edge.length, walker.s + 1);
    const ahead = pathPoint(walker, lookS, { x: 0, z: 0 });
    if (vehicleBoxAt(ahead.x, ahead.z) || vehicleBoxAt(target.x, target.z)) hold = true;

    const dpx = walker.x - player.x, dpz = walker.z - player.z;
    const playerDistance = Math.hypot(dpx, dpz);
    const room = PLAYER_ROOM + Math.min(2.2, player.speed * 0.3);
    walker.aware = playerDistance < room + 2.5 ? 1 : 0;
    // Making room for someone on foot; a car is dodged by the dive in clearVehicles instead.
    if (playerDistance < room && !player.driving) {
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
      const before = walker.s;
      if (lag < 1.5) walker.s += walker.speed * dt;
      // Passing a mapped crossing: now and then step across to the other side.
      const crossingsHere = walker.edge.crossings;
      if (crossingsHere && walker.offset && !walker.edge.pedestrian) {
        for (const at of crossingsHere) {
          if (at <= before || at > walker.s || random() > CROSS_CHANCE) continue;
          const a = network.nodes[walker.edge.from];
          const nx = walker.edge.dz, nz = -walker.edge.dx;
          const cx = a.x + walker.edge.dx * at, cz = a.z + walker.edge.dz * at;
          walker.s = at;
          walker.crossing = { phase: 'wait', time: 0, x0: cx + nx * walker.offset, z0: cz + nz * walker.offset, x1: cx - nx * walker.offset, z1: cz - nz * walker.offset };
          walker.x = walker.crossing.x0; walker.z = walker.crossing.z0;
          return true;
        }
      }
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
      if (!w.drawn || w.fall || (w.activity && w.activity.kind !== 'wander')) continue;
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

  // ---------------------------------------------------------------------------------------------
  // Knock-downs: a person the player's car hits goes limp (a ragdoll), flies, lands, lies a moment,
  // gets up and walks back to their way.
  const shapes = new Map();
  const mover = createMover();
  const movers = [];
  const _points = new Float64Array(17 * 3);
  const _bind = new Float64Array(17 * 3);
  const _local = { x: 0, y: 0, z: 0 };
  let clock = 0;

  function shapeOf(body) {
    let shape = shapes.get(body);
    if (!shape) {
      const wheel = [body.halfWidth - 0.16, body.halfLength - 0.8, 0.31, 0.12];
      shape = vehicleShape(body.paint, { wheels: [wheel, [wheel[0], -wheel[1], wheel[2], wheel[3]]] });
      shapes.set(body, shape);
    }
    return shape;
  }

  // The player's car as the people it hits see it, or none.
  function gatherMovers(dt) {
    movers.length = 0;
    const car = knockdown?.car();
    if (!car) return;
    const m = mover;
    m.jx = m.jy = m.jz = 0;
    m.wheelHits = 0;
    m.dt = dt;
    m.x = car.position.x;
    m.z = car.position.z;
    m.y = car.position.y + car.chassisPivot.position.y;
    m.heading = car.heading;
    m.vx = Math.sin(car.heading) * car.speed + car.vx;
    m.vz = Math.cos(car.heading) * car.speed + car.vz;
    m.yawRate = car.angularVel;
    m.pitch = car.basePitch + car.chassisPivot.rotation.x;
    m.roll = car.baseRoll + car.chassisPivot.rotation.z;
    m.shape = shapeOf(car.body);
    m.mass = 1300;
    m.ref = car;
    m.knocks = true;
    movers.push(m);
  }

  // The people it knocks down (or drives over) push back on the car: it slows, and the chassis bumps.
  function feelFallen() {
    const m = movers[0];
    if (!m || !(m.jx || m.jy || m.jz)) return;
    const car = m.ref;
    const sin = Math.sin(m.heading), cos = Math.cos(m.heading);
    car.speed += (m.jx * sin + m.jz * cos) / m.mass;
    const across = (m.jx * cos - m.jz * sin) / m.mass;
    car.vx += cos * across;
    car.vz -= sin * across;
    car.heaveVel += Math.min(0.8, Math.abs(m.jy) / m.mass * 4);
  }

  // The car driving into a person hard enough to knock them down: one of their joints inside its body.
  function struck(walker) {
    const rig = walker.person.rig;
    if (!rig.placed) return null;
    for (const mv of movers) {
      const dx = walker.x - mv.x, dz = walker.z - mv.z, reach = mv.shape.reach + 0.6;
      if (dx * dx + dz * dz > reach * reach) continue;
      moverLocal(mv, 1, walker.x, 1, walker.z, _local);
      const shape = mv.shape;
      if (Math.abs(_local.x) > shape.xHalf + 0.9 || _local.z > shape.zFront + 0.9 || _local.z < shape.zRear - 0.9) continue;
      const rvx = mv.vx + mv.yawRate * dz - (rig.vx || 0), rvz = mv.vz - mv.yawRate * dx - (rig.vz || 0);
      if (rvx * rvx + rvz * rvz < KNOCK_SPEED * KNOCK_SPEED) continue;
      rig.ragdollPoints(_points);
      for (let k = 0; k < 17; k++) {
        moverLocal(mv, 1, _points[k * 3], _points[k * 3 + 1], _points[k * 3 + 2], _local);
        if (shape.inside(_local.x, _local.y, _local.z, k === RAGDOLL_POINTS.HEAD ? 0.1 : 0.06)) return mv;
      }
    }
    return null;
  }

  function knockDown(walker, mv) {
    const rig = walker.person.rig;
    const ragdoll = walker.ragdoll || (walker.ragdoll = new Ragdoll());
    if (!walker.fall || walker.fall.mode !== 'tumble') {
      rig.ragdollPoints(_points);
      const vx = walker.fall ? 0 : rig.vx || 0, vz = walker.fall ? 0 : rig.vz || 0;
      ragdoll.start(_points, rig.ragdollBind(_bind), rig.s, vx, 0, vz);
      // The blow flings the limbs: legs swept along, arms thrown back.
      ragdoll.kick(mv.vx - vx, mv.vz - vz, Math.hypot(mv.vx - vx, mv.vz - vz));
    }
    ragdoll.wake();
    walker.fall = walker.fall || { mode: '', time: 0, lie: 0, start: 0, x: 0, z: 0, yaw: 0, ground: 0, rise: null, pose: null };
    endActivity(walker, false);
    walker.crossing = null;
    walker.fall.mode = 'tumble';
    walker.fall.time = 0;
    walker.fall.lie = 0;
    walker.speed = 0;
    walker.pauseLeft = 0;
    knockdown?.onHit?.(walker, Math.hypot(mv.vx, mv.vz));
  }

  // From however the ragdoll lies: face down, pushing up off the ground; face up, sitting up.
  function startRise(walker) {
    const f = walker.fall, rig = walker.person.rig, ragdoll = walker.ragdoll;
    rig.fromRagdoll(ragdoll.x);
    f.pose = f.pose || new Float32Array(rig.pose.length);
    f.pose.set(rig.pose);
    const prone = ragdoll.prone;
    const n = RAGDOLL_POINTS.NECK * 3;
    f.x = ragdoll.pelvisX;
    f.z = ragdoll.pelvisZ;
    const hx = ragdoll.x[n] - f.x, hz = ragdoll.x[n + 2] - f.z;
    f.yaw = prone ? Math.atan2(hx, hz) : Math.atan2(-hx, -hz);
    f.ground = groundHeight(f.x, f.z);
    f.rise = prone ? PRONE_RISE : SUPINE_RISE;
    f.mode = 'rise';
    f.start = clock;
    f.time = 0;
  }

  // Moves a fallen walker on; poses it when it is drawn. Returns false when it is back on its way.
  function updateFall(walker, dt, distance, draw) {
    const f = walker.fall, rig = walker.person.rig, ragdoll = walker.ragdoll;
    if (f.mode !== 'tumble' && movers.length) {
      const hit = struck(walker);
      if (hit) knockDown(walker, hit);
    }
    f.time += dt;
    if (f.mode === 'tumble') {
      if (distance < RAGDOLL_RANGE) ragdoll.step(dt, knockdown.world, movers);
      walker.x = ragdoll.pelvisX;
      walker.z = ragdoll.pelvisZ;
      if (draw) rig.fromRagdoll(ragdoll.x);
      f.lie = ragdoll.asleep ? f.lie + dt : 0;
      const wait = Math.min(LIE_MAX, LIE_MIN + ragdoll.impact * 0.22);
      if ((f.lie > wait || f.time > LIE_LIMIT) && !ragdoll.contact.includes(2) && !ragdoll.covered(movers)) startRise(walker);
    } else if (f.mode === 'rise') {
      const t = clock - f.start;
      if (t >= f.rise.duration) {
        const ahead = f.rise.forward * rig.s;
        walker.x = f.x + Math.sin(f.yaw) * ahead;
        walker.z = f.z + Math.cos(f.yaw) * ahead;
        walker.heading = f.yaw;
        f.mode = 'return';
        f.time = 0;
      } else {
        rig.rise(t, f.x, f.z, f.yaw, f.ground, f.rise);
        if (t < RISE_BLEND) rig.blendPose(f.pose, 1 - smoothstep(0, 1, t / RISE_BLEND));
      }
    } else {
      // Back to the nearest point of its way, a little shaken, then on along it.
      const target = pathPoint(walker, walker.s, probe);
      const ox = target.x - walker.x, oz = target.z - walker.z, d = Math.hypot(ox, oz);
      const step = Math.min(d, walker.person.speed * 0.8 * Math.min(1, f.time / 0.6) * dt);
      if (d < 0.05 || f.time > 20 || !walkable(walker.x + (ox / (d || 1)) * step, walker.z + (oz / (d || 1)) * step)) {
        walker.x = target.x;
        walker.z = target.z;
        walker.fall = null;
        walker.pauseLeft = 0.6;
        walker.person.rig.placed = false;
        return false;
      }
      walker.x += (ox / d) * step;
      walker.z += (oz / d) * step;
      walker.heading = Math.atan2(ox, oz);
    }
    return true;
  }

  function update(dt, time, camera, playerState, presetId) {
    clock += dt;
    player.x = playerState.position.x;
    player.z = playerState.position.z;
    player.speed = Math.abs(playerState.speed || 0);
    gatherMovers(dt);
    player.driving = movers.length > 0;
    // By the clock when the crowd has one (the hour's curve, today's weekday), else by the lighting preset.
    // Rain keeps some people indoors.
    state.targetTime = hourDensity(hourOf(), weekday) * (1 - 0.45 * rainOf());
    state.time += (state.targetTime - state.time) * Math.min(1, dt * POPULATION_EASE);
    forwardOf(camera, cameraForward);
    buildVehicleBoxes();

    const cx = camera.position.x, cz = camera.position.z;
    const attempts = active.length < POOL_SIZE * 0.5 ? SPAWN_ATTEMPTS * 3 : SPAWN_ATTEMPTS;
    for (let i = 0; i < attempts; i++) trySpawn(camera, time);
    hour = hourOf();
    if (activities) {
      for (let i = 0; i < ACTIVITY_ATTEMPTS; i++) trySpawnActivity(camera, time);
      doorTimer -= dt;
      if (doorTimer <= 0) { doorTimer = 0.5; useDoors(camera); }
    }

    crowd.begin();
    bags.begin();
    umbrellas.begin();
    const raining = rainOf() > 0.2;
    let drawn = 0;
    for (let i = active.length - 1; i >= 0; i--) {
      const walker = active[i];
      const distance = Math.hypot(walker.x - cx, walker.z - cz);
      const outOfTime = walker.person.timeRank > state.time + 0.05 && distance > NO_POP_RANGE * 0.6;
      if (distance > DESPAWN_RANGE || (outOfTime && !walker.fall)) { despawn(walker); continue; }
      if (walker.fall) {
        const toX = walker.x - cx, toZ = walker.z - cz;
        walker.drawn = distance < DRAW_RANGE && (distance < 22 || (toX * cameraForward.x + toZ * cameraForward.z) / distance > 0.15);
        if (updateFall(walker, dt, distance, walker.drawn)) continue;
      }
      previous.x = walker.x; previous.z = walker.z;
      if (walker.activity) {
        if (!stepActivity(walker, dt)) { despawn(walker); continue; }
      } else {
        if (!steer(walker, dt)) { despawn(walker); continue; }
        if (distance < DRAW_RANGE && !walker.crossing) keepOnWalkableGround(walker, previous, dt);
      }

      const toX = walker.x - cx, toZ = walker.z - cz;
      const inView = distance < 22 || (toX * cameraForward.x + toZ * cameraForward.z) / distance > 0.15;
      walker.drawn = distance < DRAW_RANGE && inView;
      if (!walker.drawn) { walker.person.rig.placed = false; continue; }
      if (movers.length && distance < 30) {
        const hit = struck(walker);
        if (hit) knockDown(walker, hit);
      }
    }
    feelFallen();

    separate(dt);

    for (const walker of active) {
      if (!walker.drawn) continue;
      const rig = walker.person.rig;
      const distance = Math.hypot(walker.x - cx, walker.z - cz);
      if (walker.fall && walker.fall.mode !== 'return') {
        // Posed by the ragdoll or the getting-up keyframes (updateFall).
        crowd.add(rig, distance);
        drawn++;
        continue;
      }
      const act = walker.activity;
      if (act && act.kind === 'sit') {
        const spot = act.spot;
        rig.sit(walker.x, walker.z, spot.yaw, spot.seatY, spot.groundY, act.pose);
        crowd.add(rig, distance);
        drawn++;
        continue;
      }
      updateGaze(walker, dt);
      rig.update(dt, walker.x, walker.z, walker.heading, ground, null, 0, true);
      crowd.add(rig, distance);
      drawn++;
      if (distance < BAG_RANGE) {
        bags.add(walker.person, walker.x, groundHeight(walker.x, walker.z), walker.z, rig.yaw, Math.sin(rig.phase * TAU) * rig.gait);
        // Most people open an umbrella; not those sitting (under the shelter or a parasol) or on the ground.
        if (raining && walker.person.bagColor < 5 && walker.activity?.kind !== 'sit' && !walker.fall) {
          umbrellas.add(walker.person, walker.x, groundHeight(walker.x, walker.z), walker.z, rig.yaw, Math.sin(rig.phase * TAU) * rig.gait);
        }
      }
    }
    crowd.end();
    bags.end();
    umbrellas.end();
    state.drawn = drawn;
    state.activeCount = active.length;
  }

  console.info(`[crowd] ${network.nodes.length} nodes, ${network.edges.length} edges, pool ${POOL_SIZE}`);
  return { update, state, meshes: [...crowd.meshes, bags.mesh, umbrellas.mesh], walkers, network, movers, board, alight, setActivities };
}

export { createCrowd };
