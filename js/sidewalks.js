// Raised pavements (passeios) along Almada's roads: a calçada strip each side of every road at
// least ROAD_MIN_WIDTH wide, behind a granite kerb KERB_HEIGHT high. Alleys (the 4 m lanes of
// Almada Velha), the motorway and the paved squares have none.
//
// Where a building stands a little further back than the pavement's width, the pavement runs on up
// to its facade (up to FACADE_REACH from the kerb), as it does along any town street.
//
// The index answers lift(x, z): how far the walking surface stands above the bare terrain there.
// terrain.js adds it to groundHeight, so walkers, cars, ragdolls and props all stand on the
// pavement, and ground.js draws the pavement where lift is KERB_HEIGHT. Plain data in, no scene.

const KERB_HEIGHT = 0.18; // Above the bare terrain: the road ribbons lie 6 cm up, so a 12 cm kerb shows.
const ROAD_MIN_WIDTH = 5.5;
const ROAD_MAX_WIDTH = 16;
const CELL = 12;
const FACADE_REACH = 6.5;
const MASK_STEP = 0.5; // lift() is sampled on this grid, lazily per cell, and cached.
const MASK_SIDE = CELL / MASK_STEP;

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

function segmentDistance(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz;
  const t = lengthSq ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

// buildings: [{ polygons: [{ outer: [{ x, z }], holes }] }] (building-geodata.js), for the facades.
function createSidewalkIndex(streets, { pavedAreas = [], buildings = [] } = {}) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  const roads = [];

  // Building walls, by cell, for the distance to the nearest facade.
  const walls = new Map();
  for (const building of buildings) {
    for (const polygon of building.polygons) {
      const ring = polygon.outer;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const wall = { ax: a.x, az: a.z, bx: b.x, bz: b.z, ring };
        for (let cx = Math.floor(Math.min(a.x, b.x) / CELL); cx <= Math.floor(Math.max(a.x, b.x) / CELL); cx++) {
          for (let cz = Math.floor(Math.min(a.z, b.z) / CELL); cz <= Math.floor(Math.max(a.z, b.z) / CELL); cz++) {
            const k = key(cx, cz);
            const list = walls.get(k);
            if (list) list.push(wall); else walls.set(k, [wall]);
          }
        }
      }
    }
  }
  function facadeWithin(x, z, reach) {
    const cx0 = Math.floor((x - reach) / CELL), cx1 = Math.floor((x + reach) / CELL);
    const cz0 = Math.floor((z - reach) / CELL), cz1 = Math.floor((z + reach) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = walls.get(key(cx, cz));
        if (!list) continue;
        for (const w of list) if (segmentDistance(x, z, w.ax, w.az, w.bx, w.bz) <= reach) return true;
      }
    }
    return false;
  }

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
  function exactLift(x, z) {
    const list = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return 0;
    let band = false;
    let facade = 0; // How far past this point a facade may stand and still front the pavement.
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lengthSq));
      const ox = x - s.ax - s.dx * t, oz = z - s.az - s.dz * t;
      const d2 = ox * ox + oz * oz;
      if (d2 < s.half * s.half) return 0;
      if (!s.walk) continue;
      if (d2 < (s.half + s.walk) * (s.half + s.walk)) band = true;
      else facade = Math.max(facade, s.half + FACADE_REACH - Math.sqrt(d2));
    }
    if (!band && facade > 0 && walls.size) band = facadeWithin(x, z, facade);
    return band && !inSquare(x, z) ? KERB_HEIGHT : 0;
  }

  // Cached on a MASK_STEP grid per cell: the ground under every walker, car and prop asks for it.
  const masks = new Map();
  function lift(x, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    const k = key(cx, cz);
    if (!cells.has(k)) return 0;
    let mask = masks.get(k);
    if (!mask) {
      mask = new Uint8Array(MASK_SIDE * MASK_SIDE);
      for (let j = 0; j < MASK_SIDE; j++) {
        for (let i = 0; i < MASK_SIDE; i++) {
          mask[j * MASK_SIDE + i] = exactLift(cx * CELL + (i + 0.5) * MASK_STEP, cz * CELL + (j + 0.5) * MASK_STEP) > 0 ? 1 : 0;
        }
      }
      masks.set(k, mask);
    }
    const i = Math.min(MASK_SIDE - 1, Math.floor((x - cx * CELL) / MASK_STEP));
    const j = Math.min(MASK_SIDE - 1, Math.floor((z - cz * CELL) / MASK_STEP));
    return mask[j * MASK_SIDE + i] ? KERB_HEIGHT : 0;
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

  return { lift, onRoad, roads, reach: FACADE_REACH };
}

export { createSidewalkIndex, pavementWidth, KERB_HEIGHT };
