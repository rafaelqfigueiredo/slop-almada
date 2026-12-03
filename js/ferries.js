import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Ferries on the routes OpenStreetMap maps (route=ferry: Cacilhas to Cais do Sodré). The world ends
// mid-river, so each ferry sails the stretch inside it: in from the edge, alongside at the
// terminal for a while, and back out, where the next crossing begins. A generic white catamaran,
// unbranded.

const SPEED = 7; // m/s, about 14 knots
const DWELL = 45; // Seconds alongside.
const BERTH_BACK = 24; // Metres short of the mapped end: the ferry's bow at the pier.
const EDGE_MARGIN = 40;
const FERRIES_PER_ROUTE = 2;

// The part of the route inside `bounds`, from the edge to the terminal end (the end inside).
function clipRoute(points, bounds) {
  const inside = ([x, z]) => x > bounds.minX + EDGE_MARGIN && x < bounds.maxX - EDGE_MARGIN && z > bounds.minZ + EDGE_MARGIN && z < bounds.maxZ - EDGE_MARGIN;
  let pts = points.slice();
  if (!inside(pts[pts.length - 1]) && inside(pts[0])) pts = pts.reverse();
  if (!inside(pts[pts.length - 1])) return null;
  // Walk back from the terminal until the route leaves the world; cut it at the edge.
  const out = [pts[pts.length - 1]];
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i + 1], b = pts[i];
    if (inside(b)) { out.unshift(b); continue; }
    let lo = 0, hi = 1;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (inside([a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid])) lo = mid; else hi = mid;
    }
    out.unshift([a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo]);
    break;
  }
  // Stop short of the pier.
  const [ex, ez] = out[out.length - 1], [px, pz] = out[out.length - 2];
  const l = Math.hypot(ex - px, ez - pz);
  if (l > BERTH_BACK + 5) out[out.length - 1] = [ex - (ex - px) / l * BERTH_BACK, ez - (ez - pz) / l * BERTH_BACK];
  return out;
}

// A path's length and its point and heading at distance d.
function pathOf(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = lengths[lengths.length - 1];
  const at = (d) => {
    d = Math.max(0, Math.min(total, d));
    let i = 1;
    while (i < points.length - 1 && lengths[i] < d) i++;
    const [ax, az] = points[i - 1], [bx, bz] = points[i];
    const t = (d - lengths[i - 1]) / ((lengths[i] - lengths[i - 1]) || 1);
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, heading: Math.atan2(bx - ax, bz - az) };
  };
  return { total, at };
}

// Where a ferry is `t` seconds into its cycle: sailing in, alongside, sailing out (stern first is
// not how ferries go: it turns, so the heading flips for the way back).
function ferryState(path, t) {
  const leg = path.total / SPEED, cycle = 2 * leg + DWELL;
  const u = ((t % cycle) + cycle) % cycle;
  if (u < leg) { const p = path.at(u * SPEED); return { ...p, moving: true }; }
  if (u < leg + DWELL) { const p = path.at(path.total); return { ...p, moving: false }; }
  const p = path.at(path.total - (u - leg - DWELL) * SPEED);
  return { ...p, heading: p.heading + Math.PI, moving: true };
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

function ferryGeometry() {
  const white = 0xf1f1ee, band = 0x24518a, glass = 0x1d2a33, dark = 0x2f3336;
  const parts = [];
  for (const x of [-3.6, 3.6]) {
    const hull = new THREE.CylinderGeometry(1.4, 1.4, 38, 10, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI);
    parts.push(part(hull, white, x, 0.8, 0));
    parts.push(part(new THREE.ConeGeometry(1.4, 4, 10, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI), white, x, 0.8, 21));
  }
  parts.push(part(new THREE.BoxGeometry(10.4, 0.9, 40), white, 0, 2.3, 0.5));
  parts.push(part(new THREE.BoxGeometry(10.5, 0.35, 40.1), band, 0, 2.0, 0.5));
  parts.push(part(new THREE.BoxGeometry(9.4, 2.6, 30), white, 0, 4.05, -1));
  parts.push(part(new THREE.BoxGeometry(9.5, 1.2, 29), glass, 0, 4.2, -1));
  parts.push(part(new THREE.BoxGeometry(7, 2.2, 12), white, 0, 6.45, 2));
  parts.push(part(new THREE.BoxGeometry(7.1, 0.9, 11), glass, 0, 6.6, 2));
  parts.push(part(new THREE.BoxGeometry(7.4, 0.15, 12.4), dark, 0, 7.6, 2));
  parts.push(part(new THREE.CylinderGeometry(0.08, 0.08, 4, 6), dark, 0, 9.5, 3));
  for (const x of [-4.7, 4.7]) parts.push(part(new THREE.BoxGeometry(0.06, 0.9, 38), 0xb8bec2, x, 3.2, 0.5));
  return mergeGeometries(parts);
}

function createFerries(scene, routes, { bounds, waterLevel = 0 }) {
  const ferries = [];
  const geometry = ferryGeometry();
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.1 });
  const group = new THREE.Group();
  group.name = 'Ferries';
  for (const route of routes) {
    const clipped = clipRoute(route.points, bounds);
    if (!clipped || clipped.length < 2) continue;
    const path = pathOf(clipped);
    const cycle = 2 * path.total / SPEED + DWELL;
    for (let k = 0; k < FERRIES_PER_ROUTE; k++) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `Ferry-${route.name}`;
      mesh.castShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      ferries.push({ mesh, path, offset: (k * cycle) / FERRIES_PER_ROUTE, name: route.name });
    }
  }
  scene.add(group);
  let clock = 0;
  const up = new THREE.Vector3(0, 1, 0);
  function update(dt) {
    clock += dt;
    for (const f of ferries) {
      const s = ferryState(f.path, clock + f.offset);
      const bob = Math.sin((clock + f.offset) * 0.7) * 0.12;
      f.mesh.position.set(s.x, waterLevel - 0.6 + bob, s.z);
      f.mesh.quaternion.setFromAxisAngle(up, s.heading);
      f.mesh.updateMatrix();
      f.mesh.updateMatrixWorld();
      f.state = s;
    }
  }
  update(0);
  console.info(`[ferries] ${ferries.length} ferries on ${routes.length} route(s)`);
  return { group, ferries, update };
}

export { createFerries, clipRoute, pathOf, ferryState, SPEED, DWELL };
