const BASE_DENSITY = 0.14;

const SAO_JOAO_AVENUE = [[-361, 530], [-384, 477], [-397, 468], [-444, 493], [-505, 524], [-600, 575]];

const ZONES = [
  { name: 'Cacilhas waterfront', center: [540, -430], radius: 290, weight: 1 },
  { name: 'Almada Velha', center: [-300, -30], radius: 270, weight: 0.85 },
  { name: 'Sao Joao Baptista', path: SAO_JOAO_AVENUE, radius: 100, weight: 1 }
];

const TIME_DENSITY = { dawn: 0.2, sunrise: 0.6, golden: 1, midday: 0.9, twilight: 0.55, midnight: 0.12 };

const smoothstep = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

function distanceToPath(path, x, z) {
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

function zoneDistance(zone, x, z) {
  return zone.path ? distanceToPath(zone.path, x, z) : Math.hypot(x - zone.center[0], z - zone.center[1]);
}

function densityAt(x, z) {
  let density = BASE_DENSITY;
  for (const zone of ZONES) {
    const falloff = 1 - smoothstep(zone.radius * 0.55, zone.radius, zoneDistance(zone, x, z));
    density = Math.max(density, BASE_DENSITY + (zone.weight - BASE_DENSITY) * falloff);
  }
  return density;
}

const timeDensity = (presetId) => TIME_DENSITY[presetId] ?? 1;

// How busy the streets are through the day, 0..1 (by the hour, linearly between): near empty before dawn, the
// morning rush, lunch, the evening rush and the café evening; Sundays sleep late and stay calmer.
const WEEKDAY_CURVE = [0.08, 0.06, 0.05, 0.05, 0.06, 0.12, 0.3, 0.7, 1, 0.85, 0.7, 0.75, 0.95, 1, 0.8, 0.72, 0.78, 0.95, 1, 0.9, 0.7, 0.55, 0.38, 0.2];
const SUNDAY_CURVE = [0.12, 0.1, 0.08, 0.06, 0.05, 0.06, 0.1, 0.18, 0.3, 0.45, 0.6, 0.7, 0.75, 0.75, 0.65, 0.65, 0.7, 0.75, 0.72, 0.62, 0.5, 0.38, 0.25, 0.15];
function hourDensity(hour, weekday = 1) {
  const curve = weekday === 0 ? SUNDAY_CURVE : WEEKDAY_CURVE;
  const h = ((hour % 24) + 24) % 24, i = Math.floor(h), f = h - i;
  return curve[i] * (1 - f) + curve[(i + 1) % 24] * f;
}

// Markets (popular places of kind market): crowded mornings, Monday to Saturday.
const MARKETS = [];
const setMarkets = (list) => { MARKETS.length = 0; MARKETS.push(...list); };
function marketBoost(x, z, hour, weekday) {
  if (weekday === 0 || hour < 7 || hour > 13.5) return 0;
  let boost = 0;
  for (const m of MARKETS) boost = Math.max(boost, 0.8 * (1 - smoothstep(40, 140, Math.hypot(x - m.x, z - m.z))));
  return boost;
}

export { ZONES, BASE_DENSITY, densityAt, timeDensity, hourDensity, setMarkets, marketBoost };
