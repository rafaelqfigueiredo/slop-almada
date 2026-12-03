import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { prand } from './random.js';

// The smaller things OpenStreetMap maps, each at its own spot (city-geodata.js): sports pitches
// with their lines and goals or hoops, playgrounds with swings, a slide and a climbing frame, the
// artworks, statues, memorials and crosses, the drinking fountains, and the bays of the surface car
// parks (planLotSpots gives parked-cars.js the cars for them). Shapes are simple and generic: the
// spot and kind are real, the look is not a likeness.

const LOT = { bayWidth: 2.5, bayDepth: 5, aisle: 6, occupied: 0.7, line: 0.1 };

function coloured(geometry, hex) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
const part = (geometry, hex, x = 0, y = 0, z = 0) => coloured(geometry.translate(x, y, z), hex);

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[j];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

// The ring's frame: centre, unit axes along its longest edge (u) and across (v), and its extent
// along each, from the points' spread.
function ringFrame(ring) {
  let best = 0, ux = 1, uz = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    const l = Math.hypot(bx - ax, bz - az);
    if (l > best) { best = l; ux = (bx - ax) / l; uz = (bz - az) / l; }
  }
  const vx = -uz, vz = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of ring) {
    const u = x * ux + z * uz, v = x * vx + z * vz;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  return { cx: cu * ux + cv * vx, cz: cu * uz + cv * vz, ux, uz, vx, vz, length: u1 - u0, width: v1 - v0 };
}

// Parking bays in rows across the car park, nose in, aisles between pairs of rows: the spots where
// cars stand ({ x, z, heading }), about LOT.occupied of the bays, and every bay's outline for the
// paint (`bays`: [x, z, heading]).
function planLotSpots(lots) {
  const spots = [], bays = [];
  for (const { points } of lots) {
    if (points.length < 3) continue;
    const f = ringFrame(points);
    if (f.length < LOT.bayWidth * 2 || f.width < LOT.bayDepth) continue;
    // Rows run along u; across v: bay row, aisle, bay row, bay row, aisle, bay row...
    const pattern = [];
    for (let v = -f.width / 2 + 0.3, k = 0; v + LOT.bayDepth <= f.width / 2 - 0.3; k++) {
      pattern.push({ v: v + LOT.bayDepth / 2, facing: k % 2 === 0 ? 1 : -1 });
      v += LOT.bayDepth + (k % 2 === 0 ? LOT.aisle : 0);
    }
    for (const row of pattern) {
      for (let u = -f.length / 2 + LOT.bayWidth / 2 + 0.3; u <= f.length / 2 - LOT.bayWidth / 2 - 0.3; u += LOT.bayWidth) {
        const x = f.cx + f.ux * u + f.vx * row.v, z = f.cz + f.uz * u + f.vz * row.v;
        // The whole bay inside the car park.
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + f.ux * a * LOT.bayWidth / 2 + f.vx * b * LOT.bayDepth / 2, z + f.uz * a * LOT.bayWidth / 2 + f.vz * b * LOT.bayDepth / 2]);
        if (!corners.every(([px, pz]) => pointInRing(px, pz, points))) continue;
        // Nose toward the aisle side.
        const heading = Math.atan2(-f.vx * row.facing, -f.vz * row.facing);
        bays.push([x, z, heading]);
        if (prand(x, z, 77) < LOT.occupied) spots.push({ x, z, heading });
      }
    }
  }
  return { spots, bays };
}

// --- Shapes, each in its own frame, standing on the origin. ---

function goalParts(width, height) {
  const white = 0xf2f2f0;
  return [
    part(new THREE.CylinderGeometry(0.05, 0.05, height, 6), white, -width / 2, height / 2, 0),
    part(new THREE.CylinderGeometry(0.05, 0.05, height, 6), white, width / 2, height / 2, 0),
    part(new THREE.CylinderGeometry(0.05, 0.05, width, 6).rotateZ(Math.PI / 2), white, 0, height, 0)
  ];
}
function hoopParts() {
  return [
    part(new THREE.CylinderGeometry(0.07, 0.09, 3.05, 8), 0x3a3d40, 0, 1.52, -0.6),
    part(new THREE.BoxGeometry(0.06, 0.06, 0.6), 0x3a3d40, 0, 3.05, -0.3),
    part(new THREE.BoxGeometry(1.8, 1.05, 0.04), 0xf4f4f2, 0, 3.4, 0),
    part(new THREE.TorusGeometry(0.23, 0.02, 4, 16).rotateX(Math.PI / 2), 0xd2522a, 0, 3.05, 0.27)
  ];
}
function swingParts() {
  const frame = 0x2f6a8f, parts = [];
  for (const x of [-1.6, 1.6]) {
    parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6).rotateX(0.35), frame, x, 1.22, 0.42));
    parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6).rotateX(-0.35), frame, x, 1.22, -0.42));
  }
  parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 3.3, 6).rotateZ(Math.PI / 2), frame, 0, 2.42, 0));
  for (const x of [-0.75, 0.75]) {
    for (const s of [-0.22, 0.22]) parts.push(part(new THREE.CylinderGeometry(0.01, 0.01, 1.85, 4), 0x8a8f93, x + s, 1.48, 0));
    parts.push(part(new THREE.BoxGeometry(0.5, 0.04, 0.22), 0x222222, x, 0.55, 0));
  }
  return parts;
}
function slideParts() {
  const parts = [part(new THREE.BoxGeometry(1.0, 0.08, 1.0), 0xd8463a, 0, 1.5, -1.2)];
  for (const x of [-0.45, 0.45]) for (const z of [-1.65, -0.75]) parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6), 0x2f6a8f, x, 0.75, z));
  // Ladder up the back, slide down the front.
  for (const x of [-0.3, 0.3]) parts.push(part(new THREE.BoxGeometry(0.05, 1.7, 0.05).rotateX(-0.25), 0x2f6a8f, x, 0.8, -1.95));
  const chute = new THREE.BoxGeometry(0.6, 0.06, 2.6).rotateX(-0.55);
  parts.push(part(chute, 0xf0c21c, 0, 0.82, 0.25));
  return parts;
}
function climberParts() {
  const parts = [];
  for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) parts.push(part(new THREE.CylinderGeometry(0.035, 0.035, 2, 6), 0x3f8f4a, x, 1, z));
  for (const y of [0.7, 1.4, 2]) {
    for (const z of [-1, 0, 1]) parts.push(part(new THREE.CylinderGeometry(0.03, 0.03, 2, 6).rotateZ(Math.PI / 2), 0xe0a020, 0, y, z));
    for (const x of [-1, 1]) parts.push(part(new THREE.CylinderGeometry(0.03, 0.03, 2, 6).rotateX(Math.PI / 2), 0xe0a020, x, y, 0));
  }
  return parts;
}

const STONE = 0xb8b2a4, BRONZE = 0x5b4a33, DARK_STONE = 0x6f6c66;
// An artwork, statue, memorial or cross, by its kind; returns parts and the footprint radius.
function monumentParts(kind, seed) {
  const k = (kind || '').toLowerCase();
  if (k === 'statue' || k === 'bust') {
    const bust = k === 'bust';
    return { radius: 0.9, height: bust ? 2.4 : 4.2, parts: [
      part(new THREE.BoxGeometry(1.3, 0.3, 1.3), DARK_STONE, 0, 0.15, 0),
      part(new THREE.BoxGeometry(0.95, bust ? 1.4 : 1.8, 0.95), STONE, 0, bust ? 1.0 : 1.2, 0),
      ...(bust
        ? [part(new THREE.SphereGeometry(0.28, 10, 8), BRONZE, 0, 2.05, 0), part(new THREE.CylinderGeometry(0.22, 0.32, 0.4, 8), BRONZE, 0, 1.78, 0)]
        : [part(new THREE.CylinderGeometry(0.2, 0.26, 1.35, 8), BRONZE, 0, 2.8, 0), part(new THREE.SphereGeometry(0.17, 10, 8), BRONZE, 0, 3.65, 0),
          part(new THREE.CylinderGeometry(0.07, 0.07, 0.9, 6).rotateZ(0.5), BRONZE, 0.32, 3.0, 0)])
    ] };
  }
  if (k === 'wayside_cross' || k === 'cross') {
    return { radius: 0.5, height: 3, parts: [
      part(new THREE.BoxGeometry(0.8, 0.5, 0.8), STONE, 0, 0.25, 0),
      part(new THREE.BoxGeometry(0.18, 2.4, 0.18), STONE, 0, 1.7, 0),
      part(new THREE.BoxGeometry(0.9, 0.16, 0.16), STONE, 0, 2.3, 0)
    ] };
  }
  if (k === 'milestone' || k === 'boundary_stone') {
    return { radius: 0.3, height: 0.8, parts: [part(new THREE.BoxGeometry(0.35, 0.8, 0.25), STONE, 0, 0.4, 0)] };
  }
  if (k === 'mural' || k === 'graffiti' || k === 'azulejo' || k === 'mosaic' || k === 'tilework' || k === 'relief' || k === 'plaque' || k === 'painting') {
    return null; // Wall art: nothing free-standing to build.
  }
  if (k === 'monument' || k === 'obelisk' || k === 'war_memorial' || k === 'memorial' || k === 'stele' || k === 'stone') {
    return { radius: 1.1, height: 4.5, parts: [
      part(new THREE.BoxGeometry(1.8, 0.35, 1.8), DARK_STONE, 0, 0.17, 0),
      part(new THREE.BoxGeometry(1.2, 0.6, 1.2), STONE, 0, 0.65, 0),
      part(new THREE.CylinderGeometry(0.25, 0.45, 3.4, 4).rotateY(Math.PI / 4), STONE, 0, 2.65, 0)
    ] };
  }
  // A sculpture: an abstract bronze or painted-steel form on a low plinth, its shape from the seed.
  const tall = 1.8 + (seed % 7) * 0.3;
  const hue = [BRONZE, 0x9a3a2a, 0x2e5d7a, 0xc8a24a, 0x707a80][seed % 5];
  return { radius: 0.9, height: tall + 0.4, parts: [
    part(new THREE.BoxGeometry(1.4, 0.4, 1.4), STONE, 0, 0.2, 0),
    part(new THREE.TorusKnotGeometry(0.35, 0.11, 48, 6, 2 + (seed % 3), 3), hue, 0, 0.4 + tall * 0.55, 0),
    part(new THREE.CylinderGeometry(0.06, 0.08, tall * 0.4, 6), hue, 0, 0.4 + tall * 0.2, 0)
  ] };
}
function drinkingFountainParts() {
  return [
    part(new THREE.CylinderGeometry(0.17, 0.2, 0.95, 10), 0x8d9396, 0, 0.47, 0),
    part(new THREE.CylinderGeometry(0.22, 0.17, 0.08, 10), 0x6d7376, 0, 0.98, 0),
    part(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 6).rotateX(0.9), 0xc8ccce, 0, 1.06, 0.06)
  ];
}

// The pitch surface and its lines: two triangles for the surface, thin quads for the lines.
const PITCH_SURFACE = { grass: 0x3f7f3a, artificial_turf: 0x3a8a48, asphalt: 0x3d4a5a, concrete: 0x8a8e90, clay: 0xa8573a, tartan: 0x9c3c32, default: 0x2f6f8a };

// options: city (city-geodata.js CITY), groundHeight, ok(x, z, r) free ground, lotBays (planLotSpots().bays).
function buildCityFeatures(scene, { city, groundHeight, ok, lotBays = [] }) {
  const solid = [];
  const flat = []; // Surfaces and paint, lying on the ground.
  const colliders = [];
  const counts = { pitches: 0, playgrounds: 0, monuments: 0, drinkingFountains: 0, bays: lotBays.length };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const placeParts = (parts, x, z, heading, target = solid) => {
    q.setFromAxisAngle(up, heading);
    m.compose(v.set(x, groundHeight(x, z), z), q, one);
    for (const g of parts) target.push(g.applyMatrix4(m));
  };
  const addCollider = (x, z, r, height) => {
    const y = groundHeight(x, z);
    const outer = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => ({ x: x + a, z: z + b }));
    colliders.push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, minY: y, maxY: y + height, polygon: { outer, holes: [] } });
  };
  // A flat quad on the ground: centre, half extents along (ux, uz) and across, `lift` above it.
  const groundQuad = (cx, cz, ux, uz, hu, hv, lift, hex) => {
    const vx = -uz, vz = ux;
    const corners = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]].map(([a, b]) => [cx + ux * a + vx * b, cz + uz * a + vz * b]);
    const g = new THREE.BufferGeometry();
    const pos = [];
    for (const k of [0, 2, 1, 0, 3, 2]) { const [x, z] = corners[k]; pos.push(x, groundHeight(x, z) + lift, z); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    flat.push(coloured(g, hex));
  };

  // Pitches: the surface, the boundary and halfway lines, and goals or hoops at the ends.
  for (const pitch of city.pitches || []) {
    const f = ringFrame(pitch.points);
    if (f.length < 8 || f.width < 5) continue;
    const surface = PITCH_SURFACE[pitch.surface] ?? (pitch.sport === 'soccer' ? PITCH_SURFACE.artificial_turf : PITCH_SURFACE.default);
    const hu = f.length / 2 - 0.3, hv = f.width / 2 - 0.3;
    groundQuad(f.cx, f.cz, f.ux, f.uz, hu, hv, 0.09, surface);
    const line = (cx, cz, ux, uz, a, b) => groundQuad(cx, cz, ux, uz, a, b, 0.1, 0xf2f2ee);
    const inset = 1;
    line(f.cx + f.vx * (hv - inset), f.cz + f.vz * (hv - inset), f.ux, f.uz, hu - inset, 0.05);
    line(f.cx - f.vx * (hv - inset), f.cz - f.vz * (hv - inset), f.ux, f.uz, hu - inset, 0.05);
    line(f.cx + f.ux * (hu - inset), f.cz + f.uz * (hu - inset), f.vx, f.vz, hv - inset, 0.05);
    line(f.cx - f.ux * (hu - inset), f.cz - f.uz * (hu - inset), f.vx, f.vz, hv - inset, 0.05);
    line(f.cx, f.cz, f.vx, f.vz, hv - inset, 0.05);
    const sport = pitch.sport || '';
    for (const s of [1, -1]) {
      const ex = f.cx + f.ux * s * (hu - inset), ez = f.cz + f.uz * s * (hu - inset);
      const facing = Math.atan2(-f.ux * s, -f.uz * s);
      if (/basketball/.test(sport)) placeParts(hoopParts(), ex - f.ux * s * 1.2, ez - f.uz * s * 1.2, facing);
      else if (/soccer|futsal|football|handball|multi/.test(sport) || !sport) {
        const big = f.length > 60;
        placeParts(goalParts(big ? 7.3 : 3, big ? 2.44 : 2), ex, ez, facing);
      }
    }
    counts.pitches++;
  }

  // Playgrounds: swings, a slide and a climbing frame spread over the area (or round the point).
  for (const playground of city.playgrounds || []) {
    const pts = playground.points;
    const f = pts.length >= 3 ? ringFrame(pts) : { cx: pts[0][0], cz: pts[0][1], ux: 1, uz: 0, vx: 0, vz: 1, length: 12, width: 10 };
    const heading = Math.atan2(f.ux, f.uz);
    const pieces = [[swingParts, 2.0, 2.6, 0], [slideParts, 1.4, 2.2, 1], [climberParts, 1.3, 2.1, 2]];
    let placed = 0;
    for (const [shape, r, height, slot] of pieces) {
      const along = (slot - 1) * Math.min(5, f.length / 3.5);
      const x = f.cx + f.ux * along, z = f.cz + f.uz * along;
      if (!ok(x, z, r)) continue;
      placeParts(shape(), x, z, heading);
      addCollider(x, z, r * 0.7, height);
      placed++;
    }
    if (placed) counts.playgrounds++;
  }

  // Artworks, statues, memorials, crosses and milestones.
  for (const [x, z, , kind] of city.artworks || []) {
    const seed = Math.abs(Math.round(x * 7 + z * 13));
    const shape = monumentParts(kind, seed);
    if (!shape || !ok(x, z, Math.min(shape.radius, 0.6))) continue;
    placeParts(shape.parts, x, z, (seed % 628) / 100);
    addCollider(x, z, shape.radius * 0.75, shape.height);
    counts.monuments++;
  }

  // Drinking fountains.
  for (const [x, z] of city.drinkingWater || []) {
    if (!ok(x, z, 0.25)) continue;
    placeParts(drinkingFountainParts(), x, z, 0);
    addCollider(x, z, 0.2, 1.05);
    counts.drinkingFountains++;
  }

  // Car park bays: a white line down each side of every bay.
  for (const [x, z, heading] of lotBays) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = fz, rz = -fx;
    for (const s of [-1, 1]) {
      groundQuad(x + rx * s * LOT.bayWidth / 2, z + rz * s * LOT.bayWidth / 2, fx, fz, LOT.bayDepth / 2 - 0.2, LOT.line / 2, 0.085, 0xe4e2da);
    }
  }

  const group = new THREE.Group();
  group.name = 'CityFeatures';
  if (solid.length) {
    const mesh = new THREE.Mesh(mergeGeometries(solid), new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'CityFeatureObjects';
    group.add(mesh);
  }
  if (flat.length) {
    const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -3;
    material.polygonOffsetUnits = -3;
    const mesh = new THREE.Mesh(mergeGeometries(flat), material);
    mesh.receiveShadow = true;
    mesh.name = 'CityFeatureSurfaces';
    group.add(mesh);
  }
  scene.add(group);
  group.updateMatrixWorld(true);
  console.info(`[features] ${counts.pitches} pitches, ${counts.playgrounds} playgrounds, ${counts.monuments} artworks and memorials, ${counts.drinkingFountains} drinking fountains, ${counts.bays} car park bays`);
  return { group, colliders, counts };
}

export { buildCityFeatures, planLotSpots, ringFrame, monumentParts, LOT };
