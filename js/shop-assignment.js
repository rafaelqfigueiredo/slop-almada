import { polygonContains } from './building-collision.js';
import { shopsAlong, shopAt } from './building-details.js';
import { shopsNear, registerShopName, rowToPick } from './shop-names.js';
import { hoursFor, setSlotHours } from './opening-hours.js';

const MIN_SHOP_WIDTH = 2.4;
const NEAR_WALL = 3;
const MAX_SLOT_DISTANCE = 14;
const OUTSIDE_PROBE = 1.2;

function distanceToRing(ring, x, z) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x, dz = b.z - a.z, lengthSq = dx * dx + dz * dz;
    const t = lengthSq ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
    best = Math.min(best, Math.hypot(a.x + dx * t - x, a.z + dz * t - z));
  }
  return best;
}

const belongsTo = (polygons, x, z) => polygons.some((p) => polygonContains(p, x, z) || distanceToRing(p.outer, x, z) <= NEAR_WALL);

function shopSlots(polygons, neighbours) {
  const slots = [];
  for (const polygon of polygons) {
    const ring = polygon.outer.slice();
    if (ring.length > 1 && ring[0].x === ring[ring.length - 1].x && ring[0].z === ring[ring.length - 1].z) ring.pop();
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b.x - a.x, dz = b.z - a.z, width = Math.hypot(dx, dz);
      if (!width) continue;
      const units = shopsAlong(width);
      if (width / units < MIN_SHOP_WIDTH) continue;
      const nx = dz / width, nz = -dx / width;
      for (let u = 0; u < units; u++) {
        const x = a.x + dx * (u + 0.5) / units, z = a.z + dz * (u + 0.5) / units;
        const probes = [1, -1].map((side) => ({ x: x + nx * OUTSIDE_PROBE * side, z: z + nz * OUTSIDE_PROBE * side }));
        const covered = (p) => polygons.some((q) => polygonContains(q, p.x, p.z)) || neighbours.some((r) => r.height > 0 && r.polygons.some((q) => polygonContains(q, p.x, p.z)));
        const open = probes.some((p) => !covered(p));
        if (open) slots.push({ x, z, key: shopAt(x, z).shop });
      }
    }
  }
  return slots;
}

// Does a real (OpenStreetMap) shop or service lie in or against this building?
export function hasRealShop(building) {
  const radius = Math.hypot(building.maxX - building.minX, building.maxZ - building.minZ) / 2 + NEAR_WALL;
  return shopsNear(building.cx, building.cz, radius).some((s) => belongsTo(building.polygons, s.x, s.z));
}

export function assignShopNames(building, neighbours = []) {
  const { polygons } = building;
  const radius = Math.hypot(building.maxX - building.minX, building.maxZ - building.minZ) / 2 + NEAR_WALL;
  const shops = shopsNear(building.cx, building.cz, radius).filter((s) => belongsTo(polygons, s.x, s.z));
  if (!shops.length) return null;
  const slots = shopSlots(polygons, neighbours);
  const pairs = [];
  shops.forEach((shop, i) => slots.forEach((slot, j) => {
    const distance = Math.hypot(shop.x - slot.x, shop.z - slot.z);
    if (distance <= MAX_SLOT_DISTANCE) pairs.push({ i, j, distance });
  }));
  pairs.sort((p, q) => p.distance - q.distance);
  const usedShops = new Set(), usedSlots = new Set(), picks = new Map();
  for (const { i, j } of pairs) {
    if (usedShops.has(i) || usedSlots.has(j) || picks.has(slots[j].key)) continue;
    const row = registerShopName(shops[i].name);
    usedShops.add(i);
    if (row < 0) continue;
    usedSlots.add(j);
    picks.set(slots[j].key, rowToPick(row));
    const hours = hoursFor(shops[i].name, shops[i].x, shops[i].z);
    if (hours !== null) setSlotHours(slots[j].key, hours);
  }
  return picks.size ? picks : null;
}
