// Building heights and tree crowns from the DGT LiDAR surface model: the MDS-2m tiles hold the top of buildings and
// canopy, the MDT-2m tiles the bare ground, so their difference (the nDSM) is the height of what stands on it.
// Data (c) Direcao-Geral do Territorio, CC BY 4.0. Used by tools/build-osm.mjs when --surface is given.
import crypto from 'node:crypto';
import { loadMosaic, valueAt, PIXEL } from './dgt-tiles.mjs';

const MIN_CLEAN_CELLS = 5;
const ERODE_METRES = 1;
const VEGETATION_MIN_NDSM = 3;
const VEGETATION_DROP = 2;
const VEGETATION_LOWER_NEIGHBOURS = 5;
const ROOF_PERCENTILE = 0.75;
const CROWN_MIN_HEIGHT = 2.5;
const CROWN_MAX_RADIUS = 7;
const CROWN_MIN_RADIUS = 1.2;

// A ground and surface sample grid in the world frame with its lookups attached
export function surfaceGrid({ minX, minZ, step, cols, rows, ground, surface }) {
  const index = (x, z) => {
    const c = Math.floor((x - minX) / step), r = Math.floor((z - minZ) / step);
    return r < 0 || c < 0 || r >= rows || c >= cols ? -1 : r * cols + c;
  };
  return {
    minX, minZ, step, cols, rows, ground, surface,
    groundAt: (x, z) => { const i = index(x, z); return i < 0 ? NaN : ground[i]; },
    surfaceAt: (x, z) => { const i = index(x, z); return i < 0 ? NaN : surface[i]; },
    ndsm: (i) => surface[i] - ground[i]
  };
}

// Ground and surface resampled onto the world frame, one value per `step` metres (nearest 2 m LiDAR pixel)
export function buildSurfaceGrid({ tilesDir, toTm, minX, minZ, maxX, maxZ, step = PIXEL }) {
  const mdt = loadMosaic(tilesDir, 'MDT-2m');
  const mds = loadMosaic(tilesDir, 'MDS-2m');
  const cols = Math.ceil((maxX - minX) / step), rows = Math.ceil((maxZ - minZ) / step);
  const ground = new Float32Array(cols * rows), surface = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [e, n] = toTm(minX + (c + 0.5) * step, minZ + (r + 0.5) * step);
      ground[r * cols + c] = valueAt(mdt, e, n);
      surface[r * cols + c] = valueAt(mds, e, n);
    }
  }
  const digest = crypto.createHash('sha256')
    .update(Buffer.from(mdt.heights.buffer)).update(Buffer.from(mds.heights.buffer)).digest('hex');
  return { ...surfaceGrid({ minX, minZ, step, cols, rows, ground, surface }), digest, tiles: mdt.tiles + mds.tiles };
}

const distanceToSegment = (x, z, [ax, az], [bx, bz]) => {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9)));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
};

const pointInRing = (x, z, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

// A canopy cell overhanging a roof is a spike: tall, with most of its neighbourhood far below it
function isVegetationSpike(grid, i) {
  const value = grid.ndsm(i);
  if (!(value > VEGETATION_MIN_NDSM)) return false;
  const r = Math.floor(i / grid.cols), c = i % grid.cols;
  let lower = 0;
  for (const [dr, dc] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]) {
    const rr = r + dr, cc = c + dc;
    const n = rr < 0 || cc < 0 || rr >= grid.rows || cc >= grid.cols ? NaN : grid.ndsm(rr * grid.cols + cc);
    if (Number.isNaN(n) || n < value - VEGETATION_DROP) lower++;
  }
  return lower >= VEGETATION_LOWER_NEIGHBOURS;
}

/**
 * The LiDAR height of one building: the 75th percentile of the surface over the footprint eroded by 1 m (clear of the
 * eave cells an offset footprint would catch), above the lowest ground under the outline, skipping vegetation spikes.
 * `polygons` are world-metre rings [[outer, ...holes], ...]. Returns { cells, height } with height null when fewer
 * than 5 clean cells remain. The percentile reads roughly mid-roof on a pitched roof, whose ridge the runtime adds.
 */
export function lidarBuildingHeight(grid, polygons) {
  let base = Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const rings of polygons) {
    for (const [x, z] of rings[0]) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      const g = grid.groundAt(x, z);
      if (!Number.isNaN(g)) base = Math.min(base, g);
    }
  }
  if (!Number.isFinite(base)) return { cells: 0, height: null };
  const surfaces = [];
  const c0 = Math.max(0, Math.floor((minX - grid.minX) / grid.step)), c1 = Math.min(grid.cols - 1, Math.floor((maxX - grid.minX) / grid.step));
  const r0 = Math.max(0, Math.floor((minZ - grid.minZ) / grid.step)), r1 = Math.min(grid.rows - 1, Math.floor((maxZ - grid.minZ) / grid.step));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const x = grid.minX + (c + 0.5) * grid.step, z = grid.minZ + (r + 0.5) * grid.step;
      const inside = polygons.some((rings) => pointInRing(x, z, rings[0]) && rings.slice(1).every((hole) => !pointInRing(x, z, hole)));
      if (!inside) continue;
      let edge = Infinity;
      for (const rings of polygons) {
        for (const ring of rings) {
          for (let i = 0; i < ring.length; i++) edge = Math.min(edge, distanceToSegment(x, z, ring[i], ring[(i + 1) % ring.length]));
        }
      }
      if (edge < ERODE_METRES) continue;
      const i = r * grid.cols + c;
      if (Number.isNaN(grid.surface[i]) || Number.isNaN(grid.ground[i]) || isVegetationSpike(grid, i)) continue;
      surfaces.push(grid.surface[i]);
    }
  }
  if (surfaces.length < MIN_CLEAN_CELLS) return { cells: surfaces.length, height: null };
  surfaces.sort((a, b) => a - b);
  const roof = surfaces[Math.min(surfaces.length - 1, Math.floor(surfaces.length * ROOF_PERCENTILE))];
  return { cells: surfaces.length, height: roof - base };
}

/**
 * Tree crowns from the canopy: local maxima of the lightly smoothed nDSM at least 2.5 m up, with the crown radius
 * from the half-height contour. `exclude(x, z)` drops maxima over footprints, streets or water. Returns
 * { crowns: [{ x, z, height, radius }], canopyAt(x, z) }.
 */
export function extractTreeCrowns(grid, { minHeight = CROWN_MIN_HEIGHT, exclude = () => false } = {}) {
  const { cols, rows, step } = grid;
  const raw = new Float32Array(cols * rows);
  for (let i = 0; i < raw.length; i++) {
    const v = grid.ndsm(i);
    raw[i] = Number.isNaN(v) || v < 0 ? 0 : v;
  }
  const smoothed = new Float32Array(cols * rows);
  const KERNEL = [[-1, -1, 1], [-1, 0, 2], [-1, 1, 1], [0, -1, 2], [0, 0, 4], [0, 1, 2], [1, -1, 1], [1, 0, 2], [1, 1, 1]];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0, weight = 0;
      for (const [dr, dc, w] of KERNEL) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        sum += raw[rr * cols + cc] * w;
        weight += w;
      }
      smoothed[r * cols + c] = sum / weight;
    }
  }
  const crowns = [];
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const i = r * cols + c, value = smoothed[i];
      if (value < minHeight) continue;
      // Ties break towards the earlier cell, so a flat crown top yields one crown
      if (!(value > smoothed[i - cols - 1] && value > smoothed[i - cols] && value > smoothed[i - cols + 1] && value > smoothed[i - 1]
        && value >= smoothed[i + 1] && value >= smoothed[i + cols - 1] && value >= smoothed[i + cols] && value >= smoothed[i + cols + 1])) continue;
      const x = grid.minX + (c + 0.5) * step, z = grid.minZ + (r + 0.5) * step;
      if (exclude(x, z)) continue;
      const half = value / 2;
      let reach = 0, directions = 0;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const unit = Math.hypot(dr, dc);
        let steps = 1;
        while (steps * unit * step <= CROWN_MAX_RADIUS) {
          const rr = r + dr * steps, cc = c + dc * steps;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols || smoothed[rr * cols + cc] < half) break;
          steps++;
        }
        reach += (steps - 0.5) * unit * step;
        directions++;
      }
      const radius = Math.min(CROWN_MAX_RADIUS, Math.max(CROWN_MIN_RADIUS, reach / directions));
      crowns.push({ x, z, height: Math.max(value, raw[i]), radius });
    }
  }
  return { crowns, canopyAt: (x, z) => {
    const c = Math.floor((x - grid.minX) / step), r = Math.floor((z - grid.minZ) / step);
    return r < 0 || c < 0 || r >= rows || c >= cols ? 0 : smoothed[r * cols + c];
  } };
}
