import { mulberry32 } from './random.js';

const FAMILY = { oldTown: 0, cacilhas: 1, block: 2, tower: 3 };

const OLD_TOWN_ZONES = [
  { x: -330, z: -30, radius: 230 },
  { x: -490, z: -40, radius: 90 }
];
const CACILHAS_ZONES = [
  { x: 540, z: -450, radius: 240 },
  { x: 610, z: -380, radius: 100 }
];

const TOWER_HEIGHT = 27;
const BLOCK_HEIGHT = 13;
const OLD_TOWN_MAX_HEIGHT = 12.5;
const CACILHAS_MAX_HEIGHT = 15.5;
const BLOCK_MIN_AREA = 180;
const BLOCK_MIN_COMPACTNESS = 0.55;

const FLOOR_TARGET = [3.4, 3.3, 2.95, 3.0];
const MIN_FLOOR = 2.7;
const MAX_FLOOR = 4.2;
const BAY_WIDTH = [3.0, 3.1, 3.1, 3.0];
const DEFAULT_YEAR = 1930;

const inZone = (zones, x, z) => zones.some((zone) => Math.hypot(x - zone.x, z - zone.z) <= zone.radius);

function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

function footprintShape(b) {
  if (!b.polygons?.length) return { area: 0, compactness: 0 };
  let area = 0, boxArea = 0;
  for (const polygon of b.polygons) {
    area += ringArea(polygon.outer) - polygon.holes.reduce((n, ring) => n + ringArea(ring), 0);
    const xs = polygon.outer.map((p) => p.x), zs = polygon.outer.map((p) => p.z);
    boxArea += (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
  }
  return { area, compactness: boxArea > 0 ? area / boxArea : 0 };
}

// The family of a building: its decade where the survey has one (the bake default is not data), then its zone, height
// and footprint, with a seeded coin for the low houses outside the two historic zones
function familyOf(b) {
  const { cx, cz, height, year } = b;
  if (year > 0 && year !== DEFAULT_YEAR) {
    if (year < 1900) return FAMILY.oldTown;
    if (year >= 1950 && year < 1990) return FAMILY.block;
    if (year >= 1990) return FAMILY.tower;
  }
  if (height >= TOWER_HEIGHT) return FAMILY.tower;
  if (inZone(OLD_TOWN_ZONES, cx, cz)) return height <= OLD_TOWN_MAX_HEIGHT ? FAMILY.oldTown : FAMILY.block;
  if (inZone(CACILHAS_ZONES, cx, cz)) return height <= CACILHAS_MAX_HEIGHT ? FAMILY.cacilhas : FAMILY.block;
  if (height >= BLOCK_HEIGHT) return FAMILY.block;
  const { area, compactness } = footprintShape(b);
  if (height >= 9 && area >= BLOCK_MIN_AREA && compactness >= BLOCK_MIN_COMPACTNESS) return FAMILY.block;
  const coin = mulberry32(Math.round(cx * 13 + cz * 7) ^ 0x46414d49)();
  return coin < 0.5 ? FAMILY.cacilhas : FAMILY.oldTown;
}

// The storey height that divides the building's baked height into whole storeys closest to its family's own
function floorHeightOf(family, height) {
  let levels = Math.max(1, Math.round(height / FLOOR_TARGET[family]));
  while (height / levels > MAX_FLOOR) levels++;
  while (levels > 1 && height / levels < MIN_FLOOR) levels--;
  return height / levels;
}

const bayWidthOf = (family) => BAY_WIDTH[family];

export { FAMILY, familyOf, floorHeightOf, bayWidthOf, footprintShape };
