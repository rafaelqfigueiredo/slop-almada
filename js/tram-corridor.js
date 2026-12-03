import { TRAM_RAILS } from './tram-geodata.js';

const CORRIDOR_HALF_WIDTH = 2.25;
const MIN_LANE_WIDTH = 1.6;
const PARALLEL_SINE = 0.62;
const CELL = 24;

const cellKey = (i, j) => `${i},${j}`;

function indexSegments(rails) {
  const cells = new Map();
  const segments = [];
  for (const rail of rails) {
    if (rail.bridge) continue;
    for (let i = 0; i < rail.points.length - 1; i++) {
      const [ax, az] = rail.points[i], [bx, bz] = rail.points[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-6) continue;
      const segment = { ax, az, dx: (bx - ax) / length, dz: (bz - az) / length, length };
      segments.push(segment);
      const pieces = Math.max(1, Math.ceil(length / (CELL / 2)));
      for (let k = 0; k <= pieces; k++) {
        const x = ax + (bx - ax) * k / pieces, z = az + (bz - az) * k / pieces;
        for (let di = -1; di <= 1; di++) {
          for (let dj = -1; dj <= 1; dj++) {
            const key = cellKey(Math.floor(x / CELL) + di, Math.floor(z / CELL) + dj);
            let list = cells.get(key);
            if (!list) cells.set(key, (list = new Set()));
            list.add(segment);
          }
        }
      }
    }
  }
  return { cells, segments };
}

function createTramCorridor(rails = TRAM_RAILS) {
  const { cells } = indexSegments(rails);
  const nearby = (x, z) => cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [];

  function blockedSpan(x, z, tx, tz, nx, nz, half) {
    let lo = Infinity, hi = -Infinity;
    for (const s of nearby(x, z)) {
      const along = s.dx * tx + s.dz * tz;
      const sine = Math.abs(s.dx * tz - s.dz * tx);
      if (sine > PARALLEL_SINE || Math.abs(along) < 1e-3) continue;
      const u = ((x - s.ax) * tx + (z - s.az) * tz) / along;
      if (u < -0.5 || u > s.length + 0.5) continue;
      const lateral = (s.ax + s.dx * u - x) * nx + (s.az + s.dz * u - z) * nz;
      const reach = CORRIDOR_HALF_WIDTH / Math.max(0.78, Math.abs(along));
      lo = Math.min(lo, lateral - reach);
      hi = Math.max(hi, lateral + reach);
    }
    if (lo > hi || hi < -half || lo > half) return null;
    return [Math.max(lo, -half), Math.min(hi, half)];
  }

  function carve(x, z, tx, tz, nx, nz, half) {
    const span = blockedSpan(x, z, tx, tz, nx, nz, half);
    if (!span) return [[-half, half], [0, 0]];
    const lanes = [[-half, span[0]], [span[1], half]];
    return lanes.map(([a, b]) => (b - a >= MIN_LANE_WIDTH ? [a, b] : [0, 0]));
  }

  // Is (x, z) on the tram's swept path, within `margin` of it?
  function contains(x, z, margin = 0) {
    const reach = CORRIDOR_HALF_WIDTH + margin;
    for (const s of nearby(x, z)) {
      const u = Math.max(0, Math.min(s.length, (x - s.ax) * s.dx + (z - s.az) * s.dz));
      if (Math.hypot(x - s.ax - s.dx * u, z - s.az - s.dz * u) < reach) return true;
    }
    return false;
  }

  return { carve, contains };
}

export { createTramCorridor, CORRIDOR_HALF_WIDTH, MIN_LANE_WIDTH, PARALLEL_SINE };
