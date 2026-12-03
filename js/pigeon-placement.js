import { polygonContains } from './building-collision.js';
import { prand } from './random.js';

const GRID_STEP = 10;
const INDEX_CELL = 40;
const MAX_CLEARANCE = 16;
const MIN_PERCH_CLEARANCE = 3.5;
const MIN_FLOCK_CLEARANCE = 5;
const FLOCK_SEPARATION = 26;
const MAX_FLOCKS = 170;
const DENSITY_CAP = 14;
const STREET_REACH = 14;
const SHORE_REACH = 36;
const SEGMENT_STEP = 1;

function ringDistance(ring, x, z, best) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i], dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
  }
  return best;
}

function createClearanceField(colliders) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const collider of colliders) {
    const x0 = Math.floor((collider.minX - MAX_CLEARANCE) / INDEX_CELL), x1 = Math.floor((collider.maxX + MAX_CLEARANCE) / INDEX_CELL);
    const z0 = Math.floor((collider.minZ - MAX_CLEARANCE) / INDEX_CELL), z1 = Math.floor((collider.maxZ + MAX_CLEARANCE) / INDEX_CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = key(cx, cz);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(collider);
      }
    }
  }

  function clearance(x, z) {
    const list = cells.get(key(Math.floor(x / INDEX_CELL), Math.floor(z / INDEX_CELL)));
    if (!list) return MAX_CLEARANCE;
    let best = MAX_CLEARANCE;
    for (const collider of list) {
      if (x < collider.minX - best || x > collider.maxX + best || z < collider.minZ - best || z > collider.maxZ + best) continue;
      const polygon = collider.polygon;
      if (polygonContains(polygon, x, z)) return 0;
      best = ringDistance(polygon.outer, x, z, best);
      for (const hole of polygon.holes) best = ringDistance(hole, x, z, best);
    }
    return best;
  }

  const density = (x, z) => (cells.get(key(Math.floor(x / INDEX_CELL), Math.floor(z / INDEX_CELL))) || []).length;

  function segmentClear(ax, az, bx, bz, margin) {
    const length = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(length / SEGMENT_STEP));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (clearance(ax + (bx - ax) * t, az + (bz - az) * t) < margin) return false;
    }
    return true;
  }

  return { clearance, density, segmentClear };
}

function createSpatialIndex(points, cell) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const point of points) {
    const k = key(Math.floor(point.x / cell), Math.floor(point.z / cell));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(point);
  }
  return {
    within(x, z, rMin, rMax) {
      const found = [];
      const c0 = Math.floor((x - rMax) / cell), c1 = Math.floor((x + rMax) / cell);
      const r0 = Math.floor((z - rMax) / cell), r1 = Math.floor((z + rMax) / cell);
      for (let cx = c0; cx <= c1; cx++) {
        for (let cz = r0; cz <= r1; cz++) {
          for (const point of cells.get(key(cx, cz)) || []) {
            const d = Math.hypot(point.x - x, point.z - z);
            if (d >= rMin && d <= rMax) found.push(point);
          }
        }
      }
      return found;
    }
  };
}

function streetCells(streets) {
  const cells = new Map();
  const mark = (x, z, pedestrian) => {
    const k = Math.round(x / GRID_STEP) * 100003 + Math.round(z / GRID_STEP);
    cells.set(k, (cells.get(k) || false) || pedestrian);
  };
  for (const street of streets) {
    const pts = street.points;
    for (let i = 0; i + 1 < pts.length; i++) {
      const length = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      const steps = Math.max(1, Math.ceil(length / (GRID_STEP / 2)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        mark(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, street.pedestrian);
      }
    }
  }
  return cells;
}

function nearWater(x, z, isWater) {
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    for (let d = 12; d <= SHORE_REACH; d += 12) if (isWater(x + Math.cos(a) * d, z + Math.sin(a) * d)) return true;
  }
  return false;
}

function standable(x, z, isWalkable, radius) {
  return isWalkable(x, z) && isWalkable(x + radius, z) && isWalkable(x - radius, z) &&
    isWalkable(x, z + radius) && isWalkable(x, z - radius);
}

/**
 * Open ground near the streets, from the street and building data: `perches` are every standable spot at least
 * MIN_PERCH_CLEARANCE m from any building, `flocks` the best of them (squares, the waterfront, pedestrian streets),
 * spread apart. Everything is derived from the inputs, so the same city gives the same flocks.
 */
function placePigeonFlocks({ streets, colliders, isWater, isWalkable }) {
  const field = createClearanceField(colliders);
  const perches = [];
  const nearStreet = streetCells(streets);
  const candidates = new Set();
  for (const k of nearStreet.keys()) {
    const cx = Math.round(k / 100003), cz = k - cx * 100003;
    const reach = Math.ceil(STREET_REACH / GRID_STEP);
    for (let dx = -reach; dx <= reach; dx++) for (let dz = -reach; dz <= reach; dz++) candidates.add((cx + dx) * 100003 + cz + dz);
  }
  for (const k of candidates) {
    const cx = Math.round(k / 100003), cz = k - cx * 100003;
    const x = cx * GRID_STEP + (prand(cx, cz, 1) - 0.5) * GRID_STEP * 0.8;
    const z = cz * GRID_STEP + (prand(cx, cz, 2) - 0.5) * GRID_STEP * 0.8;
    if (!standable(x, z, isWalkable, 2.5)) continue;
    const clearance = field.clearance(x, z);
    if (clearance < MIN_PERCH_CLEARANCE) continue;
    const pedestrian = nearStreet.get(k) === true;
    const waterfront = clearance >= MIN_FLOCK_CLEARANCE && nearWater(x, z, isWater);
    const urban = Math.min(field.density(x, z), DENSITY_CAP);
    const score = Math.min(clearance, 12) + urban * 1.2 + (waterfront ? 8 : 0) + (pedestrian ? 5 : 0) + prand(x, z, 3) * 4;
    perches.push({ x, z, clearance, score, waterfront, pedestrian });
  }
  perches.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);

  const flocks = [];
  const placed = [];
  for (const perch of perches) {
    if (flocks.length >= MAX_FLOCKS) break;
    if (perch.clearance < MIN_FLOCK_CLEARANCE) continue;
    if (placed.some((p) => Math.hypot(p.x - perch.x, p.z - perch.z) < FLOCK_SEPARATION)) continue;
    placed.push(perch);
    const size = 6 + Math.floor(prand(perch.x, perch.z, 4) * 12);
    flocks.push({ x: perch.x, z: perch.z, size, clearance: perch.clearance, seed: Math.floor(prand(perch.x, perch.z, 5) * 1e6) });
  }
  return { flocks, perches, field, perchIndex: createSpatialIndex(perches, 30) };
}

export { placePigeonFlocks, createClearanceField, createSpatialIndex, MIN_PERCH_CLEARANCE, MIN_FLOCK_CLEARANCE, FLOCK_SEPARATION };
