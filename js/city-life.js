import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The small life of the city that is not people or traffic: the bells of the mapped churches striking the hour,
// gulls over the river and the Cacilhas quay, sailboats and a cargo ship on the Tagus, laundry drying on the
// balconies of Almada Velha, cats on its streets and dogs in the mapped parks. Everything here is anonymous: no
// names are invented.

const BELL_RANGE = 900;
const BELL_GAP = 2.4;
const GULLS = 28;
const SAILBOATS = 6;
const CATS = 12;
const DOGS = 8;
const LAUNDRY_LINES = 900;
const LAUNDRY_RANGE = 160; // Washing beyond this hangs still.
const ALMADA_VELHA = { x: -300, z: -30, r: 260 };
const CACILHAS = { x: 540, z: -430 };

// Bells strike the hour 12-hour style, from eight in the morning to ten at night; no bells in the small hours.
function strikesFor(hour) {
  const h = Math.floor(((hour % 24) + 24) % 24);
  if (h < 8 || h > 22) return 0;
  return h % 12 || 12;
}

// A lane down the river: for each x across the world, the middle of the open water between the world's northern
// edge and the shore. Columns without open water break the lane; the longest run wins.
function riverLane(isWater, bounds, step = 100) {
  const runs = [];
  let run = [];
  for (let x = bounds.minX + 60; x <= bounds.maxX - 60; x += step) {
    let shore = null;
    for (let z = bounds.minZ + 20; z < bounds.maxZ; z += 10) {
      if (!isWater(x, z)) { shore = z; break; }
    }
    if (shore === null || shore - bounds.minZ < 200) { if (run.length) runs.push(run); run = []; continue; }
    run.push([x, (bounds.minZ + 40 + shore) / 2]);
  }
  if (run.length) runs.push(run);
  return runs.sort((a, b) => b.length - a.length)[0] || [];
}

const randomIn = (r) => (Math.random() * 2 - 1) * r;
const tinted = (geometry, color) => {
  geometry.deleteAttribute('uv');
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const c = new THREE.Color(color), n = geometry.attributes.position.count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { data[i * 3] = c.r; data[i * 3 + 1] = c.g; data[i * 3 + 2] = c.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geometry.index ? geometry.toNonIndexed() : geometry;
};
const box = (w, h, d, x, y, z, color) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

function gullGeometry() {
  // A body and two swept wings: a gull gliding.
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.12, 0.55, 0.06, -0.08, 0, 0, -0.12, 0, 0, 0.12, -0.55, 0.06, -0.08, 0, 0, -0.12], 3));
  wing.computeVertexNormals();
  return mergeGeometries([tinted(wing, 0xf4f4f0), box(0.1, 0.1, 0.42, 0, 0, 0, 0xffffff), box(0.04, 0.04, 0.08, 0, 0, 0.24, 0xe0b030)]);
}

function sailboatGeometry() {
  const sail = new THREE.BufferGeometry();
  sail.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.1, 0.4, 0, 8.5, 0.4, 0, 1.1, -2.6, 0, 1.1, -2.6, 0, 8.5, 0.4, 0, 1.1, 0.4], 3));
  sail.computeVertexNormals();
  return mergeGeometries([
    box(2.2, 0.9, 7, 0, 0.3, 0, 0xf2f2ee), box(1.6, 0.5, 2.2, 0, 1, -0.6, 0xd8d2c4),
    box(0.12, 8.5, 0.12, 0, 4.9, 0.5, 0xb0b0b0), tinted(sail, 0xfbfbf6)
  ]);
}

function cargoShipGeometry() {
  const parts = [box(22, 6, 150, 0, 1, 0, 0x7a2a22), box(22.2, 2.2, 150.2, 0, 5, 0, 0x262a30), box(18, 12, 14, 0, 12, -60, 0xf0f0ea),
    box(4, 6, 4, 0, 21, -63, 0x2a2a2a)];
  const colours = [0xb03a2e, 0x1f5f9e, 0x2e8b57, 0xd98c1f, 0x6d6d6d, 0x9a2f6d];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 3; col++) {
      const stacks = 2 + ((row * 3 + col) % 3);
      for (let s = 0; s < stacks; s++) parts.push(box(6, 2.5, 12.5, (col - 1) * 6.4, 7.4 + s * 2.6, -42 + row * 14, colours[(row * 7 + col * 3 + s) % colours.length]));
    }
  }
  return mergeGeometries(parts);
}

function animalGeometry(kind, colour) {
  const dog = kind === 'dog';
  const s = dog ? 1.5 : 1;
  const legs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => box(0.05 * s, 0.2 * s, 0.05 * s, a * 0.07 * s, 0.1 * s, b * 0.16 * s, colour));
  return mergeGeometries([
    box(0.18 * s, 0.16 * s, 0.44 * s, 0, 0.26 * s, 0, colour), box(0.15 * s, 0.14 * s, 0.15 * s, 0, 0.36 * s, 0.27 * s, colour),
    box(0.04 * s, 0.05 * s, 0.04 * s, -0.05 * s, 0.45 * s, 0.27 * s, colour), box(0.04 * s, 0.05 * s, 0.04 * s, 0.05 * s, 0.45 * s, 0.27 * s, colour),
    tinted(new THREE.BoxGeometry(0.03 * s, 0.03 * s, 0.26 * s).rotateX(dog ? -0.6 : -1.1).translate(0, 0.36 * s, -0.3 * s), colour),
    ...legs
  ]);
}

// options: churches [{x, z}], parks [{x, z}], isWater, isWalkable, groundHeight, bounds, audio, laundrySpots
// [{x, z, nx, nz, tx, tz}] (house walls in Almada Velha), waterLevel.
function createCityLife(scene, { churches = [], parks = [], isWater, isWalkable, groundHeight, bounds, audio = null, laundrySpots = [], waterLevel = 0 }) {
  const group = new THREE.Group();
  group.name = 'city-life';
  scene.add(group);
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
  const dummy = new THREE.Object3D();
  const emit = (kind, x, y, z, options) => audio?.emit(kind, { x, y, z, seed: Math.random() * 1e4 }, options);

  // Gulls: circling over the water by the quay and along the shore.
  const gullCentres = [];
  for (let tries = 0; gullCentres.length < 5 && tries < 400; tries++) {
    const x = CACILHAS.x + randomIn(500), z = CACILHAS.z + randomIn(260);
    if (isWater(x, z)) gullCentres.push({ x, z });
  }
  const gullMesh = new THREE.InstancedMesh(gullGeometry(), material, GULLS);
  gullMesh.name = 'gulls';
  gullMesh.frustumCulled = false;
  const gulls = gullCentres.length ? Array.from({ length: GULLS }, (_, i) => {
    const c = gullCentres[i % gullCentres.length];
    return { c, r: 12 + Math.random() * 30, a: Math.random() * Math.PI * 2, w: (0.25 + Math.random() * 0.25) * (Math.random() < 0.5 ? -1 : 1), y: 9 + Math.random() * 18, bob: Math.random() * 6, x: 0, z: 0 };
  }) : [];
  gullMesh.count = gulls.length;
  group.add(gullMesh);

  // Boats: sailboats tacking about the river, and a cargo ship going up and down the lane past the bridge.
  const lane = riverLane(isWater, bounds);
  const sailMesh = new THREE.InstancedMesh(sailboatGeometry(), material, SAILBOATS);
  sailMesh.name = 'sailboats';
  sailMesh.frustumCulled = false;
  const sailboats = [];
  for (let tries = 0; sailboats.length < SAILBOATS && lane.length && tries < 600; tries++) {
    const [lx, lz] = lane[Math.floor(Math.random() * lane.length)];
    const x = lx + randomIn(80), z = lz + randomIn(160);
    if (isWater(x, z) && isWater(x + 25, z) && isWater(x - 25, z) && isWater(x, z + 25) && isWater(x, z - 25)) sailboats.push({ x, z, heading: Math.random() * Math.PI * 2, speed: 2 + Math.random() * 2, turn: 0, heel: 0 });
  }
  sailMesh.count = sailboats.length;
  group.add(sailMesh);
  const ship = lane.length >= 4 ? (() => {
    const mesh = new THREE.Mesh(cargoShipGeometry(), material);
    mesh.name = 'cargo-ship';
    group.add(mesh);
    const lengths = [0];
    for (let i = 1; i < lane.length; i++) lengths.push(lengths[i - 1] + Math.hypot(lane[i][0] - lane[i - 1][0], lane[i][1] - lane[i - 1][1]));
    return { mesh, lengths, total: lengths[lengths.length - 1], d: Math.random() * lengths[lengths.length - 1], dir: 1, speed: 4.5, horned: false };
  })() : null;
  const along = (d) => {
    let i = 1;
    while (i < ship.lengths.length - 1 && ship.lengths[i] < d) i++;
    const t = (d - ship.lengths[i - 1]) / (ship.lengths[i] - ship.lengths[i - 1] || 1);
    const [ax, az] = lane[i - 1], [bx, bz] = lane[i];
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, heading: Math.atan2(bx - ax, bz - az) };
  };

  // Laundry: a line out from a window, a few pieces of washing pegged on it, moving in the breeze.
  const clothColours = [0xffffff, 0xf2efe6, 0x7aa6d8, 0xd84a4a, 0xf0c94a, 0x5aa36a, 0xe58bb2, 0x3b4a6b];
  const laundry = [];
  // Lines hang on real house fronts, below a window of an upper floor and well under the roof: the height comes from
  // the building (its lowest ground and its height), never from the pavement. Commonest in Almada Velha.
  const picks = [];
  const taken = new Set();
  const baseOf = new Map();
  const baseUnder = (ring) => {
    if (!baseOf.has(ring)) baseOf.set(ring, Math.min(...ring.map((p) => groundHeight(p.x, p.z))));
    return baseOf.get(ring);
  };
  for (const spot of laundrySpots.slice().sort(() => Math.random() - 0.5)) {
    if (picks.length >= LAUNDRY_LINES || !spot.building || !spot.ring) continue;
    const velha = Math.hypot(spot.x - ALMADA_VELHA.x, spot.z - ALMADA_VELHA.z) < ALMADA_VELHA.r;
    if (Math.random() > (velha ? 0.8 : 0.4)) continue;
    const key = `${Math.round(spot.x / 6)},${Math.round(spot.z / 6)}`;
    if (taken.has(key)) continue;
    const pieces = 3 + Math.floor(Math.random() * 4);
    const length = pieces * 0.5 + 0.3;
    // The whole line must sit along this one wall.
    if (spot.s < length / 2 + 0.3 || spot.s > spot.wallLength - length / 2 - 0.3) continue;
    const height = spot.building.height;
    const storey = spot.building.levels ? height / spot.building.levels : 3;
    const floors = Math.floor(height / storey);
    if (height < 5.5 || floors < 2 || storey < 2.4) continue;
    const base = baseUnder(spot.ring);
    const street = groundHeight(spot.x + spot.nx * 1.5, spot.z + spot.nz * 1.5);
    const options = [];
    for (let f = 1; f < floors; f++) {
      const y = base + f * storey + 0.9;
      if (y > street + 2.7 && y < base + height - 1.2) options.push(y);
    }
    if (!options.length) continue;
    taken.add(key);
    const y = options[Math.floor(Math.random() * Math.min(options.length, 4))];
    picks.push({ ...spot, y, length });
    for (let k = 0; k < pieces; k++) {
      const off = (k - (pieces - 1) / 2) * 0.5;
      laundry.push({ x: spot.x + spot.nx * 0.5 + spot.tx * off, z: spot.z + spot.nz * 0.5 + spot.tz * off, y: y - 0.02, yaw: Math.atan2(spot.tx, spot.tz),
        w: 0.28 + Math.random() * 0.17, h: 0.32 + Math.random() * 0.4, colour: clothColours[Math.floor(Math.random() * clothColours.length)], phase: Math.random() * 6 });
    }
  }
  const clothMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), new THREE.MeshStandardNodeMaterial({ roughness: 0.9, side: THREE.DoubleSide }), Math.max(1, laundry.length));
  clothMesh.name = 'laundry';
  clothMesh.count = laundry.length;
  clothMesh.frustumCulled = false;
  laundry.forEach((piece, i) => clothMesh.setColorAt(i, new THREE.Color(piece.colour)));
  group.add(clothMesh);
  const lineGeometry = [];
  for (const spot of picks) {
    const along = Math.atan2(spot.tx, spot.tz), out = Math.atan2(spot.nx, spot.nz);
    // The line, and the two iron arms that hold it out from the wall.
    lineGeometry.push(box(0.018, 0.018, spot.length, 0, 0, 0, 0xd8d8d8).rotateY(along).translate(spot.x + spot.nx * 0.5, spot.y, spot.z + spot.nz * 0.5));
    for (const end of [-1, 1]) {
      const ex = spot.x + spot.tx * end * spot.length / 2, ez = spot.z + spot.tz * end * spot.length / 2;
      lineGeometry.push(box(0.035, 0.035, 0.56, 0, 0, 0, 0x3a3a3a).rotateY(out).translate(ex + spot.nx * 0.27, spot.y, ez + spot.nz * 0.27));
    }
  }
  if (lineGeometry.length) group.add(new THREE.Mesh(mergeGeometries(lineGeometry), material));

  // Cats on the streets of Almada Velha; dogs with their walkers in the parks. They wander, stop, sit a while.
  const animals = [];
  const place = (cx, cz, r) => {
    for (let tries = 0; tries < 60; tries++) {
      const x = cx + randomIn(r), z = cz + randomIn(r);
      if (isWalkable(x, z)) return { x, z };
    }
    return null;
  };
  const addAnimal = (kind, home, range, colour) => {
    const at = place(home.x, home.z, range);
    if (!at) return;
    const mesh = new THREE.Mesh(animalGeometry(kind, colour), material);
    mesh.name = kind;
    group.add(mesh);
    animals.push({ kind, mesh, home, range, x: at.x, z: at.z, heading: Math.random() * 6.3, rest: Math.random() * 10, speed: kind === 'dog' ? 1.4 : 0.7, bark: 5 + Math.random() * 20 });
  };
  const catColours = [0x2b2b2b, 0xd8893a, 0x8a8478, 0xf2efe8, 0x5a4636];
  for (let i = 0; i < CATS; i++) addAnimal('cat', ALMADA_VELHA, ALMADA_VELHA.r * 0.8, catColours[i % catColours.length]);
  const dogColours = [0x6b4a2a, 0xe0c890, 0x222222, 0xa86a3a, 0xf0ece0];
  parks.forEach((park, i) => { for (let k = 0; k < DOGS / Math.max(1, parks.length) + (i < DOGS % parks.length ? 1 : 0); k++) addAnimal('dog', park, 30, dogColours[(i + k) % dogColours.length]); });

  // Bells: the hour's strikes, one after another, from every mapped church within earshot.
  let lastHour = null;
  const strikes = [];
  let time = 0;

  function update(dt, hour, listener, wind = 0.3) {
    time += dt;
    // Bells.
    const whole = Math.floor(hour);
    if (lastHour !== null && whole !== lastHour && Math.abs(hour - whole) < 0.25) {
      const n = strikesFor(whole);
      const near = churches.filter((c) => Math.hypot(c.x - listener.x, c.z - listener.z) < BELL_RANGE).sort((a, b) => Math.hypot(a.x - listener.x, a.z - listener.z) - Math.hypot(b.x - listener.x, b.z - listener.z)).slice(0, 2);
      near.forEach((church, k) => { for (let i = 0; i < n; i++) strikes.push({ at: time + 0.4 + k * 1.1 + i * BELL_GAP, church }); });
    }
    lastHour = whole;
    for (let i = strikes.length - 1; i >= 0; i--) {
      if (strikes[i].at > time) continue;
      const { church } = strikes[i];
      emit('churchBell', church.x, groundHeight(church.x, church.z) + 18, church.z, { range: BELL_RANGE });
      strikes.splice(i, 1);
    }

    // Gulls.
    let nearestGull = Infinity, gx = 0, gz = 0;
    gulls.forEach((g, i) => {
      g.a += g.w * dt;
      g.x = g.c.x + Math.cos(g.a) * g.r;
      g.z = g.c.z + Math.sin(g.a) * g.r;
      const y = waterLevel + g.y + Math.sin(time * 0.4 + g.bob) * 2;
      dummy.position.set(g.x, y, g.z);
      dummy.rotation.set(0, Math.atan2(-Math.sin(g.a) * Math.sign(g.w), Math.cos(g.a) * Math.sign(g.w)), -Math.sign(g.w) * 0.35, 'YXZ');
      dummy.scale.setScalar(1.6);
      dummy.updateMatrix();
      gullMesh.setMatrixAt(i, dummy.matrix);
      const d = Math.hypot(g.x - listener.x, g.z - listener.z);
      if (d < nearestGull) { nearestGull = d; gx = g.x; gz = g.z; }
    });
    gullMesh.instanceMatrix.needsUpdate = true;
    if (nearestGull < 120 && Math.random() < dt / 5) emit('gull', gx, waterLevel + 14, gz, { range: 140 });

    // Sailboats.
    sailboats.forEach((b, i) => {
      const ahead = (r) => isWater(b.x + Math.sin(b.heading) * r, b.z + Math.cos(b.heading) * r);
      if (!ahead(40) || !ahead(20)) b.turn = 0.25;
      else if (b.turn && ahead(60)) b.turn = 0;
      b.heading += b.turn * dt;
      b.x += Math.sin(b.heading) * b.speed * dt;
      b.z += Math.cos(b.heading) * b.speed * dt;
      b.heel += ((0.08 + wind * 0.15) - b.heel) * dt;
      dummy.position.set(b.x, waterLevel + Math.sin(time * 0.9 + i) * 0.15, b.z);
      dummy.rotation.set(Math.sin(time * 0.7 + i) * 0.03, b.heading, b.heel, 'YXZ');
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      sailMesh.setMatrixAt(i, dummy.matrix);
    });
    sailMesh.instanceMatrix.needsUpdate = true;

    // The cargo ship, end to end of the lane and back, sounding its horn when it turns about at the world's edge.
    if (ship) {
      ship.d += ship.dir * ship.speed * dt;
      if (ship.d > ship.total || ship.d < 0) { ship.dir = -ship.dir; ship.d = Math.max(0, Math.min(ship.total, ship.d)); }
      const p = along(ship.d);
      ship.mesh.position.set(p.x, waterLevel - 0.5, p.z);
      ship.mesh.rotation.set(0, p.heading + (ship.dir < 0 ? Math.PI : 0), 0);
      ship.mesh.updateMatrix();
      if (Math.random() < dt / 90 && Math.hypot(p.x - listener.x, p.z - listener.z) < 1200) emit('shipHorn', p.x, 20, p.z, { range: 1400 });
    }

    // Laundry, swinging in the wind.
    laundry.forEach((piece, i) => {
      if (piece.placed && (Math.abs(piece.x - listener.x) > LAUNDRY_RANGE || Math.abs(piece.z - listener.z) > LAUNDRY_RANGE)) return;
      piece.placed = true;
      const swing = Math.sin(time * (1.5 + wind * 2) + piece.phase) * (0.1 + wind * 0.5);
      dummy.position.set(piece.x, piece.y, piece.z);
      dummy.rotation.set(swing, piece.yaw + Math.PI / 2, 0, 'YXZ');
      dummy.scale.set(piece.w, piece.h, 1);
      dummy.updateMatrix();
      clothMesh.setMatrixAt(i, dummy.matrix);
    });
    if (laundry.length) clothMesh.instanceMatrix.needsUpdate = true;

    // Animals.
    for (const a of animals) {
      if (a.rest > 0) {
        a.rest -= dt;
      } else {
        const nx = a.x + Math.sin(a.heading) * a.speed * dt, nz = a.z + Math.cos(a.heading) * a.speed * dt;
        if (!isWalkable(nx, nz) || Math.hypot(nx - a.home.x, nz - a.home.z) > a.range) a.heading += Math.PI * (0.5 + Math.random());
        else { a.x = nx; a.z = nz; }
        if (Math.random() < dt / 6) a.heading += randomIn(1.2);
        if (Math.random() < dt / 14) a.rest = 3 + Math.random() * (a.kind === 'cat' ? 25 : 6);
      }
      if (a.kind === 'dog') {
        a.bark -= dt;
        if (a.bark < 0) { a.bark = 8 + Math.random() * 30; if (Math.hypot(a.x - listener.x, a.z - listener.z) < 60) emit('bark', a.x, groundHeight(a.x, a.z) + 0.5, a.z, { range: 70 }); }
      }
      const moving = a.rest <= 0;
      a.mesh.position.set(a.x, groundHeight(a.x, a.z) + (moving ? Math.abs(Math.sin(time * 9 + a.x)) * 0.02 : 0), a.z);
      a.mesh.rotation.set(moving ? 0 : -0.12, a.heading, 0);
      a.mesh.updateMatrix();
    }
    group.updateMatrixWorld(true);
  }

  console.info(`[life] ${churches.length} churches, ${gulls.length} gulls, ${sailboats.length} sailboats, ${ship ? 1 : 0} cargo ship, ${laundry.length} laundry pieces on ${picks.length} lines, ${animals.filter((a) => a.kind === 'cat').length} cats, ${animals.filter((a) => a.kind === 'dog').length} dogs`);
  return { group, update, gulls, sailboats, ship, animals, laundry };
}

export { createCityLife, strikesFor, riverLane };
