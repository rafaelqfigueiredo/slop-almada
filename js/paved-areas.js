import * as THREE from 'three/webgpu';
// Draped on the bare terrain: pavements never rise inside a paved square (sidewalks.js).
import { TERRAIN_GRID, terrainHeight as groundHeight } from './terrain.js';

const AREA_HEIGHT = 0.07;
const SEAM_PROBE = 0.1;
const MAX_EDGE = 2.5;
const NORMAL_STEP = 1.5;
const EDGE_PIECE = 1;
const EDGE_RANGE = 3;
const EDGE_BUCKET = 8;

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function subdivide(triangle, out) {
  const edges = [0, 1, 2].map((i) => {
    const a = triangle[i], b = triangle[(i + 1) % 3];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  const longest = edges.indexOf(Math.max(...edges));
  if (edges[longest] <= MAX_EDGE) {
    out.push(triangle);
    return;
  }
  const a = triangle[longest], b = triangle[(longest + 1) % 3], c = triangle[(longest + 2) % 3];
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  subdivide([a, mid, c], out);
  subdivide([mid, b, c], out);
}

function facingUp([a, b, c]) {
  return (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
}

const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function clipToTriangle(subject, clip) {
  const sign = cross2(clip[0], clip[1], clip[2]) >= 0 ? 1 : -1;
  let polygon = subject;
  for (let e = 0; e < 3 && polygon.length; e++) {
    const a = clip[e], b = clip[(e + 1) % 3];
    const side = (p) => sign * cross2(a, b, p);
    const next = [];
    for (let i = 0; i < polygon.length; i++) {
      const current = polygon[i], previous = polygon[(i + polygon.length - 1) % polygon.length];
      const sc = side(current), sp = side(previous);
      if ((sc >= 0) !== (sp >= 0)) {
        const t = sp / (sp - sc);
        next.push([previous[0] + (current[0] - previous[0]) * t, previous[1] + (current[1] - previous[1]) * t]);
      }
      if (sc >= 0) next.push(current);
    }
    polygon = next;
  }
  return polygon;
}

function terrainTrianglesUnder(triangle) {
  const { cols, rows, step, minX, minZ } = TERRAIN_GRID;
  const xs = triangle.map((p) => p[0]), zs = triangle.map((p) => p[1]);
  const c0 = Math.max(0, Math.floor((Math.min(...xs) - minX) / step)), c1 = Math.min(cols - 2, Math.floor((Math.max(...xs) - minX) / step));
  const r0 = Math.max(0, Math.floor((Math.min(...zs) - minZ) / step)), r1 = Math.min(rows - 2, Math.floor((Math.max(...zs) - minZ) / step));
  const cells = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const x = minX + c * step, z = minZ + r * step;
      cells.push([[x, z], [x + step, z], [x, z + step]], [[x + step, z + step], [x, z + step], [x + step, z]]);
    }
  }
  return cells;
}

// fine: subdivide to MAX_EDGE for the paving patterns; otherwise just clipped to the terrain grid,
// which drapes the area exactly.
function pavedAreaTriangles(points, { fine = true } = {}) {
  const contour = points.map(([x, z]) => new THREE.Vector2(x, z));
  const triangles = [];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const triangle = [points[i], points[j], points[k]];
    const upward = facingUp(triangle) ? triangle : [triangle[0], triangle[2], triangle[1]];
    for (const cell of terrainTrianglesUnder(upward)) {
      const piece = clipToTriangle(upward, cell);
      for (let v = 1; v < piece.length - 1; v++) {
        const fan = [piece[0], piece[v], piece[v + 1]];
        if (Math.abs(cross2(...fan)) > 1e-6) { if (fine) subdivide(fan, triangles); else triangles.push(fan); }
      }
    }
  }
  return triangles;
}

function outerBoundary(areas) {
  const groups = new Map();
  for (const area of areas) {
    if (!groups.has(area.paving)) groups.set(area.paving, []);
    groups.get(area.paving).push(area);
  }
  const boundaries = new Map();
  for (const [paving, group] of groups) {
    const buckets = new Map();
    for (const area of group) {
      const ring = area.points;
      for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
        const length = Math.hypot(bx - ax, bz - az);
        const pieces = Math.max(1, Math.ceil(length / EDGE_PIECE));
        for (let k = 0; k < pieces; k++) {
          const t0 = k / pieces, t1 = (k + 1) / pieces, tm = (t0 + t1) / 2;
          const mx = ax + (bx - ax) * tm, mz = az + (bz - az) * tm;
          const nx = -(bz - az) / (length || 1), nz = (bx - ax) / (length || 1);
          const covered = (x, z) => group.some((other) => pointInRing(x, z, other.points));
          if (covered(mx + nx * SEAM_PROBE, mz + nz * SEAM_PROBE) && covered(mx - nx * SEAM_PROBE, mz - nz * SEAM_PROBE)) continue;
          const piece = [ax + (bx - ax) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, az + (bz - az) * t1];
          const key = `${Math.floor(mx / EDGE_BUCKET)},${Math.floor(mz / EDGE_BUCKET)}`;
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push(piece);
        }
      }
    }
    boundaries.set(paving, buckets);
  }
  return boundaries;
}

function distanceToBoundary(x, z, buckets) {
  let best = EDGE_RANGE;
  const bx = Math.floor(x / EDGE_BUCKET), bz = Math.floor(z / EDGE_BUCKET);
  for (let i = bx - 1; i <= bx + 1; i++) {
    for (let j = bz - 1; j <= bz + 1; j++) {
      for (const [ax, az, cx, cz] of buckets.get(`${i},${j}`) || []) {
        const dx = cx - ax, dz = cz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
      }
    }
  }
  return best;
}

function pavedAreaGeometry(areas) {
  const positions = [], normals = [], edges = [];
  const boundaries = outerBoundary(areas);
  for (const area of areas) {
    const buckets = boundaries.get(area.paving);
    for (const triangle of pavedAreaTriangles(area.points)) {
      triangle.forEach(([x, z]) => {
        positions.push(x, groundHeight(x, z) + AREA_HEIGHT, z);
        const gx = (groundHeight(x + NORMAL_STEP, z) - groundHeight(x - NORMAL_STEP, z)) / (2 * NORMAL_STEP);
        const gz = (groundHeight(x, z + NORMAL_STEP) - groundHeight(x, z - NORMAL_STEP)) / (2 * NORMAL_STEP);
        const length = Math.hypot(gx, 1, gz);
        normals.push(-gx / length, 1 / length, -gz / length);
        edges.push(distanceToBoundary(x, z, buckets));
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('edge', new THREE.Float32BufferAttribute(edges, 1));
  return geometry;
}

const insidePavedArea = (areas, x, z) => areas.some((area) => pointInRing(x, z, area.points));

const STREET_PIECE = 2;

function outsidePavedAreas(street, areas) {
  const pieces = [];
  let run = [];
  const flush = () => {
    if (run.length >= 2) pieces.push({ ...street, points: run });
    run = [];
  };
  for (let i = 0; i < street.points.length - 1; i++) {
    const [ax, az] = street.points[i], [bx, bz] = street.points[i + 1];
    const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STREET_PIECE));
    for (let k = 0; k < count; k++) {
      const t0 = k / count, t1 = (k + 1) / count, tm = (t0 + t1) / 2;
      if (insidePavedArea(areas, ax + (bx - ax) * tm, az + (bz - az) * tm)) {
        flush();
        continue;
      }
      if (!run.length) run.push([ax + (bx - ax) * t0, az + (bz - az) * t0]);
      run.push([ax + (bx - ax) * t1, az + (bz - az) * t1]);
    }
  }
  flush();
  return pieces;
}

export { pavedAreaGeometry, pavedAreaTriangles, outsidePavedAreas, insidePavedArea };
