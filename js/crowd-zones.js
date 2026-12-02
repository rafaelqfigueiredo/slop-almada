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

export { ZONES, BASE_DENSITY, densityAt, timeDensity };
