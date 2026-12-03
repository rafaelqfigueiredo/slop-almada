
// The drivable street graph: which streets carry cars, where their lanes run (right-hand
// driving), and where parking is allowed. Widths come straight from the OSM highway class
// (tools/build-osm-streets.mjs), so they stand in for it: 12 motorway, 9 primary, 8 secondary,
// 7 tertiary, 6 residential, 5 living street, 3.5 service.

const MIN_DRIVABLE_WIDTH = 5;
const TWO_WAY_WIDTH = 6.5;
const CAR_HALF_WIDTH = 0.92;
const NODE_SNAP = 1.5;
const MIN_EDGE = 0.5;
const CELL = 40;

const PARKING_MIN_WIDTH = 5.8;
const PARKING_MAX_WIDTH = 8.5;
const PARKING_LANE_DEPTH = 1.9;
const TWO_WAY_PARKING_WIDTH = 7.5;

function classifyStreet(street) {
  if (street.pedestrian || street.steps || street.width < MIN_DRIVABLE_WIDTH) return null;
  const width = street.width;
  if (width >= 11) return { kind: 'motorway', speed: 14, spawnWeight: 0.6 };
  if (width >= 8) return { kind: 'avenue', speed: 9.5, spawnWeight: 1 };
  if (width >= TWO_WAY_WIDTH) return { kind: 'street', speed: 7, spawnWeight: 0.4 };
  return { kind: 'lane', speed: 4, spawnWeight: 0.1 };
}

// Where cars sit across the street, measured positive toward the right of travel.
// Streets OpenStreetMap tags one-way (street.oneway: +1 along the points, -1 against) carry one
// lane that way; the rest are two-way, as OSM means an untagged street. Parking claims the outer
// PARKING_LANE_DEPTH metres of the kerb side where it fits, and the moving lanes shrink toward the
// centre to clear it.
function laneLayout(street) {
  const kind = classifyStreet(street);
  if (!kind) return null;
  const width = street.width, half = width / 2;
  const parking = [];
  const oneWay = street.oneway === 1 || street.oneway === -1;
  const fitsParking = width >= PARKING_MIN_WIDTH && width <= PARKING_MAX_WIDTH &&
    (oneWay ? width < TWO_WAY_WIDTH || width >= TWO_WAY_PARKING_WIDTH : width >= TWO_WAY_PARKING_WIDTH);
  if (kind.kind !== 'motorway' && fitsParking) {
    parking.push({ side: 1, offset: half - PARKING_LANE_DEPTH / 2 });
    if (width >= 9.5) parking.push({ side: -1, offset: -(half - PARKING_LANE_DEPTH / 2) });
  }
  const parked = (side) => parking.some((p) => p.side === side);
  const twoWay = !oneWay;
  const lanes = [];
  if (twoWay) {
    for (const direction of [1, -1]) {
      const room = half - (parked(direction) ? PARKING_LANE_DEPTH : 0.2) - CAR_HALF_WIDTH;
      lanes.push({ direction, offset: Math.max(0.9, Math.min(1.75, room)) });
    }
  } else {
    lanes.push({ direction: street.oneway, offset: parked(street.oneway) ? 0 : 0.3 });
  }
  return { ...kind, width, twoWay, lanes, parking };
}

// True when the lateral band [offset - margin, offset + margin] stays clear of the tram
// corridor along the whole segment. `carve` is createTramCorridor().carve.
function laneClear(carve, ax, az, dx, dz, length, half, offset, margin = CAR_HALF_WIDTH) {
  if (!carve) return true;
  for (const t of [0.1, 0.5, 0.9]) {
    const x = ax + dx * length * t, z = az + dz * length * t;
    const spans = carve(x, z, dx, dz, -dz, dx, half + 2);
    const fits = spans.some(([lo, hi]) => lo <= offset - margin && offset + margin <= hi);
    if (!fits) return false;
  }
  return true;
}

// Directed lane graph over the drivable streets. Nodes merge within NODE_SNAP metres, as the
// walk network does; each directed edge carries its own right-hand lane offset. One-way
// streets get a reverse `escape` edge so a car in a cul-de-sac can turn back, but escape
// edges never host spawns and are only taken when nothing else leaves a node.
function buildRoadNetwork(streets, { carve = null } = {}) {
  const nodes = [];
  const nodeIds = new Map();
  const edges = [];
  const key = (cx, cz) => cx * 100003 + cz;

  const nodeAt = (x, z) => {
    const k = key(Math.round(x / NODE_SNAP), Math.round(z / NODE_SNAP));
    let id = nodeIds.get(k);
    if (id === undefined) {
      id = nodes.length;
      nodeIds.set(k, id);
      nodes.push({ x, z, edges: [], claimedBy: null });
    }
    return id;
  };

  streets.forEach((street, streetId) => {
    const layout = laneLayout(street);
    if (!layout) return;
    const points = street.points;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = nodeAt(points[i][0], points[i][1]);
      const b = nodeAt(points[i + 1][0], points[i + 1][1]);
      if (a === b) continue;
      const dx = nodes[b].x - nodes[a].x, dz = nodes[b].z - nodes[a].z;
      const length = Math.hypot(dx, dz);
      if (length < MIN_EDGE) continue;
      const ux = dx / length, uz = dz / length;
      const base = { length, width: street.width, speed: layout.speed, spawnWeight: layout.spawnWeight, streetId };
      const directed = [];
      for (const lane of layout.lanes) {
        const [from, to, ex, ez] = lane.direction === 1 ? [a, b, ux, uz] : [b, a, -ux, -uz];
        if (!laneClear(carve, nodes[from].x, nodes[from].z, ex, ez, length, street.width / 2, lane.offset)) continue;
        directed.push({ ...base, from, to, dx: ex, dz: ez, offset: lane.offset, escape: false });
      }
      if (directed.length === 1 && !layout.twoWay) {
        // The escape lane sits beside the drive lane, so a returning car can pass one coming in.
        const lane = directed[0];
        const offset = Math.max(0.3, 1.8 - lane.offset);
        if (laneClear(carve, nodes[lane.to].x, nodes[lane.to].z, -lane.dx, -lane.dz, length, street.width / 2, offset)) {
          directed.push({ ...base, from: lane.to, to: lane.from, dx: -lane.dx, dz: -lane.dz, offset, escape: true });
        }
      }
      for (const edge of directed) {
        nodes[edge.from].edges.push(edge);
        edges.push(edge);
      }
    }
  });

  const grid = new Map();
  for (const edge of edges) {
    if (edge.escape) continue;
    const a = nodes[edge.from];
    const steps = Math.max(1, Math.ceil(edge.length / (CELL / 2)));
    for (let s = 0; s <= steps; s++) {
      const k = key(Math.floor((a.x + edge.dx * edge.length * s / steps) / CELL), Math.floor((a.z + edge.dz * edge.length * s / steps) / CELL));
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      if (list[list.length - 1] !== edge) list.push(edge);
    }
  }

  function nearestEdge(x, z, maxDistance) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null, bestDistance = maxDistance, bestT = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const edge of grid.get(key(cx + i, cz + j)) || []) {
          const a = nodes[edge.from];
          const t = Math.max(0, Math.min(edge.length, (x - a.x) * edge.dx + (z - a.z) * edge.dz));
          const d = Math.hypot(x - a.x - edge.dx * t, z - a.z - edge.dz * t);
          if (d < bestDistance) { best = edge; bestDistance = d; bestT = t; }
        }
      }
    }
    return best && { edge: best, s: bestT };
  }

  return { nodes, edges, nearestEdge };
}

export {
  classifyStreet, laneLayout, laneClear, buildRoadNetwork,
  MIN_DRIVABLE_WIDTH, TWO_WAY_WIDTH, CAR_HALF_WIDTH, PARKING_MIN_WIDTH, PARKING_MAX_WIDTH, PARKING_LANE_DEPTH
};
