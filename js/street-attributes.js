// Facts from OpenStreetMap (city-geodata.js) laid onto the game's street ways by geometry: the
// street's name, whether it is one-way (and which way: +1 along its points, -1 against), its speed
// limit and whether it is paved in setts or cobbles. A street takes the attributes of the OSM way
// that runs along it: within MATCH_DISTANCE of its middle, parallel to it.

const MATCH_DISTANCE = 2.5;
const PARALLEL = 0.9;
const CELL = 16;

function indexWays(ways) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const way of ways) {
    const pts = way.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-6) continue;
      const seg = { way, ax, az, dx: (bx - ax) / length, dz: (bz - az) / length, length };
      for (let cx = Math.floor((Math.min(ax, bx) - MATCH_DISTANCE) / CELL); cx <= Math.floor((Math.max(ax, bx) + MATCH_DISTANCE) / CELL); cx++) {
        for (let cz = Math.floor((Math.min(az, bz) - MATCH_DISTANCE) / CELL); cz <= Math.floor((Math.max(az, bz) + MATCH_DISTANCE) / CELL); cz++) {
          const k = key(cx, cz);
          const list = cells.get(k);
          if (list) list.push(seg); else cells.set(k, [seg]);
        }
      }
    }
  }
  // The way whose segment runs through (x, z) along (dx, dz), and the sign of its direction.
  return (x, z, dx, dz) => {
    let best = null, bestDistance = MATCH_DISTANCE;
    for (const s of cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) || []) {
      const along = s.dx * dx + s.dz * dz;
      if (Math.abs(along) < PARALLEL) continue;
      const t = Math.max(0, Math.min(s.length, (x - s.ax) * s.dx + (z - s.az) * s.dz));
      const d = Math.hypot(x - s.ax - s.dx * t, z - s.az - s.dz * t);
      if (d < bestDistance) { bestDistance = d; best = { way: s.way, sign: along > 0 ? 1 : -1 }; }
    }
    return best;
  };
}

// The middle of the street's longest segment, and its direction.
function probeOf(points) {
  let best = null;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i], [bx, bz] = points[i + 1];
    const length = Math.hypot(bx - ax, bz - az);
    if (!best || length > best.length) best = { x: (ax + bx) / 2, z: (az + bz) / 2, dx: (bx - ax) / length, dz: (bz - az) / length, length };
  }
  return best && best.length > 0.5 ? best : null;
}

// city: { streetNames, oneways, maxspeeds, setts } (city-geodata.js). Sets street.name,
// street.oneway (+1 / -1), street.maxspeed (km/h) and street.sett (true) in place.
function annotateStreets(streets, city) {
  const lookups = {
    name: indexWays(city.streetNames || []),
    oneway: indexWays(city.oneways || []),
    maxspeed: indexWays(city.maxspeeds || []),
    sett: indexWays(city.setts || [])
  };
  const counts = { name: 0, oneway: 0, maxspeed: 0, sett: 0 };
  for (const street of streets) {
    const p = probeOf(street.points);
    if (!p) continue;
    const name = lookups.name(p.x, p.z, p.dx, p.dz);
    if (name) { street.name = name.way.name; counts.name++; }
    const oneway = lookups.oneway(p.x, p.z, p.dx, p.dz);
    if (oneway) { street.oneway = oneway.way.dir * oneway.sign; counts.oneway++; }
    const speed = lookups.maxspeed(p.x, p.z, p.dx, p.dz);
    if (speed) { street.maxspeed = speed.way.kmh; counts.maxspeed++; }
    if (lookups.sett(p.x, p.z, p.dx, p.dz)) { street.sett = true; counts.sett++; }
  }
  return counts;
}

export { annotateStreets };
