const RISER = 0.17;
const MIN_TREAD_DEPTH = 0.28;
const MAX_TREAD_DEPTH = 1.2;
const MIN_FLIGHT_RISE = RISER * 2;
const TREAD_LIFT = 0.3;
const INDEX_CELL = 16;
const WALK_MARGIN = 0.6;

function pathLengths(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return lengths;
}

function pointAlong(points, lengths, at) {
  let segment = 1;
  while (segment < points.length - 1 && lengths[segment] < at) segment++;
  const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
  const span = lengths[segment] - lengths[segment - 1] || 1;
  const t = Math.max(0, Math.min(1, (at - lengths[segment - 1]) / span));
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / span, dz: (bz - az) / span };
}

function ascending(points, groundHeight) {
  const first = points[0], last = points[points.length - 1];
  return groundHeight(last[0], last[1]) >= groundHeight(first[0], first[1]) ? points : [...points].reverse();
}

function treadCount(total, rise) {
  const wanted = Math.max(1, Math.round(rise / RISER), Math.ceil(total / MAX_TREAD_DEPTH));
  return Math.max(1, Math.min(wanted, Math.floor(total / MIN_TREAD_DEPTH)));
}

function stairTreads(source, groundHeight, width = 0) {
  const points = ascending(source, groundHeight);
  const lengths = pathLengths(points);
  const total = lengths[lengths.length - 1];
  const base = groundHeight(points[0][0], points[0][1]);
  const rise = groundHeight(points[points.length - 1][0], points[points.length - 1][1]) - base;
  const count = treadCount(total, rise);
  const depth = total / count;
  const riser = Math.max(rise / count, 0.01);
  const treads = [];
  let previousTop = base - riser * (1 - TREAD_LIFT);
  for (let k = 0; k < count; k++) {
    const middle = pointAlong(points, lengths, (k + 0.5) * depth);
    const half = width / 2;
    const highest = Math.max(groundHeight(middle.x, middle.z),
      groundHeight(middle.x - middle.dz * half, middle.z + middle.dx * half), groundHeight(middle.x + middle.dz * half, middle.z - middle.dx * half));
    const steps = Math.round((highest - base) / riser + TREAD_LIFT);
    const top = Math.max(previousTop, base + steps * riser);
    treads.push({ ...middle, depth, top, previousTop });
    previousTop = top;
  }
  return treads;
}

function isFlight(points, groundHeight) {
  const first = points[0], last = points[points.length - 1];
  return Math.abs(groundHeight(last[0], last[1]) - groundHeight(first[0], first[1])) >= MIN_FLIGHT_RISE;
}

// Stair ways around (x, z). For walkers every step way counts, with a margin. For cars
// (minRise and groundHeight given) only flights at least minRise high, without the margin: a
// step or two, or a mapped stair way with no real rise, is something a car rolls over.
function createStairIndex(streets, { minRise = 0, groundHeight = null, margin = WALK_MARGIN } = {}) {
  const cells = new Map();
  const key = (cx, cz) => `${cx},${cz}`;
  for (const street of streets) {
    if (!street.steps) continue;
    if (minRise > 0 && groundHeight) {
      const first = street.points[0], last = street.points[street.points.length - 1];
      if (Math.abs(groundHeight(last[0], last[1]) - groundHeight(first[0], first[1])) < minRise) continue;
    }
    const reach = street.width / 2 + margin;
    for (let i = 0; i < street.points.length - 1; i++) {
      const [ax, az] = street.points[i], [bx, bz] = street.points[i + 1];
      const segment = { ax, az, bx, bz, reach };
      for (let cx = Math.floor((Math.min(ax, bx) - reach) / INDEX_CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / INDEX_CELL); cx++) {
        for (let cz = Math.floor((Math.min(az, bz) - reach) / INDEX_CELL); cz <= Math.floor((Math.max(az, bz) + reach) / INDEX_CELL); cz++) {
          const k = key(cx, cz);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(segment);
        }
      }
    }
  }
  return {
    contains(x, z) {
      const candidates = cells.get(key(Math.floor(x / INDEX_CELL), Math.floor(z / INDEX_CELL)));
      if (!candidates) return false;
      return candidates.some(({ ax, az, bx, bz, reach }) => {
        const dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(x - ax - dx * t, z - az - dz * t) <= reach;
      });
    }
  };
}

export { stairTreads, isFlight, createStairIndex };
