import { polygonContains } from './building-collision.js';

// The storey counts OpenStreetMap gives (building:levels, at the OSM outline's centre) laid on the
// buildings whose footprint holds that centre, as building.levels. The height stays the measured
// one; the façade divides it into that many storeys, when that gives a believable storey.
const MIN_STOREY = 2.5, MAX_STOREY = 4.6;

function annotateLevels(buildings, levels) {
  const CELL = 40, cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  buildings.forEach((b) => {
    for (let cx = Math.floor(b.minX / CELL); cx <= Math.floor(b.maxX / CELL); cx++) {
      for (let cz = Math.floor(b.minZ / CELL); cz <= Math.floor(b.maxZ / CELL); cz++) {
        const k = key(cx, cz);
        const list = cells.get(k);
        if (list) list.push(b); else cells.set(k, [b]);
      }
    }
  });
  let matched = 0;
  for (const [x, z, n] of levels) {
    const b = (cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) || [])
      .find((c) => x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && c.polygons.some((p) => polygonContains(p, x, z)));
    if (!b || b.levels) continue;
    const storey = b.height / n;
    if (storey < MIN_STOREY || storey > MAX_STOREY) continue;
    b.levels = n;
    matched++;
  }
  return matched;
}

// The storey height for the building: its real storey count when known, else `fallback`.
const storeyHeight = (b, fallback) => (b.levels ? b.height / b.levels : fallback);

export { annotateLevels, storeyHeight };
