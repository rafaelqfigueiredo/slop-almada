import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './random.js';

// Street props along the pavements: litter bins (papeleiras), ecopontos (the blue, yellow and green
// recycling bells with a little red pilhão for batteries) and the big dark green 800 l waste
// containers beside them. Each kind is one instanced mesh.
//
// They react to the player's car: a hit sends a prop tumbling (simple rigid body: gravity, bounces,
// friction, spin), and a tree trunk either stops the car or, hit hard enough, falls over
// (trees.fell). The plan is plain data (planStreetProps), the scene and physics live in
// createStreetProps.

const BIN_SPACING = 46;
const PEDESTRIAN_BIN_SPACING = 38;
const PROP_CELL = 12;
const GRAVITY = 9.81;
const TREE_FELL_SPEED = 8.5; // m/s (about 30 km/h) to take a tree down; slower, the trunk stops the car.

// Shapes for collisions and physics: radius (m), half height, mass (kg).
const KINDS = {
  bin: { radius: 0.24, half: 0.45, mass: 15 },
  ecoBlue: { radius: 0.72, half: 0.8, mass: 90 },
  ecoYellow: { radius: 0.72, half: 0.8, mass: 90 },
  ecoGreen: { radius: 0.72, half: 0.8, mass: 120 },
  pilhao: { radius: 0.2, half: 0.5, mass: 12 },
  container: { radius: 0.7, half: 0.6, mass: 70 },
  bench: { radius: 0.75, half: 0.4, mass: 45 },
  cafeTable: { radius: 0.8, half: 0.4, mass: 25 },
  parasol: { radius: 0.25, half: 1.2, mass: 14 }
};
const PARK_BENCH_SPACING = 24;
const STREET_BENCH_SPACING = 70;

// Where the props go. roads: [{ street, half, walk }] (sidewalks.js), pedestrianStreets: plain
// streets, parkPaths: the paths through parks and gardens, benches: surveyed benches as
// [x, z, heading] (the way the sitter faces). ok(x, z, radius): the spot is on open, walkable ground
// clear of buildings.
function planStreetProps({ roads, pedestrianStreets = [], parkPaths = [], benches = [], recycling = [], esplanadas = [], ok, seed = 20261203 }) {
  const random = mulberry32(seed);
  const props = [];
  const along = (points, spacing, start, visit) => {
    let carried = start;
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i], [bx, bz] = points[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-3) continue;
      const tx = (bx - ax) / length, tz = (bz - az) / length;
      for (let d = carried; d < length; d += spacing) visit(ax + tx * d, az + tz * d, tx, tz);
      carried = ((carried - length) % spacing + spacing) % spacing;
    }
  };
  const place = (kind, x, z, heading) => {
    if (!ok(x, z, KINDS[kind].radius + 0.15)) return false;
    props.push({ kind, x, z, heading });
    return true;
  };

  for (const { street, half, walk } of roads) {
    if (!walk) continue;
    for (const side of [-1, 1]) {
      // Bins at the kerb, every so often.
      along(street.points, BIN_SPACING, random() * BIN_SPACING, (x, z, tx, tz) => {
        const nx = -tz * side, nz = tx * side, off = half + 0.45;
        place('bin', x + nx * off, z + nz * off, Math.atan2(nx, nz));
      });
    }
  }
  // The ecopontos OpenStreetMap maps (amenity=recycling): the three bells in a row along the
  // nearest road and the pilhão beside them, lids to the road. Where the mapped spot is blocked the
  // row slides up to 4 m to find room; where there is none, the ecoponto is left out.
  const ROW = [['ecoBlue', -1.7], ['ecoYellow', 0], ['ecoGreen', 1.7], ['pilhao', 2.85]];
  const nearestRoad = (x, z) => {
    let best = null, bestDistance = 40;
    for (const { street, half } of roads) {
      const pts = street.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
        const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz;
        if (lengthSq < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
        const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - x, pz - z) - half;
        if (d < bestDistance) { bestDistance = d; const l = Math.sqrt(lengthSq); best = { px, pz, tx: dx / l, tz: dz / l, half }; }
      }
    }
    return best;
  };
  let realEcopontos = 0;
  for (const [x, z] of recycling) {
    const road = nearestRoad(x, z);
    let tx = 1, tz = 0, nx = 0, nz = 1;
    if (road) {
      tx = road.tx; tz = road.tz;
      // The normal from the road toward the ecoponto.
      const side = (x - road.px) * -tz + (z - road.pz) * tx >= 0 ? 1 : -1;
      nx = -tz * side; nz = tx * side;
    }
    const heading = Math.atan2(-nx, -nz);
    found: for (const shift of [[0, 0], [0, 1], [0, -1], [1.5, 0], [-1.5, 0], [0, 2], [3, 0], [-3, 0], [0, -2], [1.5, 1.5], [-1.5, 1.5], [4, 0], [-4, 0]]) {
      const cx = x + tx * shift[0] + nx * shift[1], cz = z + tz * shift[0] + nz * shift[1];
      const spots = ROW.map(([kind, s]) => [kind, cx + tx * s, cz + tz * s]);
      if (!spots.every(([kind, px, pz]) => ok(px, pz, KINDS[kind].radius * 0.9))) continue;
      for (const [kind, px, pz] of spots) props.push({ kind, x: px, z: pz, heading });
      realEcopontos++;
      break found;
    }
  }
  // Esplanadas: in front of each café OpenStreetMap marks with outdoor seating, tables along its
  // façade, a parasol between each pair, a second row where the pavement is wide. `esplanadas`
  // holds the façade spot of each: { x, z } on the wall, (tx, tz) along it, (nx, nz) out of it.
  let tables = 0;
  for (const { x, z, tx, tz, nx, nz } of esplanadas) {
    for (const out of [1.3, 3.0]) {
      for (const s of [0, 2.2, -2.2, 4.4, -4.4]) {
        const px = x + tx * s + nx * out, pz = z + tz * s + nz * out;
        if (props.some((p) => Math.abs(p.x - px) < 1.7 && Math.abs(p.z - pz) < 1.7)) continue;
        if (!place('cafeTable', px, pz, Math.atan2(tx, tz))) continue;
        tables++;
        const qx = px + tx * 1.1, qz = pz + tz * 1.1;
        if (out < 2 && ok(qx, qz, 0.3)) props.push({ kind: 'parasol', x: qx, z: qz, heading: 0 });
      }
    }
  }
  props.esplanadaTables = tables;
  // A bin never stands in an ecoponto.
  const ecos = props.filter((p) => p.kind !== 'bin' && p.kind !== 'bench');
  for (let i = props.length - 1; i >= 0; i--) {
    const p = props[i];
    if (p.kind === 'bin' && ecos.some((e) => Math.abs(e.x - p.x) < 1.6 && Math.abs(e.z - p.z) < 1.6)) props.splice(i, 1);
  }
  props.realEcopontos = realEcopontos;
  // Surveyed benches first, then benches facing the paths through the parks and, now and then, along
  // the pedestrian streets.
  for (const [x, z, heading] of benches) {
    if (ok(x, z, 0.5)) props.push({ kind: 'bench', x, z, heading });
  }
  const nearBench = (x, z, d) => props.some((p) => p.kind === 'bench' && Math.abs(p.x - x) < d && Math.abs(p.z - z) < d && Math.hypot(p.x - x, p.z - z) < d);
  const benchesAlong = (street, spacing, side0) => {
    const half = street.width / 2;
    let side = side0;
    along(street.points, spacing, spacing * (0.3 + random() * 0.5), (x, z, tx, tz) => {
      side = -side;
      const nx = -tz * side, nz = tx * side, off = half + 0.55;
      const bx = x + nx * off, bz = z + nz * off;
      if (nearBench(bx, bz, 8)) return;
      place('bench', bx, bz, Math.atan2(-nx, -nz));
    });
  };
  for (const path of parkPaths) benchesAlong(path, PARK_BENCH_SPACING, 1);
  for (const street of pedestrianStreets) if (street.width >= 4) benchesAlong(street, STREET_BENCH_SPACING, -1);

  for (const street of pedestrianStreets) {
    const half = street.width / 2;
    if (half < 1.4) continue;
    along(street.points, PEDESTRIAN_BIN_SPACING, random() * PEDESTRIAN_BIN_SPACING, (x, z, tx, tz) => {
      const side = random() < 0.5 ? -1 : 1;
      const nx = -tz * side, nz = tx * side, off = half - 0.35;
      place('bin', x + nx * off, z + nz * off, Math.atan2(nx, nz));
    });
  }
  return props;
}

// ------------------------------------------------------------------------------------------------
// Geometry: simple shapes, vertex-coloured, origin on the ground.

function coloured(geometry, hex) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
// A coloured part placed at (x, y, z).
const part = (geometry, hex, x = 0, y = 0, z = 0) => coloured(geometry.translate(x, y, z), hex);

function binGeometry() {
  return mergeGeometries([
    part(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 6), 0x4a4f4c, 0, 0.475, -0.27),
    part(new THREE.CylinderGeometry(0.23, 0.2, 0.55, 12, 1, true), 0x5b6b5e, 0, 0.62, 0),
    part(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 12), 0x3a3f3b, 0, 0.35, 0),
    part(new THREE.TorusGeometry(0.23, 0.02, 4, 16).rotateX(Math.PI / 2), 0x8f9690, 0, 0.9, 0)
  ]);
}

function ecopontoGeometry(hex) {
  // A bell on a short plinth: rounded body, a darker collar, the lifting knob on top, an opening.
  return mergeGeometries([
    part(new THREE.CylinderGeometry(0.68, 0.72, 1.25, 16), hex, 0, 0.7, 0),
    part(new THREE.SphereGeometry(0.68, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1), hex, 0, 1.32, 0),
    part(new THREE.CylinderGeometry(0.73, 0.73, 0.08, 16), 0x2d2f31, 0, 0.08, 0),
    part(new THREE.CylinderGeometry(0.06, 0.08, 0.22, 8), 0x2d2f31, 0, 1.72, 0),
    part(new THREE.CylinderGeometry(0.15, 0.15, 0.03, 12).rotateX(Math.PI / 2), 0x1b1c1d, 0, 1.05, 0.69),
    part(new THREE.BoxGeometry(0.5, 0.18, 0.02), 0xf2f2ee, 0, 0.72, 0.715)
  ]);
}

function pilhaoGeometry() {
  return mergeGeometries([
    part(new THREE.CylinderGeometry(0.18, 0.18, 0.9, 12), 0xc8282a, 0, 0.45, 0),
    part(new THREE.SphereGeometry(0.18, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0xc8282a, 0, 0.9, 0),
    part(new THREE.BoxGeometry(0.1, 0.02, 0.02), 0x1b1c1d, 0, 0.75, 0.18)
  ]);
}

function containerGeometry() {
  const wheel = (x, z) => part(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 8).rotateZ(Math.PI / 2), 0x1b1c1d, x, 0.08, z);
  return mergeGeometries([
    part(new THREE.BoxGeometry(1.25, 0.95, 0.85), 0x24412f, 0, 0.62, 0),
    part(new THREE.BoxGeometry(1.32, 0.07, 0.95), 0x1f3628, 0, 1.13, 0.02),
    part(new THREE.BoxGeometry(1.1, 0.06, 0.06), 0x161f19, 0, 1.0, 0.46),
    wheel(-0.52, -0.32), wheel(0.52, -0.32), wheel(-0.52, 0.32), wheel(0.52, 0.32)
  ]);
}

function cafeTableGeometry() {
  // An esplanada table: a round aluminium top on one leg, and four chairs around it.
  const parts = [
    part(new THREE.CylinderGeometry(0.35, 0.35, 0.03, 16), 0xc9ccce, 0, 0.73, 0),
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6), 0x6d7174, 0, 0.36, 0),
    part(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 12), 0x6d7174, 0, 0.01, 0)
  ];
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4, cx = Math.sin(a) * 0.62, cz = Math.cos(a) * 0.62;
    const chair = [
      part(new THREE.BoxGeometry(0.42, 0.04, 0.42), 0x3a3d40, 0, 0.45, 0),
      part(new THREE.BoxGeometry(0.42, 0.4, 0.04), 0x3a3d40, 0, 0.67, 0.2)
    ];
    for (const lx of [-0.18, 0.18]) for (const lz of [-0.18, 0.18]) chair.push(part(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 4), 0x6d7174, lx, 0.225, lz));
    for (const g of chair) parts.push(g.rotateY(a).translate(cx, 0, cz));
  }
  return mergeGeometries(parts);
}

function parasolGeometry() {
  // A café parasol: a cream canopy on a pole, in a weighted base.
  return mergeGeometries([
    part(new THREE.CylinderGeometry(0.25, 0.25, 0.1, 10), 0x55595c, 0, 0.05, 0),
    part(new THREE.CylinderGeometry(0.025, 0.025, 2.3, 6), 0xd8d4c8, 0, 1.15, 0),
    part(new THREE.ConeGeometry(1.4, 0.45, 8, 1, true), 0xe9e1cc, 0, 2.35, 0),
    part(new THREE.CylinderGeometry(1.4, 1.4, 0.12, 8, 1, true), 0xb5482f, 0, 2.08, 0)
  ]);
}

function benchGeometry() {
  // A park bench: wooden slats on two cast-iron ends, the sitter facing +z.
  const parts = [];
  for (const x of [-0.75, 0.75]) {
    parts.push(part(new THREE.BoxGeometry(0.06, 0.45, 0.5), 0x2c2f2d, x, 0.225, 0.02));
    parts.push(part(new THREE.BoxGeometry(0.06, 0.5, 0.06), 0x2c2f2d, x, 0.62, -0.2));
  }
  for (let k = 0; k < 4; k++) parts.push(part(new THREE.BoxGeometry(1.75, 0.035, 0.1), 0x8b5e34, 0, 0.46, -0.16 + k * 0.12));
  for (let k = 0; k < 3; k++) parts.push(part(new THREE.BoxGeometry(1.75, 0.09, 0.03), 0x8b5e34, 0, 0.62 + k * 0.13, -0.22 - k * 0.012));
  return mergeGeometries(parts);
}

const GEOMETRIES = {
  bench: benchGeometry,
  cafeTable: cafeTableGeometry,
  parasol: parasolGeometry,
  bin: binGeometry,
  ecoBlue: () => ecopontoGeometry(0x2160b0),
  ecoYellow: () => ecopontoGeometry(0xf0c21c),
  ecoGreen: () => ecopontoGeometry(0x2f8a3e),
  pilhao: pilhaoGeometry,
  container: containerGeometry
};

// ------------------------------------------------------------------------------------------------

// options: plan (planStreetProps), groundHeight, trees ({ trunks, fell, isFallen } or null),
// walls ({ colliders(x, z, r), contact(c, x, y, z, r, out) }) for tumbling props to bounce off,
// onHit(kind, speed, x, y, z) for the thud.
function createStreetProps(scene, { plan, groundHeight, trees = null, walls = null, onHit = null }) {
  const group = new THREE.Group();
  group.name = 'StreetProps';
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });

  const byKind = {};
  for (const kind of Object.keys(KINDS)) byKind[kind] = [];
  const props = plan.map((p) => {
    const prop = {
      kind: p.kind, shape: KINDS[p.kind], x: p.x, z: p.z, y: groundHeight(p.x, p.z),
      quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.heading),
      vx: 0, vy: 0, vz: 0, spin: new THREE.Vector3(), moving: false, knocked: false, rest: 0, instance: 0
    };
    prop.instance = byKind[p.kind].length;
    byKind[p.kind].push(prop);
    return prop;
  });

  const meshes = {};
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  for (const [kind, list] of Object.entries(byKind)) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(GEOMETRIES[kind](), material, list.length);
    mesh.name = `Props-${kind}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (const prop of list) {
      matrix.compose(position.set(prop.x, prop.y, prop.z), prop.quaternion, one);
      mesh.setMatrixAt(prop.instance, matrix);
    }
    mesh.computeBoundingSphere();
    meshes[kind] = mesh;
    group.add(mesh);
  }
  scene.add(group);

  // Spatial index of props and trunks, for the car's contacts.
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  const index = (item, x, z) => {
    const k = key(Math.floor(x / PROP_CELL), Math.floor(z / PROP_CELL));
    const list = cells.get(k);
    if (list) list.push(item); else cells.set(k, [item]);
  };
  for (const prop of props) index(prop, prop.x, prop.z);
  if (trees) for (const trunk of trees.trunks) index({ trunk }, trunk.x, trunk.z);

  const moving = [];
  const dirty = new Set();

  function kick(prop, vx, vz, speed) {
    const mass = prop.shape.mass;
    const share = 1300 / (1300 + mass);
    prop.vx = vx * (1 + share * 0.5) + (Math.random() - 0.5) * speed * 0.3;
    prop.vz = vz * (1 + share * 0.5) + (Math.random() - 0.5) * speed * 0.3;
    prop.vy = 1.5 + speed * (prop.shape.radius < 0.3 ? 0.35 : 0.18);
    prop.spin.set((Math.random() - 0.5) * 2, (Math.random() - 0.5), (Math.random() - 0.5) * 2).multiplyScalar(2 + speed * 0.5);
    if (!prop.moving) moving.push(prop);
    prop.moving = true;
    prop.knocked = true;
    prop.rest = 0;
    onHit?.(prop.kind, speed, prop.x, prop.y + prop.shape.half, prop.z);
  }

  // The player's car against props and trunks: car = player-car state (position, heading, speed,
  // vx, vz, body). Returns true when it hit something solid this frame.
  const _contact = { nx: 0, nz: 0, depth: 0 };
  let treeCooldown = 0;
  function collideCar(car, dt) {
    treeCooldown = Math.max(0, treeCooldown - dt);
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const vx = sin * car.speed + car.vx, vz = cos * car.speed + car.vz;
    const speed = Math.hypot(vx, vz);
    const hl = car.body.halfLength, hw = car.body.halfWidth;
    const cx0 = Math.floor((car.position.x - 4) / PROP_CELL), cx1 = Math.floor((car.position.x + 4) / PROP_CELL);
    const cz0 = Math.floor((car.position.z - 4) / PROP_CELL), cz1 = Math.floor((car.position.z + 4) / PROP_CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = cells.get(key(cx, cz));
        if (!list) continue;
        for (const item of list) {
          const trunk = item.trunk;
          if (trunk && trees.isFallen(trunk.i)) continue;
          const x = trunk ? trunk.x : item.x, z = trunk ? trunk.z : item.z;
          const r = trunk ? trunk.r : item.shape.radius;
          if (!trunk && (item.moving || car.position.y + 1.4 < item.y)) continue;
          // Circle against the car's box, in the car's frame.
          const dx = x - car.position.x, dz = z - car.position.z;
          const along = dx * sin + dz * cos, across = dx * cos - dz * sin;
          const ca = Math.max(-hl, Math.min(hl, along)), cr = Math.max(-hw, Math.min(hw, across));
          const ox = along - ca, oz = across - cr;
          const d = Math.hypot(ox, oz);
          if (d >= r) continue;
          if (!trunk) {
            kick(item, vx, vz, speed);
            car.speed *= 1 - Math.min(0.5, item.shape.mass / 1300) * 0.6;
            continue;
          }
          // A trunk: felled by a hard hit, a wall otherwise.
          if (speed > TREE_FELL_SPEED) {
            if (trees.fell(trunk.i, vx, vz, speed)) {
              car.speed *= 0.45;
              car.heaveVel += 0.6;
              onHit?.('tree', speed, x, car.position.y + 1, z);
            }
            continue;
          }
          // Push the car out along the contact normal and bounce it back.
          const nAlong = d > 1e-6 ? -ox / d : (along > 0 ? -1 : 1), nAcross = d > 1e-6 ? -oz / d : 0;
          const push = r - d + 0.01;
          const wx = nAlong * sin + nAcross * cos, wz = nAlong * cos - nAcross * sin;
          car.position.x += wx * push;
          car.position.z += wz * push;
          const vn = -(vx * wx + vz * wz);
          if (vn > 0.3) {
            if (Math.abs(nAlong) > 0.7) car.speed = -car.speed * 0.25;
            else { car.vx += wx * vn * 0.5; car.vz += wz * vn * 0.5; car.speed *= 0.7; }
            if (vn > 2 && treeCooldown <= 0) {
              treeCooldown = 0.3;
              onHit?.('trunk', vn, x, car.position.y + 1, z);
            }
          }
        }
      }
    }
  }

  const _q = new THREE.Quaternion();
  const _axis = new THREE.Vector3();
  function update(dt) {
    for (let m = moving.length - 1; m >= 0; m--) {
      const p = moving[m];
      p.vy -= GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const ground = groundHeight(p.x, p.z);
      const onGround = p.y <= ground;
      if (onGround) {
        p.y = ground;
        if (p.vy < -1) p.vy = -p.vy * 0.28; else p.vy = 0;
        const friction = Math.max(0, 1 - dt * 5);
        p.vx *= friction;
        p.vz *= friction;
        p.spin.multiplyScalar(Math.max(0, 1 - dt * 4));
      }
      // Off buildings and furniture: push out, reflect the horizontal velocity.
      if (walls) {
        for (const c of walls.colliders(p.x, p.z, p.shape.radius + 0.5)) {
          if (!walls.contact(c, p.x, p.y + p.shape.half, p.z, p.shape.radius, _contact)) continue;
          p.x += _contact.nx * _contact.depth;
          p.z += _contact.nz * _contact.depth;
          const vn = p.vx * _contact.nx + p.vz * _contact.nz;
          if (vn < 0) { p.vx -= 1.5 * vn * _contact.nx; p.vz -= 1.5 * vn * _contact.nz; }
        }
      }
      const w = p.spin.length();
      if (w > 1e-4) {
        _axis.copy(p.spin).divideScalar(w);
        _q.setFromAxisAngle(_axis, w * dt);
        p.quaternion.premultiply(_q);
      }
      dirty.add(p);
      const slow = Math.hypot(p.vx, p.vy, p.vz) < 0.15 && w < 0.3;
      p.rest = onGround && slow ? p.rest + dt : 0;
      if (p.rest > 0.4) {
        p.moving = false;
        p.vx = p.vy = p.vz = 0;
        p.spin.set(0, 0, 0);
        moving.splice(m, 1);
        // Back in the index where it came to rest, to be knocked again.
        index(p, p.x, p.z);
      }
    }
    if (!dirty.size) return;
    const touched = new Set();
    for (const p of dirty) {
      // Lying on its side, a prop rests on its flank: lift its origin so it does not sink in.
      const tilt = 1 - Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(p.quaternion).y);
      matrix.compose(position.set(p.x, p.y + tilt * p.shape.radius * 0.8, p.z), p.quaternion, one);
      meshes[p.kind].setMatrixAt(p.instance, matrix);
      touched.add(meshes[p.kind]);
    }
    for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
    dirty.clear();
  }

  const counts = Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, v.length]));
  console.info(`[props] ${props.length} props: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  return { group, props, update, collideCar, counts };
}

export { planStreetProps, createStreetProps, KINDS, TREE_FELL_SPEED };
