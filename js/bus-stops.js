import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createAtlas, fitText } from './city-signs.js';

// The bus stops OpenStreetMap maps, each at its kerb: a glass shelter with a bench where the
// pavement is wide enough, otherwise the pole alone, and on the pole the stop's own name (from
// OSM; a stop without a name gets the bus sign only). Nothing is branded.

const SHELTER = { length: 3.6, depth: 1.3, height: 2.4 };
const DEDUPE = 9; // Stops this close (a stop node and its platform) are one stop.

// stops: [[x, z, name]]. roads: SIDEWALKS.roads ({ street, half, walk }). ok(x, z, r): free ground.
// Returns [{ x, z, heading, name, shelter }]: (x, z) the stop's kerb point, heading the way the
// shelter faces (toward the road).
function planBusStops(stops, roads, ok) {
  const planned = [];
  const nearestRoad = (x, z) => {
    let best = null, bestDistance = 20;
    for (const { street, half, walk } of roads) {
      const pts = street.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
        if (Math.min(ax, bx) > x + 30 || Math.max(ax, bx) < x - 30 || Math.min(az, bz) > z + 30 || Math.max(az, bz) < z - 30) continue;
        const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz;
        if (lengthSq < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
        const px = ax + dx * t, pz = az + dz * t;
        const d = Math.max(0, Math.hypot(px - x, pz - z) - half);
        if (d < bestDistance) { bestDistance = d; const l = Math.sqrt(lengthSq); best = { px, pz, tx: dx / l, tz: dz / l, half, walk }; }
      }
    }
    return best;
  };
  for (const [x, z, name] of stops) {
    const twin = planned.find((p) => Math.hypot(p.sx - x, p.sz - z) < DEDUPE);
    if (twin) { if (!twin.name && name) twin.name = name; continue; }
    const road = nearestRoad(x, z);
    if (!road) continue;
    const side = (x - road.px) * -road.tz + (z - road.pz) * road.tx >= 0 ? 1 : -1;
    const nx = -road.tz * side, nz = road.tx * side; // From the road out to the pavement.
    const heading = Math.atan2(-nx, -nz);
    let placed = null;
    for (const shift of [0, 2.5, -2.5, 5, -5, 8, -8]) {
      const kx = road.px + road.tx * shift, kz = road.pz + road.tz * shift;
      // The shelter: its front 0.6 m back from the kerb.
      const out = road.half + 0.6 + SHELTER.depth / 2;
      const cx = kx + nx * out, cz = kz + nz * out;
      const corners = [-1, 0, 1].flatMap((a) => [-1, 1].map((b) => [cx + road.tx * a * SHELTER.length / 2 + nx * b * SHELTER.depth / 2, cz + road.tz * a * SHELTER.length / 2 + nz * b * SHELTER.depth / 2]));
      if (corners.every(([px, pz]) => ok(px, pz, 0.15))) { placed = { x: cx, z: cz, shelter: true }; break; }
      const px = kx + nx * (road.half + 0.45), pz = kz + nz * (road.half + 0.45);
      if (!placed && ok(px, pz, 0.15)) placed = { x: px, z: pz, shelter: false };
    }
    if (!placed) continue;
    planned.push({ ...placed, heading, tx: road.tx, tz: road.tz, name: name || '', sx: x, sz: z });
  }
  return planned;
}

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

// Shelter in its own frame: facing +z (the road), centred on the origin.
function shelterParts() {
  const { length: L, depth: D, height: H } = SHELTER;
  const frame = 0x3c4145, parts = [];
  for (const x of [-L / 2 + 0.05, L / 2 - 0.05]) for (const z of [-D / 2 + 0.05]) parts.push(part(new THREE.BoxGeometry(0.08, H, 0.08), frame, x, H / 2, z));
  for (const x of [-L / 2 + 0.05, L / 2 - 0.05]) parts.push(part(new THREE.BoxGeometry(0.06, H, 0.06), frame, x, H / 2, D / 2 - 0.1));
  parts.push(part(new THREE.BoxGeometry(L + 0.2, 0.1, D + 0.25), 0x50565b, 0, H + 0.05, 0.05));
  parts.push(part(new THREE.BoxGeometry(L - 0.6, 0.06, 0.4), 0x8a9095, 0, 0.48, -D / 2 + 0.3));
  for (const x of [-L / 2 + 0.5, L / 2 - 0.5]) parts.push(part(new THREE.BoxGeometry(0.06, 0.48, 0.3), frame, x, 0.24, -D / 2 + 0.3));
  // A timetable/map panel at one end.
  parts.push(part(new THREE.BoxGeometry(0.06, 1.6, 1.0), 0xd9dcde, L / 2 - 0.08, 1.2, 0));
  return parts;
}
function shelterGlass() {
  const { length: L, depth: D, height: H } = SHELTER;
  return [
    new THREE.BoxGeometry(L - 0.1, H - 0.25, 0.02).translate(0, H / 2 + 0.05, -D / 2 + 0.05),
    new THREE.BoxGeometry(0.02, H - 0.25, D - 0.3).translate(-L / 2 + 0.05, H / 2 + 0.05, -0.05)
  ];
}
function poleParts() {
  return [
    part(new THREE.CylinderGeometry(0.04, 0.04, 2.9, 8), 0x9aa0a4, 0, 1.45, 0),
    part(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 20).rotateX(Math.PI / 2), 0xf0f0f0, 0, 2.75, 0)
  ];
}

function drawStopName(ctx, text, w, h) {
  ctx.fillStyle = '#1d2b44';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (text === '\u0001') {
    // The bus pictogram disc, for the round sign.
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1d2b44';
    ctx.font = `800 ${Math.round(h * 0.5)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText('BUS', w / 2, h / 2 + 2);
    return;
  }
  const px = fitText(ctx, text, w - 16, 24, 700);
  ctx.font = `700 ${px}px "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText(text, w / 2, h / 2 + 1);
}

function buildBusStops(scene, plan, { groundHeight }) {
  const solid = [], glass = [];
  const names = createAtlas({ w: 256, h: 48 }, 8, 32, drawStopName);
  const label = { positions: [], uvs: [], indices: [] };
  const colliders = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const quad = (uv, cx, cy, cz, rx, rz, nx, nz, w, h) => {
    const base = label.positions.length / 3;
    const ox = nx * 0.005, oz = nz * 0.005;
    label.positions.push(cx - rx * w / 2 + ox, cy - h / 2, cz - rz * w / 2 + oz, cx + rx * w / 2 + ox, cy - h / 2, cz + rz * w / 2 + oz,
      cx + rx * w / 2 + ox, cy + h / 2, cz + rz * w / 2 + oz, cx - rx * w / 2 + ox, cy + h / 2, cz - rz * w / 2 + oz);
    const [u0, v0, u1, v1] = uv;
    label.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    label.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const stop of plan) {
    const y = groundHeight(stop.x, stop.z);
    q.setFromAxisAngle(up, stop.heading);
    // The pole stands at the kerb end of the shelter, or alone.
    const fx = Math.sin(stop.heading), fz = Math.cos(stop.heading); // Toward the road.
    const rx = fz, rz = -fx; // The shelter's +x; also the reader's right, facing it from the road.
    let poleX = stop.x, poleZ = stop.z;
    if (stop.shelter) {
      m.compose(v.set(stop.x, y, stop.z), q, one);
      for (const g of shelterParts()) solid.push(g.applyMatrix4(m));
      for (const g of shelterGlass()) glass.push(g.applyMatrix4(m));
      poleX = stop.x - rx * (SHELTER.length / 2 + 0.5) + fx * (SHELTER.depth / 2);
      poleZ = stop.z - rz * (SHELTER.length / 2 + 0.5) + fz * (SHELTER.depth / 2);
      const hl = SHELTER.length / 2, hd = SHELTER.depth / 2;
      const outer = [[-hl, -hd], [hl, -hd], [hl, hd], [-hl, hd]].map(([a, b]) => ({ x: stop.x + rx * a + fx * b, z: stop.z + rz * a + fz * b }));
      colliders.push({ minX: Math.min(...outer.map((p) => p.x)), maxX: Math.max(...outer.map((p) => p.x)), minZ: Math.min(...outer.map((p) => p.z)), maxZ: Math.max(...outer.map((p) => p.z)), minY: y, maxY: y + SHELTER.height + 0.1, polygon: { outer, holes: [] } });
      // The name on the shelter's roof edge, facing the road.
      if (stop.name) {
        const uv = names.uv(stop.name);
        if (uv) quad(uv, stop.x + fx * (SHELTER.depth / 2 + 0.19), y + SHELTER.height + 0.05, stop.z + fz * (SHELTER.depth / 2 + 0.19), rx, rz, fx, fz, 2.2, 0.3);
      }
    }
    const py = groundHeight(poleX, poleZ);
    m.compose(v.set(poleX, py, poleZ), q, one);
    for (const g of poleParts()) solid.push(g.applyMatrix4(m));
    // The round sign faces along the road, both ways; the name panel below it.
    const pictogram = names.uv('\u0001');
    for (const s of [1, -1]) {
      const nx = stop.tx * s, nz = stop.tz * s;
      quad(pictogram, poleX + nx * 0.02, py + 2.75, poleZ + nz * 0.02, nz, -nx, nx, nz, 0.4, 0.4);
      if (stop.name) {
        const uv = names.uv(stop.name);
        if (uv) quad(uv, poleX + nx * 0.02, py + 2.38, poleZ + nz * 0.02, nz, -nx, nx, nz, 1.0, 0.19);
      }
    }
  }

  const group = new THREE.Group();
  group.name = 'BusStops';
  if (solid.length) {
    const mesh = new THREE.Mesh(mergeGeometries(solid), new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'BusStopFrames';
    group.add(mesh);
  }
  if (glass.length) {
    const mesh = new THREE.Mesh(mergeGeometries(glass), new THREE.MeshStandardNodeMaterial({ color: 0xbfd6dc, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
    mesh.name = 'BusStopGlass';
    group.add(mesh);
  }
  if (label.indices.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(label.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(label.uvs, 2));
    geometry.setIndex(label.indices);
    geometry.computeVertexNormals();
    const texture = names.texture();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardNodeMaterial({ map: texture, roughness: 0.4, side: THREE.DoubleSide }));
    mesh.name = 'BusStopSigns';
    group.add(mesh);
  }
  scene.add(group);
  group.updateMatrixWorld(true);
  const shelters = plan.filter((s) => s.shelter).length;
  console.info(`[bus] ${plan.length} bus stops, ${shelters} with shelters, ${plan.filter((s) => s.name).length} named`);
  return { group, colliders, stops: plan };
}

export { planBusStops, buildBusStops, SHELTER };
