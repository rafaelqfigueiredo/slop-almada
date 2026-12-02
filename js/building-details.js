import { polygonContains, polygonBoxOverlaps } from './building-collision.js';
import { groundHeight } from './terrain.js';
import { runOrigin, maxRiseOf } from './building-foundations.js';
import { GENERIC_ROWS, rowToPick } from './shop-names.js';
import { FAMILY } from './building-family.js';

// Shop walls split into equal shops of about 7.5 m: building-footprints.js draws each with the storefront material,
// and the awnings hang on the same shops
const shopsAlong = (wallLength) => Math.max(Math.round(wallLength / 7.5), 1);
// How far an awning reaches out over the sidewalk
const AWNING_PROJECTION = 1.4;

// Who keeps the shop centred at x, z on its wall, so that its storefront (building-footprints.js) and the awning hung
// on it (storefront-details.js) agree. `shop` tells shops apart (their middles on a quarter-metre grid), `namePick`
// (0..1) chooses the name, `seed` (0..999) the rest of the look, and lit shops keep their lights on day and night while
// the others pull their roll-down gates in the evening. `namePick` sits in the middle of the name's row in the sign
// atlas, so the shader's float maths picks the same name as JS: one of the generic shops, or the real name `names`
// (shop-assignment.js: name picks by shop key) gives this shop.
function shopAt(x, z, names) {
  const ix = Math.round(x * 4), iz = Math.round(z * 4);
  let h = Math.imul(ix, 0x9e3779b1) ^ Math.imul(iz, 0x85ebca77);
  const next = () => {
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  const shop = ix + ',' + iz;
  const generic = rowToPick(Math.floor(next() * GENERIC_ROWS));
  return { shop, namePick: names?.get(shop) ?? generic, seed: Math.floor(next() * 1000), lit: next() < 0.72 };
}

function boxCorners(x, z, w, d, cs, sn) {
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) =>
    ({ x: x + u * cs + v * sn, z: z - u * sn + v * cs }));
}

// Corners alone miss concave notches and holes enclosed by the rectangle.
function containsBox(polygon, x, z, w, d, cs, sn) {
  if (!boxCorners(x, z, w, d, cs, sn).every((p) => polygonContains(polygon, p.x, p.z))) return false;
  const hx = w / 2, hz = d / 2;
  for (const ring of [polygon.outer, ...polygon.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const ax = (a.x - x) * cs - (a.z - z) * sn, az = (a.x - x) * sn + (a.z - z) * cs;
      const bx = (b.x - x) * cs - (b.z - z) * sn, bz = (b.x - x) * sn + (b.z - z) * cs;
      if (Math.abs(ax) < hx && Math.abs(az) < hz) return false;
      for (const u of [-hx, hx]) {
        const t = (u - ax) / (bx - ax);
        if (t >= 0 && t <= 1 && Math.abs(az + (bz - az) * t) < hz) return false;
      }
      for (const v of [-hz, hz]) {
        const t = (v - az) / (bz - az);
        if (t >= 0 && t <= 1 && Math.abs(ax + (bx - ax) * t) < hx) return false;
      }
    }
  }
  return true;
}


const PARAPETS = {
  [FAMILY.oldTown]: { h: 0.35, d: 0.2 },
  [FAMILY.cacilhas]: { h: 0.4, d: 0.2 },
  [FAMILY.block]: { h: 0.5, d: 0.2 },
  [FAMILY.tower]: { h: 0.9, d: 0.2 }
};
const parapetFor = (family) => PARAPETS[family] ?? PARAPETS[FAMILY.block];
const CHIMNEY_CHANCE = { [FAMILY.oldTown]: [0.85, 0.35], [FAMILY.cacilhas]: [0.6, 0.2] };

// Chimneys stand on the ridge of a pitched roof, which is where their stacks clear it
function placeRidgeChimneys(b, detail, rand) {
  const [r0, r1] = b.roof.ridge;
  const roofY = b.height + 0.22 + (b.baseY ?? 0);
  const ry = Math.atan2(r1.x - r0.x, r1.z - r0.z) - Math.PI / 2;
  const chances = CHIMNEY_CHANCE[b.family] ?? [0.5, 0.1];
  const length = Math.hypot(r1.x - r0.x, r1.z - r0.z);
  chances.forEach((chance, index) => {
    if (rand() > chance) return;
    const t = length < 1.5 ? 0.5 : index ? 0.7 + rand() * 0.15 : 0.15 + rand() * 0.2;
    const w = 0.5 + rand() * 0.2, d = 0.5 + rand() * 0.2;
    detail.chimneys.push({ x: r0.x + (r1.x - r0.x) * t, y: roofY + b.roof.rise - 0.25, z: r0.z + (r1.z - r0.z) * t,
      w, d, h: 1.2 + rand() * 0.8, ry });
  });
}

// Flat roofs of the blocks and towers: the lift motor room, a few vents and the odd aerial mast
function placeRoofClutter(b, detail, rand, roofSpot) {
  if (b.family <= FAMILY.cacilhas) {
    const spot = rand() < 0.6 ? roofSpot(0.6, 0.6) : null;
    if (spot) detail.chimneys.push({ ...spot, w: 0.6, d: 0.6, h: 1.4 });
    return;
  }
  const tower = b.family === FAMILY.tower;
  const liftSize = tower ? 4.2 : 3.2;
  const lift = roofSpot(liftSize, liftSize);
  if (lift) detail.chimneys.push({ ...lift, w: liftSize, d: liftSize, h: 2.4 });
  for (let i = Math.floor(rand() * 4); i > 0; i--) {
    const w = 0.7 + rand() * 0.5, d = 0.7 + rand() * 0.5, spot = roofSpot(w, d);
    if (spot) detail.chimneys.push({ ...spot, w, d, h: 0.6 + rand() * 0.6 });
  }
  if (rand() < 0.5) {
    const spot = roofSpot(0.08, 0.08);
    if (spot) detail.chimneys.push({ ...spot, w: 0.08, d: 0.08, h: 2.2 + rand() * 1.8 });
  }
}

// `groundFloor`: the height of the building's shop fronts, the top of its storefronts
function addBuildingDetails(b, detail, { rand, neighbours, groundFloor }) {
  const roofY = b.height + 0.22;
  const baseY = b.baseY ?? 0;
  const streetReserves = [];
  const edges = b.polygons.flatMap((polygon) => polygon.outer.map((a, i, ring) => {
    const c = ring[(i + 1) % ring.length], dx = c.x - a.x, dz = c.z - a.z;
    const length = Math.hypot(dx, dz);
    return { x: (a.x + c.x) / 2, z: (a.z + c.z) / 2, nx: dz / length, nz: -dx / length, length, polygon };
  })).filter((edge) => edge.length >= 4).sort((a, b) => b.length - a.length);
  if (!edges.length || b.height < 6) return streetReserves;

  function blocked(x, z, w, d, cs, sn, roof = false) {
    return neighbours.some((r) => (!roof || (r.polygons !== b.polygons && (r.height ?? Infinity) > roofY - 0.1))
      && r.polygons.some((p) => polygonBoxOverlaps(p, x, z, w / 2, d / 2, cs, sn)));
  }

  const pitched = Boolean(b.roof);
  if (!pitched) {
    const parapet = parapetFor(b.family);
    for (const e of edges.slice(0, 16)) {
      const x = e.x - e.nx * parapet.d / 2, z = e.z - e.nz * parapet.d / 2;
      const cs = -e.nz, sn = -e.nx;
      if (blocked(e.x - e.nx * 0.1, e.z - e.nz * 0.1, e.length - 0.1, 0.65, cs, sn, true)) continue;
      detail.cornices.push({ x, y: roofY + baseY + parapet.h * 0.6, z, w: e.length - 0.1, h: parapet.h, d: parapet.d,
        ry: Math.atan2(sn, cs) });
    }
  }

  const ringArea = (ring) => Math.abs(ring.reduce((n, a, i) => {
    const c = ring[(i + 1) % ring.length];
    return n + a.x * c.z - c.x * a.z;
  }, 0));
  const area = (p) => ringArea(p.outer) - p.holes.reduce((n, ring) => n + ringArea(ring), 0);
  const polygon = b.polygons.reduce((a, c) => area(a) > area(c) ? a : c);
  const edge = edges.find((e) => e.polygon === polygon);
  if (edge) {
    const cs = -edge.nz, sn = -edge.nx, ry = Math.atan2(sn, cs);
    const us = polygon.outer.map((p) => (p.x - b.cx) * cs - (p.z - b.cz) * sn);
    const vs = polygon.outer.map((p) => (p.x - b.cx) * sn + (p.z - b.cz) * cs);
    const minU = Math.min(...us), maxU = Math.max(...us), minV = Math.min(...vs), maxV = Math.max(...vs);
    const occupied = [];
    function roofSpot(w, d) {
      if (maxU - minU < w + 1 || maxV - minV < d + 1) return null;
      for (let i = 0; i < 8; i++) {
        const u = minU + w / 2 + 0.5 + rand() * (maxU - minU - w - 1);
        const v = minV + d / 2 + 0.5 + rand() * (maxV - minV - d - 1);
        const x = b.cx + u * cs + v * sn, z = b.cz - u * sn + v * cs;
        if (!containsBox(polygon, x, z, w + 0.6, d + 0.6, cs, sn) || blocked(x, z, w, d, cs, sn, true)
          || occupied.some((p) => polygonBoxOverlaps(p, x, z, w / 2 + 0.3, d / 2 + 0.3, cs, sn))) continue;
        occupied.push({ outer: boxCorners(x, z, w, d, cs, sn), holes: [] });
        return { x, y: roofY + baseY, z, ry };
      }
      return null;
    }
    if (pitched) placeRidgeChimneys(b, detail, rand);
    else placeRoofClutter(b, detail, rand, roofSpot);
  }

  let count = 0;
  for (const e of edges) {
    const units = shopsAlong(e.length), unit = e.length / units;
    for (let i = 0; i < units && count < 4; i++) {
      if (rand() > 0.3) continue;
      const u = (i + 0.5) * unit - e.length / 2, d = Math.min(8.5, unit - 0.5);
      const x = e.x - e.nz * u, z = e.z + e.nx * u, cs = e.nx, sn = -e.nz;
      // Keep storefronts out of courtyards and away from neighbouring walls.
      if (blocked(x + e.nx * 2.65, z + e.nz * 2.65, 5.2, d + 0.4, cs, sn)) continue;
      const ry = Math.atan2(sn, cs);
      if (!b.storefronts) continue;
      // A shed awning hung at the top of the shop front, as wide as the shop; x/z is the centre of its footprint
      const w = AWNING_PROJECTION;
      const tx = -e.nz * unit / 2, tz = e.nx * unit / 2;
      const origin = runOrigin(groundHeight, x - tx, z - tz, x + tx, z + tz, baseY, maxRiseOf(b.height, groundFloor));
      const item = {
        x: x + e.nx * w / 2, y: groundFloor - 0.05 + origin, z: z + e.nz * w / 2, w, d, ry, ...shopAt(x, z, b.shopNames),
        colorIdx: Math.floor(rand() * 8), stripes: rand() < 0.25, backlit: rand() < 0.35,
        // Half of them also hang a projecting blade sign at one end of the shop
        blade: rand() < 0.5 ? (rand() < 0.5 ? -1 : 1) : 0
      };
      detail.awnings.push(item);
      const outer = boxCorners(item.x, item.z, item.w, item.d, cs, sn);
      const xs = outer.map((p) => p.x), zs = outer.map((p) => p.z);
      const reserve = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs),
        height: 0, polygons: [{ outer, holes: [] }] };
      streetReserves.push(reserve);
      neighbours.push(reserve);
      count++;
    }
    if (count === 4) break;
  }
  return streetReserves;
}

export { addBuildingDetails, shopsAlong, shopAt, AWNING_PROJECTION };
