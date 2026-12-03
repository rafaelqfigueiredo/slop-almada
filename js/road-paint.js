// Road markings, Portuguese style, from the surveyed roads: a dashed white centre line on two-way
// roads (solid for the last stretch into a junction) and zebra crossings (passadeiras). Given the
// crossings OpenStreetMap maps (`crossings`: [x, z, kind]), the zebras are painted there and
// nowhere else, except the ones tagged unmarked; without them, across each road a few metres back
// from every junction. Quads in world space, draped on the bare terrain.

const PAINT_LIFT = 0.075; // Above the bare terrain: the road ribbons lie at 0.06.
const TWO_WAY_WIDTH = 6.5;
const MAX_WIDTH = 16;
const LINE_WIDTH = 0.12;
const DASH = 3, GAP = 4;
const SOLID_NEAR_JUNCTION = 12;
const ZEBRA_BAR = 0.5, ZEBRA_GAP = 0.6, ZEBRA_LENGTH = 3;
const ZEBRA_SETBACK = 2.5; // From the crossing road's edge.
const MIN_APPROACH = 14;

const vertexKey = ([x, z]) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

const CROSSING_REACH = 1.5; // How far off a road's centre line a mapped crossing may sit.

function roadPaint(streets, heightAt, { crossings = null } = {}) {
  const mapped = crossings ? crossings.filter(([, , kind]) => kind !== 'unmarked' && kind !== 'no') : null;
  let paintedCrossings = 0;
  const roads = streets.filter((s) => !s.pedestrian && !s.steps && !s.sett && s.points.length >= 2 && s.width >= 5 && s.width <= MAX_WIDTH);

  // Junctions: a vertex three or more road segments meet at. Its widest road sets how far back
  // the crossings stand.
  const degree = new Map();
  for (const road of roads) {
    road.points.forEach((p, i) => {
      const k = vertexKey(p);
      const ends = (i > 0) + (i < road.points.length - 1);
      const entry = degree.get(k) || { count: 0, width: 0 };
      entry.count += ends;
      entry.width = Math.max(entry.width, road.width);
      degree.set(k, entry);
    });
  }
  const junctionAt = (p) => {
    const entry = degree.get(vertexKey(p));
    return entry && entry.count >= 3 ? entry : null;
  };

  const positions = [];
  const indices = [];
  // A quad around the centre line from a to b (2D points), `half` wide each side.
  const quad = (ax, az, bx, bz, half) => {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len * half, nz = dx / len * half;
    const base = positions.length / 3;
    for (const [x, z] of [[ax + nx, az + nz], [ax - nx, az - nz], [bx + nx, bz + nz], [bx - nx, bz - nz]]) {
      positions.push(x, heightAt(x, z) + PAINT_LIFT, z);
    }
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };

  for (const road of roads) {
    const pts = road.points;
    // Split the way into runs between junctions, so each run's ends know if they meet one.
    let start = 0;
    for (let i = 1; i < pts.length; i++) {
      const end = i === pts.length - 1 || junctionAt(pts[i]);
      if (!end) continue;
      paintRun(road, pts.slice(start, i + 1), junctionAt(pts[start]), junctionAt(pts[i]));
      start = i;
    }
  }

  function paintRun(road, run, startJunction, endJunction) {
    const lengths = [0];
    for (let i = 1; i < run.length; i++) lengths.push(lengths[i - 1] + Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]));
    const total = lengths[lengths.length - 1];
    if (total < 2) return;
    const at = (d) => {
      let i = 1;
      while (i < run.length - 1 && lengths[i] < d) i++;
      const t = (d - lengths[i - 1]) / ((lengths[i] - lengths[i - 1]) || 1);
      const [ax, az] = run[i - 1], [bx, bz] = run[i];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, tx: (bx - ax) / len, tz: (bz - az) / len };
    };
    const setback = (j) => (j ? j.width / 2 + ZEBRA_SETBACK : 0);
    const from = setback(startJunction), to = total - setback(endJunction);

    // Where the zebras go along this run: the mapped crossings on it, or a few metres back from
    // each junction end. Each is the distance of the zebra's near edge.
    const zebras = [];
    if (mapped) {
      for (const [cx, cz] of mapped) {
        let best = null, bestDistance = CROSSING_REACH;
        for (let i = 1; i < run.length; i++) {
          const [ax, az] = run[i - 1], [bx, bz] = run[i];
          if (Math.min(ax, bx) > cx + 2 || Math.max(ax, bx) < cx - 2 || Math.min(az, bz) > cz + 2 || Math.max(az, bz) < cz - 2) continue;
          const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
          const t = Math.max(0, Math.min(len, ((cx - ax) * dx + (cz - az) * dz) / len));
          const d = Math.hypot(ax + dx / len * t - cx, az + dz / len * t - cz);
          if (d < bestDistance) { bestDistance = d; best = lengths[i - 1] + t; }
        }
        // A crossing on the junction vertex itself belongs to the road crossing this one.
        if (best === null || best < 0.5 || best > total - 0.5) continue;
        zebras.push(Math.max(0, Math.min(total - ZEBRA_LENGTH, best - ZEBRA_LENGTH / 2)));
      }
    } else if (total >= MIN_APPROACH) {
      if (startJunction) zebras.push(from);
      if (endJunction) zebras.push(to - ZEBRA_LENGTH);
    }

    // Centre line: dashed, solid near a junction, on two-way roads, kept clear of the crossings.
    if (road.width >= TWO_WAY_WIDTH && !road.oneway) {
      const lineFrom = from + (startJunction ? ZEBRA_LENGTH + 0.5 : 0), lineTo = to - (endJunction ? ZEBRA_LENGTH + 0.5 : 0);
      for (let d = lineFrom; d < lineTo; d += DASH + GAP) {
        const solid = (startJunction && d - lineFrom < SOLID_NEAR_JUNCTION) || (endJunction && lineTo - d < SOLID_NEAR_JUNCTION);
        const e = Math.min(lineTo, d + (solid ? DASH + GAP : DASH));
        stroke(d, e);
      }
    }
    function stroke(d0, d1) {
      // Broken where a zebra crosses.
      let pieces = [[d0, d1]];
      for (const z of zebras) {
        pieces = pieces.flatMap(([a, b]) => (b <= z - 0.5 || a >= z + ZEBRA_LENGTH + 0.5 ? [[a, b]] : [[a, z - 0.5], [z + ZEBRA_LENGTH + 0.5, b]].filter(([p, q]) => q - p > 0.2)));
      }
      for (const [p0, p1] of pieces) {
        for (let d = p0; d < p1 - 1e-3; d += 3) {
          const a = at(d), b = at(Math.min(p1, d + 3));
          quad(a.x, a.z, b.x, b.z, LINE_WIDTH / 2);
        }
      }
    }

    // Zebra crossings: bars along the road, side by side across its width.
    const crossing = (d) => {
      const c = at(d), e = at(Math.min(total, d + ZEBRA_LENGTH));
      const nx = -c.tz, nz = c.tx;
      const usable = road.width - 0.6;
      const bars = Math.max(2, Math.floor((usable + ZEBRA_GAP) / (ZEBRA_BAR + ZEBRA_GAP)));
      const span = bars * ZEBRA_BAR + (bars - 1) * ZEBRA_GAP;
      for (let k = 0; k < bars; k++) {
        const off = -span / 2 + ZEBRA_BAR / 2 + k * (ZEBRA_BAR + ZEBRA_GAP);
        quad(c.x + nx * off, c.z + nz * off, e.x + nx * off, e.z + nz * off, ZEBRA_BAR / 2);
      }
    };
    for (const d of zebras) { crossing(d); paintedCrossings++; }
  }

  return { positions: new Float32Array(positions), indices, crossings: paintedCrossings };
}

export { roadPaint, PAINT_LIFT };
