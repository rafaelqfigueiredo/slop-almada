// Raised pavements (passeios) along Almada's roads: a calçada strip each side of every road at
// least ROAD_MIN_WIDTH wide, behind a granite kerb KERB_HEIGHT high. Alleys (the 4 m lanes of
// Almada Velha), the motorway and the paved squares have none.
//
// The index answers lift(x, z): how far the walking surface stands above the bare terrain there.
// terrain.js adds it to groundHeight, so walkers, cars, ragdolls and props all stand on the
// pavement, and ground.js draws the pavement where lift is KERB_HEIGHT. Plain data in, no scene.

const KERB_HEIGHT = 0.18; // Above the bare terrain: the road ribbons lie 6 cm up, so a 12 cm kerb shows.
const ROAD_MIN_WIDTH = 5.5;
const ROAD_MAX_WIDTH = 16;
const CELL = 12;

// Pavement width for a carriageway this wide (m).
function pavementWidth(roadWidth) {
  if (roadWidth < ROAD_MIN_WIDTH || roadWidth > ROAD_MAX_WIDTH) return 0;
  return roadWidth >= 11 ? 2.6 : roadWidth >= 8.5 ? 2.1 : 1.6;
}

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function createSidewalkIndex(streets, { pavedAreas = [] } = {}) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  const roads = [];

  for (const street of streets) {
    if (street.pedestrian || street.steps || street.points.length < 2) continue;
    const half = street.width / 2;
    const walk = pavementWidth(street.width);
    roads.push({ street, half, walk });
    const reach = half + walk;
    for (let i = 0; i < street.points.length - 1; i++) {
      const [ax, az] = street.points[i], [bx, bz] = street.points[i + 1];
      const dx = bx - ax, dz = bz - az;
      const segment = { ax, az, dx, dz, lengthSq: dx * dx + dz * dz || 1, half, walk };
      for (let cx = Math.floor((Math.min(ax, bx) - reach) / CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / CELL); cx++) {
        for (let cz = Math.floor((Math.min(az, bz) - reach) / CELL); cz <= Math.floor((Math.max(az, bz) + reach) / CELL); cz++) {
          const k = key(cx, cz);
          const list = cells.get(k);
          if (list) list.push(segment); else cells.set(k, [segment]);
        }
      }
    }
  }

  const areas = pavedAreas.map((area) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of area.points) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    return { ring: area.points, minX, maxX, minZ, maxZ };
  });
  const inSquare = (x, z) => areas.some((a) => x >= a.minX && x <= a.maxX && z >= a.minZ && z <= a.maxZ && pointInRing(x, z, a.ring));

  // Height of the walking surface above the bare terrain: KERB_HEIGHT on a pavement, 0 on any
  // carriageway (so junctions cut the pavements) and everywhere else.
  function lift(x, z) {
    const list = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return 0;
    let band = false;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lengthSq));
      const ox = x - s.ax - s.dx * t, oz = z - s.az - s.dz * t;
      const d2 = ox * ox + oz * oz;
      if (d2 < s.half * s.half) return 0;
      if (s.walk && d2 < (s.half + s.walk) * (s.half + s.walk)) band = true;
    }
    return band && !inSquare(x, z) ? KERB_HEIGHT : 0;
  }

  // On a carriageway (any road, alleys included)?
  function onRoad(x, z, margin = 0) {
    const list = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lengthSq));
      const ox = x - s.ax - s.dx * t, oz = z - s.az - s.dz * t;
      if (ox * ox + oz * oz < (s.half + margin) * (s.half + margin)) return true;
    }
    return false;
  }

  return { lift, onRoad, roads };
}

export { createSidewalkIndex, pavementWidth, KERB_HEIGHT };
