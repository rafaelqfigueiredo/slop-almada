import { prand } from './random.js';
import { laneLayout, laneClear } from './traffic-lanes.js';

// Kerbside parking: deterministic parallel-parking spots along the streets whose width allows
// it (laneLayout decides the sides and the lateral offset). The caller supplies the world
// checks (ground, buildings, trees) through `clear`, and the tram corridor through `carve`.

const SLOT_PITCH = 7.6;
const END_MARGIN = 7;
const JUNCTION_MARGIN = 8.5;
const NEIGHBOUR_GAP = 5.4;
const OCCUPANCY = 0.55;

function junctionIndex(junctions) {
  const cells = new Map();
  const cell = 16;
  const key = (cx, cz) => cx * 100003 + cz;
  for (const j of junctions) {
    const k = key(Math.round(j.x / cell), Math.round(j.z / cell));
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(j);
  }
  return (x, z, radius) => {
    const cx = Math.round(x / cell), cz = Math.round(z / cell);
    for (let i = -1; i <= 1; i++) {
      for (let k = -1; k <= 1; k++) {
        for (const j of cells.get(key(cx + i, cz + k)) || []) {
          if (Math.hypot(j.x - x, j.z - z) < radius) return true;
        }
      }
    }
    return false;
  };
}

function planParkingSpots(streets, { carve = null, junctions = [], clear = () => true, maxSpots = Infinity } = {}) {
  const nearJunction = junctionIndex(junctions);
  const taken = new Map();
  const takenKey = (cx, cz) => cx * 100003 + cz;
  const cell = NEIGHBOUR_GAP / 2;
  const crowded = (x, z) => {
    const cx = Math.round(x / cell), cz = Math.round(z / cell);
    for (let i = -2; i <= 2; i++) {
      for (let k = -2; k <= 2; k++) {
        for (const p of taken.get(takenKey(cx + i, cz + k)) || []) {
          if (Math.hypot(p.x - x, p.z - z) < NEIGHBOUR_GAP) return true;
        }
      }
    }
    return false;
  };
  const occupy = (spot) => {
    const k = takenKey(Math.round(spot.x / cell), Math.round(spot.z / cell));
    let list = taken.get(k);
    if (!list) taken.set(k, (list = []));
    list.push(spot);
  };

  const spots = [];
  streets.forEach((street, streetId) => {
    const layout = laneLayout(street);
    if (!layout || !layout.parking.length) return;
    const points = street.points;
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    }
    const total = lengths[lengths.length - 1];
    let segment = 1;
    for (let s = END_MARGIN; s <= total - END_MARGIN; s += SLOT_PITCH) {
      while (segment < points.length - 1 && lengths[segment] < s) segment++;
      const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
      const span = lengths[segment] - lengths[segment - 1] || 1;
      const t = (s - lengths[segment - 1]) / span;
      const px = ax + (bx - ax) * t, pz = az + (bz - az) * t;
      const dx = (bx - ax) / span, dz = (bz - az) / span;
      const rx = -dz, rz = dx;
      for (const parking of layout.parking) {
        if (prand(px, pz, 17 + parking.side) > OCCUPANCY) continue;
        const jitter = (prand(px, pz, 29 + parking.side) - 0.5) * 0.12;
        const x = px + rx * (parking.offset + jitter), z = pz + rz * (parking.offset + jitter);
        const forward = layout.twoWay ? parking.side : layout.lanes[0].direction;
        const heading = Math.atan2(dx * forward, dz * forward) + (prand(px, pz, 31) - 0.5) * 0.07;
        if (nearJunction(x, z, JUNCTION_MARGIN)) continue;
        if (crowded(x, z)) continue;
        if (!laneClear(carve, px - dx * 2.5, pz - dz * 2.5, dx, dz, 5, street.width / 2, parking.offset, 1.1)) continue;
        if (!clear(x, z, heading)) continue;
        const spot = { x, z, heading, streetId };
        occupy(spot);
        spots.push(spot);
      }
    }
  });

  if (spots.length <= maxSpots) return spots;
  const keep = maxSpots / spots.length;
  return spots.filter((spot) => prand(spot.x, spot.z, 41) < keep);
}

export { planParkingSpots, SLOT_PITCH, JUNCTION_MARGIN, OCCUPANCY };
