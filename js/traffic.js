import * as THREE from 'three/webgpu';
import { buildRoadNetwork } from './traffic-lanes.js';
import { createCarBodies, createCarMaterials, pickCarColor, BODY_TYPES, BUS_BODY, TRUCK_BODY } from './car-model.js';
import { groundHeight } from './terrain.js';
import { mulberry32 } from './random.js';
import { TRAM_WIDTH } from './tram-vehicle.js';

// Moving traffic on the drivable streets. Cars follow their right-hand lane (traffic-lanes.js),
// ease through every node on a short bezier, keep a gap to the car ahead, slow into junctions
// (one car crosses a junction at a time), and brake for the player, the crowd and the tram.
// Like the crowd, cars live in a pool and spawn in a ring around the camera.
// The player can take any of them (takeCar) and leave it standing where they got out (leaveCar):
// a left car stays in the pool, parked off the lanes, until the camera moves far away.

const MAX_CARS = 26;
const SPAWN_MIN = 45;
const SPAWN_MAX = 190;
const DESPAWN_RANGE = 215;
const NO_POP_RANGE = 95;
const SPAWN_ATTEMPTS = 3;
const LOCAL_RADIUS = 65;
const LOCAL_CAP = 7;
const ACCELERATION = 2.4;
const BRAKING = 3.6;
const HARD_BRAKING = 8;
const FOLLOW_GAP = 2.4;
const TURN_RADIUS = 4;
const JUNCTION_SPEED = 2.6;
const CLAIM_RANGE = 15;
const HAZARD_HALF_WIDTH = 1.5;
// Narrower than the box the crowd steers out of (collectBoxes), so a walker that has been
// nudged clear of a car stops holding it.
const WALKER_HALF_WIDTH = 1.25;
const PERSON_MARGIN = 1.6;
const BODY_SHARE = [0.5, 0.9, 1]; // hatchback, sedan, van

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const BUS_SHARE = 0.12; // Of the cars spawned on streets at least BUS_MIN_WIDTH wide.
const BUS_MIN_WIDTH = 7;
const BUS_COLOR = 0xe8b818;
// Special vehicles (car.role): morning deliveries double-parked with their hazards on, the night rubbish truck
// stopping at the ecopontos, now and then an ambulance on its way to a hospital, and the police after a bad crash.
const VAN_BODY = 2;
const DELIVERY_COLORS = [0xf4f4f0, 0xf4f4f0, 0xe9e9e5, 0xd9dad6, 0xc9a22d];
const POLICE_COLOR = 0x1d2f55;
const AMBULANCE_COLOR = 0xf6f3e6;
const AMBER = 0xffa31a, BLUE = 0x2a6bff;
const BUS_DWELL = 7; // Seconds at each stop.

function createTraffic(scene, { streets, carve, tram, network = null, audio = null, displaced = null, signals = null, busStops = [], onBusStop = null, busyness = () => 1, clock = () => 13, hospitals = [], ecopontos = [] }) {
  if (!network) network = buildRoadNetwork(streets, { carve });
  for (const node of network.nodes) node.junction = node.edges.filter((e) => !e.escape).length >= 3;
  const random = mulberry32(20261202);
  // The bus stops along each lane, on its right-hand side: edge -> [{ s, id }] by distance along it.
  const stopsOnEdge = new Map();
  busStops.forEach((stop, id) => {
    for (const edge of network.edges) {
      if (edge.escape || edge.width < BUS_MIN_WIDTH) continue;
      const a = network.nodes[edge.from];
      const along = (stop.x - a.x) * edge.dx + (stop.z - a.z) * edge.dz;
      if (along < -1.5 || along > edge.length + 1.5) continue;
      const s = Math.max(0.5, Math.min(edge.length - 0.5, along));
      const right = (stop.x - a.x) * -edge.dz + (stop.z - a.z) * edge.dx;
      if (right < edge.offset || right > edge.width / 2 + 3.5) continue;
      if (!stopsOnEdge.has(edge)) stopsOnEdge.set(edge, []);
      stopsOnEdge.get(edge).push({ s, id });
    }
  });
  for (const list of stopsOnEdge.values()) list.sort((p, q) => p.s - q.s);
  console.info(`[bus] ${new Set([...stopsOnEdge.values()].flat().map((p) => p.id)).size} of ${busStops.length} stops on a bus lane`);
  const bodies = createCarBodies();
  const materials = createCarMaterials({ lit: true });

  const group = new THREE.Group();
  group.name = 'AlmadaTraffic';
  const color = new THREE.Color();
  const fleets = bodies.map((body) => {
    const parts = [
      { geometry: body.paint, material: materials.paint, painted: true, castShadow: true },
      { geometry: body.trim, material: materials.trim, castShadow: true },
      { geometry: body.lamps, material: materials.lamps, castShadow: false },
      { geometry: body.glass, material: materials.glass, castShadow: false }
    ];
    const meshes = parts.map((part) => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, MAX_CARS);
      mesh.name = `Car-${body.name}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = part.castShadow;
      mesh.receiveShadow = false;
      mesh.count = 0;
      if (part.painted) mesh.setColorAt(0, color.setHex(0xffffff));
      mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
      group.add(mesh);
      return mesh;
    });
    return { body, meshes, painted: meshes[0], count: 0 };
  });
  scene.add(group);

  const cars = Array.from({ length: MAX_CARS }, () => ({
    active: false, parked: false, edge: null, s: 0, speed: 0,
    transition: null, claim: null, body: 0, colorHex: 0xffffff, dwell: 0, lastStop: -1, role: null, halt: 0, target: null, visited: null, driveFor: 0,
    x: 0, z: 0, y: 0, heading: 0, pitch: 0, waited: 0, stalled: 0, honk: 0, shaken: 0
  }));
  const idle = [...cars];
  const active = [];
  const state = { activeCount: 0, active, stopsOnEdge };
  let crowdWalkers = null;
  let player = null;
  let playerIsCar = false;
  const displacedList = [];

  const lanePoint = (edge, s, out) => {
    const a = network.nodes[edge.from];
    out.x = a.x + edge.dx * s - edge.dz * edge.offset;
    out.z = a.z + edge.dz * s + edge.dx * edge.offset;
    return out;
  };
  const probeA = { x: 0, z: 0 }, probeB = { x: 0, z: 0 }, probeC = { x: 0, z: 0 };

  function chooseNext(edge, car = null) {
    const node = network.nodes[edge.to];
    let options = node.edges.filter((next) => !next.escape && !(next.to === edge.from && next.streetId === edge.streetId));
    if (!options.length) options = node.edges.filter((next) => !(next.to === edge.from && next.streetId === edge.streetId));
    if (!options.length) options = node.edges;
    if (!options.length) return null;
    const weighted = options.map((next) => {
      const straight = next.dx * edge.dx + next.dz * edge.dz;
      let weight = (0.2 + Math.max(0, straight + 0.7) ** 2) * (0.2 + next.spawnWeight);
      // On a call: strongly prefer the way that heads for the destination.
      if (car?.target) {
        const node = network.nodes[next.from];
        const tx = car.target.x - node.x, tz = car.target.z - node.z, d = Math.hypot(tx, tz) || 1;
        weight *= (0.15 + Math.max(0, (next.dx * tx + next.dz * tz) / d)) ** 3 * 8;
      }
      return { next, weight };
    });
    let pick = random() * weighted.reduce((sum, w) => sum + w.weight, 0);
    for (const w of weighted) {
      pick -= w.weight;
      if (pick <= 0) return w.next;
    }
    return weighted[weighted.length - 1].next;
  }

  function beginTransition(car) {
    const edge = car.edge, next = chooseNext(edge, car);
    if (!next) return false;
    const rIn = Math.min(TURN_RADIUS, edge.length * 0.33);
    const rOut = Math.min(TURN_RADIUS, next.length * 0.33);
    lanePoint(edge, edge.length - rIn, probeA);
    lanePoint(edge, edge.length, probeB);
    lanePoint(next, 0, probeC);
    const p1 = { x: (probeB.x + probeC.x) / 2, z: (probeB.z + probeC.z) / 2 };
    lanePoint(next, rOut, probeC);
    const length = Math.hypot(p1.x - probeA.x, p1.z - probeA.z) + Math.hypot(probeC.x - p1.x, probeC.z - p1.z);
    car.transition = { p0: { x: probeA.x, z: probeA.z }, p1, p2: { x: probeC.x, z: probeC.z }, s: 0, length: Math.max(length, 0.5), r: rOut, exit: next };
    return true;
  }

  function transitionPoint(transition, t, out) {
    const u = 1 - t;
    const { p0, p1, p2 } = transition;
    out.x = u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x;
    out.z = u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z;
    return out;
  }

  function releaseClaim(car) {
    if (car.claim && car.claim.claimedBy === car) car.claim.claimedBy = null;
    car.claim = null;
  }

  // Distance the car may still roll forward before it must stand. Infinity when the road is free.
  function freeAhead(car, halfLength) {
    let free = Infinity;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const look = 4 + car.speed * 2.2;

    const consider = (px, pz, margin, extra) => {
      const dx = px - car.x, dz = pz - car.z;
      if (Math.abs(dx) > look + halfLength + 12 || Math.abs(dz) > look + halfLength + 12) return;
      const along = dx * fx + dz * fz;
      const across = dx * fz - dz * fx;
      if (along <= 0 || along > look + halfLength + extra || Math.abs(across) > margin) return;
      free = Math.min(free, Math.max(0, along - halfLength - extra));
    };

    for (const other of active) {
      if (other === car) continue;
      // Oncoming cars pass close at bends and in narrow lanes; only a real nose-to-nose blocks.
      const oncoming = fx * Math.sin(other.heading) + fz * Math.cos(other.heading) < -0.2;
      consider(other.x, other.z, oncoming ? 0.95 : HAZARD_HALF_WIDTH + 0.4, bodies[other.body].halfLength + FOLLOW_GAP);
    }
    // The driven player car is wider and longer than a walker; brake earlier for it.
    if (player) consider(player.x, player.z, HAZARD_HALF_WIDTH + (playerIsCar ? 1.0 : 0), PERSON_MARGIN + (playerIsCar ? 1.6 : 0));
    for (const spot of displacedList) consider(spot.x, spot.z, HAZARD_HALF_WIDTH + 0.6, spot.halfLength + 1);
    if (crowdWalkers) {
      for (const walker of crowdWalkers) {
        if (walker.active) consider(walker.x, walker.z, WALKER_HALF_WIDTH, PERSON_MARGIN);
      }
    }
    if (tram) {
      for (const t of tram.trams) {
        if (t.runner.hidden) continue;
        for (const module of t.obstacles) {
          const pose = module.pose;
          if (pose) consider(pose.x, pose.z, HAZARD_HALF_WIDTH + TRAM_WIDTH / 2, module.halfLength + 2);
        }
      }
    }
    return free;
  }

  // What the special vehicles stop for. Returns true while the car stands still for its job.
  function standForJob(car, dt) {
    if (car.halt > 0) {
      car.halt -= dt;
      return true;
    }
    if (car.transition) return false;
    const toNode = car.edge.length - car.s;
    if (car.role === 'delivery') {
      car.driveFor -= dt;
      if (car.driveFor < 0 && toNode > 7 && car.s > 3 && !network.nodes[car.edge.to].signal) {
        car.halt = 35 + random() * 55;
        car.driveFor = 50 + random() * 80;
        return true;
      }
    } else if (car.role === 'refuse') {
      // Round the ecopontos, nearest unvisited first.
      if (!car.target) {
        car.visited = car.visited || new Set();
        let best = -1, bestD = Infinity;
        ecopontos.forEach((e, i) => { const d = Math.hypot(e.x - car.x, e.z - car.z); if (!car.visited.has(i) && d > 15 && d < bestD) { best = i; bestD = d; } });
        if (best >= 0) { car.target = ecopontos[best]; car.eco = best; }
      }
      const e = car.target;
      if (e && Math.hypot(e.x - car.x, e.z - car.z) < 13) {
        car.halt = 16 + random() * 8;
        car.visited.add(car.eco);
        car.target = null;
        audio?.emit('crash', { x: e.x, y: car.y + 1.5, z: e.z, seed: car.eco, id: car }, { range: 70, intensity: 0.3, severity: 0.12 });
        return true;
      }
    } else if (car.target && Math.hypot(car.target.x - car.x, car.target.z - car.z) < (car.role === 'police' ? 22 : 30)) {
      car.halt = car.role === 'police' ? 90 : 40;
      car.arrived = true;
      car.target = null;
      return true;
    }
    return false;
  }

  function targetSpeed(car, dt) {
    if (car.shaken > 0) return 0;
    if (car.role && standForJob(car, dt)) return 0;
    const edge = car.edge;
    const body = bodies[car.body];
    const onCall = car.target && (car.role === 'ambulance' || car.role === 'police');
    let vMax = edge.speed * (edge.escape ? 0.6 : 1) * (onCall ? 1.3 : car.role === 'refuse' ? 0.7 : 1);

    let toNode;
    if (car.transition) {
      vMax = Math.min(vMax, JUNCTION_SPEED + 2);
      toNode = Infinity;
    } else {
      toNode = edge.length - car.s;
      const node = network.nodes[edge.to];
      // A red light (signals: traffic-signals.js): stop at the line, and claim nothing meanwhile.
      const stop = signals ? signals.stopDistance(edge, toNode, car.speed, BRAKING) : Infinity;
      if (stop !== Infinity) {
        vMax = Math.min(vMax, Math.sqrt(2 * BRAKING * stop), stop * 0.8);
        if (car.claim === node) releaseClaim(car);
      } else if (node.junction) {
        vMax = Math.min(vMax, JUNCTION_SPEED + toNode * 0.45);
        if (toNode < CLAIM_RANGE) {
          const holder = node.claimedBy;
          const stale = holder && (!holder.active || holder.claim !== node || Math.hypot(holder.x - node.x, holder.z - node.z) > 24);
          if (!holder || stale || holder === car) {
            node.claimedBy = car;
            car.claim = node;
          } else {
            car.waited += dt;
            if (car.waited < 14) vMax = Math.min(vMax, Math.max(0, (toNode - 3) * 0.8));
          }
        }
      }
    }

    // A bus pulls in at each stop on its lane and waits there a while.
    if (car.body === BUS_BODY && !car.transition) {
      const stop = stopsOnEdge.get(edge)?.find((p) => p.id !== car.lastStop && p.s > car.s - 0.5);
      if (stop) {
        const ahead = stop.s - car.s;
        vMax = Math.min(vMax, Math.sqrt(2 * BRAKING * Math.max(0, ahead)), Math.max(0, ahead) * 0.9 + 0.05);
        if (ahead < 0.6 && car.speed < 0.4) {
          if (car.dwell === 0) onBusStop?.(stop.id, car);
          car.dwell += dt;
          vMax = 0;
          if (car.dwell > BUS_DWELL) { car.lastStop = stop.id; car.dwell = 0; }
        }
      }
    }

    const free = freeAhead(car, body.halfLength);
    if (free !== Infinity) vMax = Math.min(vMax, Math.sqrt(2 * BRAKING * Math.max(0, free - 0.3)));
    if (vMax > 0.3) car.waited = 0;
    return vMax;
  }

  function pose(car) {
    const body = bodies[car.body];
    const axle = body.halfLength * 0.72;
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const front = groundHeight(car.x + sin * axle, car.z + cos * axle);
    const rear = groundHeight(car.x - sin * axle, car.z - cos * axle);
    car.y = (front + rear) / 2;
    car.pitch = -Math.atan2(front - rear, axle * 2);
  }

  function place(car, edge, s) {
    car.edge = edge;
    car.s = s;
    car.transition = null;
    lanePoint(edge, s, probeA);
    car.x = probeA.x;
    car.z = probeA.z;
    car.heading = Math.atan2(edge.dx, edge.dz);
    pose(car);
  }

  function advance(car, dt) {
    const vTarget = targetSpeed(car, dt);
    const accel = vTarget >= car.speed ? ACCELERATION : -(vTarget < 0.5 ? HARD_BRAKING : BRAKING);
    car.speed = clamp(car.speed + accel * dt, 0, Math.max(vTarget, 0));
    let step = car.speed * dt;

    for (let hops = 0; step > 1e-6 && hops < 4; hops++) {
      if (car.transition) {
        const transition = car.transition;
        const remain = transition.length - transition.s;
        if (step < remain) {
          transition.s += step;
          step = 0;
        } else {
          step -= remain;
          car.edge = transition.exit;
          car.s = transition.r;
          car.transition = null;
        }
      } else {
        const turn = Math.min(TURN_RADIUS, car.edge.length * 0.33);
        const remain = car.edge.length - turn - car.s;
        if (step < remain) {
          car.s += step;
          step = 0;
        } else {
          step -= Math.max(0, remain);
          car.s = car.edge.length - turn;
          if (!beginTransition(car)) return false;
        }
      }
    }

    if (car.transition) {
      const t = car.transition.s / car.transition.length;
      transitionPoint(car.transition, t, probeA);
      transitionPoint(car.transition, Math.min(1, t + 0.08), probeB);
      car.x = probeA.x;
      car.z = probeA.z;
      if (Math.hypot(probeB.x - probeA.x, probeB.z - probeA.z) > 1e-4) {
        car.heading = Math.atan2(probeB.x - probeA.x, probeB.z - probeA.z);
      }
    } else {
      // The junction stays claimed until the whole car is out of it.
      if (car.claim) {
        const node = car.claim;
        const clear = Math.hypot(car.x - node.x, car.z - node.z) > bodies[car.body].halfLength + 5;
        const approaching = network.nodes[car.edge.to] === node;
        if (clear && !approaching) releaseClaim(car);
      }
      lanePoint(car.edge, car.s, probeA);
      car.x = probeA.x;
      car.z = probeA.z;
      car.heading = Math.atan2(car.edge.dx, car.edge.dz);
    }
    pose(car);
    return true;
  }

  function localCount(x, z) {
    let n = 0;
    for (const car of active) if (Math.hypot(car.x - x, car.z - z) < LOCAL_RADIUS) n++;
    return n;
  }

  const cameraForward = new THREE.Vector3();

  function trySpawn(camera) {
    if (!idle.length) return;
    const angle = random() * Math.PI * 2;
    const distance = SPAWN_MIN + Math.sqrt(random()) * (SPAWN_MAX - SPAWN_MIN);
    const cx = camera.position.x + Math.cos(angle) * distance;
    const cz = camera.position.z + Math.sin(angle) * distance;
    const hit = network.nearestEdge(cx, cz, 25);
    if (!hit || hit.edge.escape) return;
    if (random() > hit.edge.spawnWeight) return;
    const s = clamp(hit.s, 2, Math.max(2, hit.edge.length - TURN_RADIUS - 1));
    lanePoint(hit.edge, s, probeA);
    const dx = probeA.x - camera.position.x, dz = probeA.z - camera.position.z;
    const range = Math.hypot(dx, dz);
    if (range < SPAWN_MIN || range > SPAWN_MAX) return;
    if (range < NO_POP_RANGE && (dx * cameraForward.x + dz * cameraForward.z) / range > 0.2) return;
    if (localCount(probeA.x, probeA.z) >= LOCAL_CAP) return;
    for (const other of active) {
      if (other.edge === hit.edge && Math.abs(other.s - s) < 14) return;
      if (Math.hypot(other.x - probeA.x, other.z - probeA.z) < 10) return;
    }
    const car = idle.pop();
    car.body = BODY_SHARE.findIndex((share) => random() <= share);
    if (car.body < 0) car.body = 0;
    car.colorHex = pickCarColor(random());
    if (hit.edge.width >= BUS_MIN_WIDTH && !hit.edge.escape && random() < BUS_SHARE) { car.body = BUS_BODY; car.colorHex = BUS_COLOR; }
    car.role = null; car.halt = 0; car.target = null; car.visited = null; car.driveFor = 15 + random() * 40;
    if (car.body !== BUS_BODY) {
      const h = clock();
      if ((h >= 21 || h < 6.5) && ecopontos.length && !active.some((c) => c.role === 'refuse') && random() < 0.35) {
        car.body = TRUCK_BODY; car.colorHex = 0xf2f2ee; car.role = 'refuse';
      } else if (h >= 7 && h < 11.5 && car.body === VAN_BODY && random() < 0.7) {
        car.role = 'delivery'; car.colorHex = DELIVERY_COLORS[Math.floor(random() * DELIVERY_COLORS.length)];
      } else if (hospitals.length && random() < 0.012 && !active.some((c) => c.role === 'ambulance')) {
        car.body = VAN_BODY; car.colorHex = AMBULANCE_COLOR; car.role = 'ambulance';
        car.target = hospitals.reduce((best, p) => (Math.hypot(p.x - probeA.x, p.z - probeA.z) < Math.hypot(best.x - probeA.x, best.z - probeA.z) ? p : best));
      }
    }
    car.dwell = 0;
    car.lastStop = -1;
    car.speed = hit.edge.speed * 0.6;
    car.waited = 0;
    car.stalled = 0;
    car.honk = 0;
    car.shaken = 0;
    car.claim = null;
    car.parked = false;
    place(car, hit.edge, s);
    car.active = true;
    active.push(car);
  }

  function despawn(car) {
    releaseClaim(car);
    car.active = false;
    car.parked = false;
    car.edge = null;
    car.transition = null;
    active.splice(active.indexOf(car), 1);
    idle.push(car);
  }

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const one = new THREE.Vector3(1, 1, 1);

  function draw() {
    for (const fleet of fleets) fleet.count = 0;
    for (const car of active) {
      const fleet = fleets[car.body];
      euler.set(car.pitch, car.heading, 0);
      quaternion.setFromEuler(euler);
      position.set(car.x, car.y, car.z);
      matrix.compose(position, quaternion, one);
      for (const mesh of fleet.meshes) mesh.setMatrixAt(fleet.count, matrix);
      fleet.painted.setColorAt(fleet.count, color.setHex(car.colorHex));
      fleet.count++;
    }
    for (const fleet of fleets) {
      for (const mesh of fleet.meshes) {
        mesh.count = fleet.count;
        mesh.instanceMatrix.needsUpdate = true;
      }
      if (fleet.painted.instanceColor) fleet.painted.instanceColor.needsUpdate = true;
    }
  }

  // Hazard lights, the rubbish truck's beacon, and blue lights: small bright boxes on the special vehicles.
  const lightMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicNodeMaterial({ color: 0xffffff, toneMapped: false }), MAX_CARS * 4);
  lightMesh.name = 'vehicle-lights';
  lightMesh.frustumCulled = false;
  lightMesh.count = 0;
  lightMesh.setColorAt(0, color.setHex(AMBER));
  group.add(lightMesh);
  let lightTime = 0;
  const lightSize = new THREE.Vector3();
  function drawLights(dt) {
    lightTime += dt;
    let n = 0;
    const put = (car, side, along, up, hex, size) => {
      const spec = BODY_TYPES[car.body];
      const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
      position.set(car.x + cos * side + sin * along, car.y + up, car.z - sin * side + cos * along);
      quaternion.setFromEuler(euler.set(car.pitch, car.heading, 0));
      lightSize.set(size, size * 0.7, size);
      matrix.compose(position, quaternion, lightSize);
      lightMesh.setMatrixAt(n, matrix);
      lightMesh.setColorAt(n, color.setHex(hex));
      n++;
      return spec;
    };
    const blink = Math.floor(lightTime * 1.6) % 2 === 0;
    for (const car of active) {
      if (!car.role || n > MAX_CARS * 4 - 4) continue;
      const spec = BODY_TYPES[car.body], hw = spec.width / 2 - 0.08, hl = spec.length / 2 - 0.04;
      if ((car.halt > 0 && (car.role === 'delivery' || car.role === 'refuse')) && blink) {
        for (const [s, a] of [[hw, hl], [-hw, hl], [hw, -hl], [-hw, -hl]]) put(car, s, a, 0.72, AMBER, 0.12);
      }
      if (car.role === 'refuse' && Math.floor(lightTime * 3) % 2 === 0) put(car, 0, spec.cabinFront - 0.6, spec.roof + 0.1, AMBER, 0.2);
      if ((car.role === 'ambulance' || car.role === 'police') && (car.target || car.halt > 0)) {
        const alt = Math.floor(lightTime * 4) % 2;
        put(car, alt ? 0.35 : -0.35, spec.cabinFront - 0.8, spec.roof + 0.1, BLUE, 0.22);
      }
    }
    lightMesh.count = n;
    lightMesh.instanceMatrix.needsUpdate = true;
    if (lightMesh.instanceColor) lightMesh.instanceColor.needsUpdate = true;
  }

  // The police come to a bad crash: the nearest ordinary car some way off turns into a patrol car on its way.
  function callPolice(x, z) {
    if (active.some((c) => c.role === 'police' && (c.target || c.halt > 0))) return false;
    let best = null, bestD = Infinity;
    for (const car of active) {
      if (car.role || car.parked || car.body === BUS_BODY) continue;
      const d = Math.hypot(car.x - x, car.z - z);
      if (d > 70 && d < 450 && d < bestD) { best = car; bestD = d; }
    }
    if (!best) return false;
    best.body = 1; best.colorHex = POLICE_COLOR; best.role = 'police'; best.target = { x, z }; best.arrived = false;
    return true;
  }

  // A driver boxed in behind the player's car leans on the horn after a moment.
  function honkAt(car, dt) {
    car.honk -= dt;
    if (!audio || !playerIsCar || car.stalled < 0.8 || car.honk > 0) return;
    const dx = player.x - car.x, dz = player.z - car.z;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
    if (along < 1 || along > 13 || Math.abs(across) > 3) return;
    car.honk = 2.2 + random() * 3.5;
    audio.emit('horn', { x: car.x, y: car.y + 0.8, z: car.z, seed: car.x * 7 + car.z, id: car }, { range: 60, intensity: 0.9 });
  }

  function update(dt, camera, playerPosition, playerDriving = false) {
    player = playerPosition;
    playerIsCar = playerDriving;
    displacedList.length = 0;
    if (displaced) displaced(displacedList);
    camera.getWorldDirection(cameraForward);
    // As many cars as the hour brings (busyness, 0..1 of the pool).
    const cap = MAX_CARS * Math.max(0.15, Math.min(1, busyness()));
    const attempts = active.length >= cap ? 0 : active.length < cap * 0.5 ? SPAWN_ATTEMPTS * 2 : SPAWN_ATTEMPTS;
    for (let i = 0; i < attempts; i++) trySpawn(camera);

    for (let i = active.length - 1; i >= 0; i--) {
      const car = active[i];
      const dx = car.x - camera.position.x, dz = car.z - camera.position.z;
      const distance = Math.hypot(dx, dz);
      if (car.parked) {
        if (distance > DESPAWN_RANGE) despawn(car);
        continue;
      }
      if (car.shaken > 0) car.shaken -= dt;
      car.stalled = car.speed < 0.05 && car.shaken <= 0 && !(car.halt > 0) ? car.stalled + dt : 0;
      honkAt(car, dt);
      // Sirens on the way to a call.
      if (car.target && car.role !== 'refuse' && audio && (car.siren = (car.siren || 0) - dt) <= 0) {
        car.siren = 2.9;
        audio.emit('siren', { x: car.x, y: car.y + 2, z: car.z, seed: 3, id: car }, { range: 320 });
      }
      const unseen = distance > NO_POP_RANGE || (dx * cameraForward.x + dz * cameraForward.z) / (distance || 1) < -0.1;
      if (distance > DESPAWN_RANGE || (car.stalled > 25 && unseen) || !advance(car, dt)) despawn(car);
    }
    draw();
    drawLights(dt);
    state.activeCount = active.length;
  }

  // The crowd steers around these (crowd.js), the same shape as the tram's boxes.
  function collectBoxes(out) {
    for (const car of active) {
      const body = bodies[car.body];
      out.push({
        x: car.x, z: car.z,
        fx: Math.sin(car.heading), fz: Math.cos(car.heading),
        hl: body.halfLength + 1.2 + car.speed * 1.4,
        hw: body.halfWidth + 0.5
      });
    }
  }

  // Pushes the player out of the cars' footprints; cars brake for the player long before this.
  function resolveCollision(position, radius) {
    let moved = false;
    for (const car of active) {
      const body = bodies[car.body];
      const dx = position.x - car.x, dz = position.z - car.z;
      if (Math.abs(dx) > 8 || Math.abs(dz) > 8) continue;
      if (position.y > car.y + body.height + 0.4 || position.y < car.y - 1.5) continue;
      const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
      const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
      const hl = body.halfLength, hw = body.halfWidth;
      const clampedAlong = clamp(along, -hl, hl), clampedAcross = clamp(across, -hw, hw);
      let da = along - clampedAlong, db = across - clampedAcross;
      let distance = Math.hypot(da, db);
      let push;
      if (distance > 1e-6) {
        if (distance >= radius) continue;
        push = radius - distance;
        da /= distance;
        db /= distance;
      } else {
        const toSide = hw - Math.abs(across), toEnd = hl - Math.abs(along);
        if (toSide < toEnd) { da = 0; db = Math.sign(across) || 1; push = toSide + radius; } else { da = Math.sign(along) || 1; db = 0; push = toEnd + radius; }
      }
      position.x += (fx * da + fz * db) * push;
      position.z += (fz * da - fx * db) * push;
      moved = true;
    }
    return moved;
  }

  // The car (moving or left parked) whose body is closest to x, z within range, measured to its
  // outline so a long van can be taken from its rear door as well as its middle.
  function nearestCar(x, z, range) {
    let best = null, bestDistance = range;
    for (const car of active) {
      const body = bodies[car.body];
      const dx = x - car.x, dz = z - car.z;
      if (Math.abs(dx) > range + body.halfLength || Math.abs(dz) > range + body.halfLength) continue;
      const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
      const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
      const d = Math.hypot(Math.max(0, Math.abs(along) - body.halfLength), Math.max(0, Math.abs(across) - body.halfWidth));
      if (d < bestDistance) { best = car; bestDistance = d; }
    }
    return best;
  }

  // The player's car hit something here: the moving car it hit stops dead and its driver lays on the horn.
  function shake(x, z, range = 7) {
    let hit = null, best = range;
    for (const car of active) {
      if (car.parked) continue;
      const d = Math.hypot(car.x - x, car.z - z);
      if (d < best) { hit = car; best = d; }
    }
    if (!hit) return null;
    hit.shaken = 2.5 + random() * 1.5;
    hit.speed = 0;
    hit.honk = 1.2;
    audio?.emit('horn', { x: hit.x, y: hit.y + 0.8, z: hit.z, seed: hit.x * 7 + hit.z, id: hit }, { range: 70, intensity: 1 });
    return hit;
  }

  // Takes a car out of traffic for the player: its look and its motion, which the player's car carries on.
  function takeCar(car) {
    if (!car?.active) return null;
    const taken = {
      body: car.body, colorHex: car.colorHex, x: car.x, z: car.z, heading: car.heading, speed: car.parked ? 0 : car.speed
    };
    despawn(car);
    draw();
    return taken;
  }

  // Leaves the player's car standing off the lanes. With the pool full, the moving car furthest
  // away gives up its slot (a left car only when every slot holds one).
  function leaveCar({ body, colorHex, x, z, heading }) {
    let car = idle.pop();
    if (!car) {
      let far = -1;
      for (const other of active) {
        const d = Math.hypot(other.x - x, other.z - z) + (other.parked ? 0 : 1e6);
        if (d > far) { far = d; car = other; }
      }
      despawn(car);
      car = idle.pop();
    }
    car.body = body;
    car.colorHex = colorHex;
    car.role = null; car.target = null; car.halt = 0;
    car.x = x;
    car.z = z;
    car.heading = heading;
    car.speed = 0;
    car.edge = null;
    car.transition = null;
    car.claim = null;
    car.waited = car.stalled = car.honk = car.shaken = 0;
    car.parked = true;
    car.active = true;
    pose(car);
    active.push(car);
    draw();
    return car;
  }

  console.info(`[traffic] ${network.nodes.length} nodes, ${network.edges.length} lane edges, pool ${MAX_CARS}`);
  return {
    update, collectBoxes, resolveCollision, state, group, network, nearestCar, takeCar, leaveCar, shake, callPolice,
    setCrowd(crowd) { crowdWalkers = crowd.walkers; }
  };
}

export { createTraffic, MAX_CARS };
