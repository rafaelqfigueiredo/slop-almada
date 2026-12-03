import { FAMILY } from './building-family.js';

// Hand-surveyed looks for real places, so their streets read like the town they copy.
// Each entry is keyed by the OpenStreetMap way id of the building; x and z are the way's
// footprint bounding-box centre in the world frame, the same centre building-geodata bakes,
// and the runtime match is by that centre (the baked file does not carry ids).
// Colours are palette anchors read off the facade study and the reference notes, not copies
// of any imagery. Fields beyond id, x, z are optional: family, wall, accent, azulejo, frame,
// band, shutters and storefronts override the painted dice one by one.

const WHITE = 0xf6f3ea;
const CHALK = 0xf1eee4;
const CREAM = 0xe4d6b8;
const BUTTER = 0xe8c17f;
const JADE = 0x5c9a68;
const RENDER_WHITE = 0xf2f0ea;
const SALMON_BLOCK = 0xd9ab91;
const PALE_GREY = 0xc1c8cb;
const STONE = 0xbfb4a7;
const WARM_GREY = 0x8e8c86;

const CACILHAS = FAMILY.cacilhas;
const BLOCK = FAMILY.block;

const OVERRIDES = [
  // Largo Alfredo Dinis, the Cacilhas ferry square: the butter-yellow corner restaurant with
  // its jade neighbour up Rua Carvalho Freirinha, and the white and cream rows around the square
  { id: 270859694, x: 468.9, z: -416.9, family: CACILHAS, wall: BUTTER, accent: PALE_GREY, storefronts: true },
  { id: 270859709, x: 464.1, z: -414.4, family: CACILHAS, wall: JADE, accent: PALE_GREY },
  { id: 270859703, x: 460.5, z: -411.6, family: CACILHAS, wall: WHITE, accent: STONE },
  { id: 1123954090, x: 458.0, z: -409.9, family: CACILHAS, wall: CHALK, accent: STONE },
  { id: 271099950, x: 457.4, z: -420.7, family: CACILHAS, wall: WHITE, accent: PALE_GREY, storefronts: true },
  { id: 1123954089, x: 453.0, z: -436.0, family: CACILHAS, wall: CREAM, accent: STONE },
  { id: 271099952, x: 457.8, z: -441.1, family: CACILHAS, wall: WHITE, accent: STONE, storefronts: true },
  { id: 271099953, x: 457.7, z: -448.7, family: CACILHAS, wall: CHALK, accent: WARM_GREY, storefronts: true },
  { id: 271099949, x: 450.6, z: -459.7, family: CACILHAS, wall: WHITE, accent: PALE_GREY, storefronts: true },
  { id: 271099954, x: 444.4, z: -446.7, family: CACILHAS, wall: CREAM, accent: STONE },
  { id: 271730069, x: 436.8, z: -464.9, family: CACILHAS, wall: CHALK, accent: STONE },
  { id: 271099946, x: 443.7, z: -472.2, family: CACILHAS, wall: WHITE, accent: PALE_GREY, storefronts: true },
  { id: 271099947, x: 434.8, z: -483.7, family: CACILHAS, wall: BUTTER, accent: PALE_GREY, storefronts: true },
  { id: 270859704, x: 449.2, z: -400.3, family: CACILHAS, wall: WHITE, accent: STONE, storefronts: true },
  { id: 270859708, x: 455.9, z: -388.0, family: CACILHAS, wall: CREAM, accent: STONE },
  { id: 146229309, x: 478.4, z: -372.0, family: CACILHAS, wall: WHITE, accent: STONE },
  { id: 146229326, x: 489.6, z: -367.3, family: CACILHAS, wall: CHALK, accent: STONE },
  { id: 146229324, x: 472.8, z: -367.1, family: CACILHAS, wall: CREAM, accent: STONE },
  { id: 146229312, x: 467.2, z: -363.6, family: CACILHAS, wall: WHITE, accent: PALE_GREY },
  { id: 146229323, x: 463.3, z: -360.2, family: CACILHAS, wall: CHALK, accent: STONE },
  { id: 271588950, x: 529.1, z: -470.3, wall: CHALK, accent: PALE_GREY, storefronts: true },
  { id: 1123954086, x: 541.3, z: -498.7, wall: WHITE, accent: PALE_GREY },
  { id: 39627722, x: 493.5, z: -502.0, wall: 0xf0f3f4, accent: 0x3a79b8, storefronts: true },
  { id: 1553963584, x: 443.9, z: -501.0, wall: WHITE, accent: PALE_GREY },

  // Praça São João Baptista: white rendered slabs ringing the civic square, one warm block among them
  { id: 107135095, x: -380.5, z: 527.1, family: BLOCK, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 148941794, x: -397.1, z: 535.5, family: BLOCK, wall: 0xeef0ee, accent: PALE_GREY },
  { id: 248105803, x: -414.6, z: 529.4, family: BLOCK, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 396245750, x: -305.1, z: 469.8, family: BLOCK, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 396245758, x: -296.4, z: 485.2, family: BLOCK, wall: 0xeef0ee, accent: PALE_GREY },
  { id: 396245751, x: -309.6, z: 453.8, family: BLOCK, wall: SALMON_BLOCK, accent: WARM_GREY },
  { id: 1555187701, x: -384.6, z: 409.2, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 194664539, x: -408.8, z: 462.2, wall: WHITE, accent: STONE },
  { id: 107135065, x: -348.8, z: 423.3, family: BLOCK, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 107135063, x: -329.7, z: 417.5, wall: 0xeef0ee, accent: PALE_GREY },
  { id: 225786488, x: -292.5, z: 445.1, family: BLOCK, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 1462961455, x: -285.0, z: 486.4, wall: 0xeef0ee, accent: PALE_GREY },
  { id: 248449286, x: -403.5, z: 435.7, wall: RENDER_WHITE, accent: PALE_GREY },
  { id: 248449288, x: -380.4, z: 423.6, wall: CHALK, accent: STONE },
  { id: 248105805, x: -422.2, z: 513.8, wall: WHITE, accent: PALE_GREY },
  { id: 248105808, x: -422.7, z: 544.6, wall: CREAM, accent: PALE_GREY }
];

const CELL = 8;
const MAX_CENTRE_DRIFT = 3;

const cellKey = (x, z) => `${Math.round(x / CELL)},${Math.round(z / CELL)}`;
const byCell = new Map();
for (const override of OVERRIDES) {
  const key = cellKey(override.x, override.z);
  if (!byCell.has(key)) byCell.set(key, []);
  byCell.get(key).push(override);
}

// The override of the building whose baked bounding-box centre lies at the surveyed one
function overrideFor(b) {
  const ix = Math.round(b.cx / CELL), iz = Math.round(b.cz / CELL);
  let best = null, bestDistance = MAX_CENTRE_DRIFT;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (const override of byCell.get(`${ix + dx},${iz + dz}`) ?? []) {
        const distance = Math.hypot(override.x - b.cx, override.z - b.cz);
        if (distance <= bestDistance) { bestDistance = distance; best = override; }
      }
    }
  }
  return best;
}

export { OVERRIDES, overrideFor };
