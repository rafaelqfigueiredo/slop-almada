import { mulberry32 } from './random.js';
import { FAMILY, familyOf, floorHeightOf, bayWidthOf } from './building-family.js';
import { storeyHeight } from './building-levels.js';

const STONE = 0xbfb4a7;
const OCHRE = 0xc7a774;
const MUSTARD = 0xc0a040;
const SLATE_BLUE = 0x5d6e7c;
const WARM_GREY = 0x8e8c86;
const PALE_GREY = 0xc1c8cb;
const TURQUOISE = 0x61a8bf;
const TEAL = 0x37969f;
const MOSS = 0x578f60;
const RUST = 0x8c6f5e;
const DARK_SLATE = 0x4a5560;

// Every wall colour sits in one family's list; `accents` are the plinth colours of the houses, the horizontal bands of
// the blocks and the spandrels of the towers. Within a family the colours run round the wheel so that the few a street
// picks from stay harmonious
const PLASTERS = [
  { family: FAMILY.oldTown, name: 'whitewash', wall: 0xeeeee8, accents: [OCHRE, MUSTARD, SLATE_BLUE, WARM_GREY] },
  { family: FAMILY.oldTown, name: 'pale cream', wall: 0xe4d6b8, accents: [OCHRE, SLATE_BLUE, WARM_GREY] },
  { family: FAMILY.oldTown, name: 'old ochre', wall: 0xd6b57c, accents: [STONE, WARM_GREY, SLATE_BLUE] },
  { family: FAMILY.oldTown, name: 'pale pink', wall: 0xebcfd0, accents: [WARM_GREY, STONE, SLATE_BLUE] },
  { family: FAMILY.oldTown, name: 'grey blue', wall: 0xb9c6cf, accents: [STONE, OCHRE, WARM_GREY] },
  { family: FAMILY.oldTown, name: 'limewash', wall: 0xf2efe4, accents: [MUSTARD, OCHRE, SLATE_BLUE] },
  { family: FAMILY.cacilhas, name: 'sky blue', wall: 0x9cc4de, accents: [PALE_GREY, STONE, WARM_GREY] },
  { family: FAMILY.cacilhas, name: 'mint', wall: 0xbcd8c3, accents: [PALE_GREY, STONE, SLATE_BLUE] },
  { family: FAMILY.cacilhas, name: 'butter', wall: 0xefd9a8, accents: [PALE_GREY, STONE, WARM_GREY] },
  { family: FAMILY.cacilhas, name: 'rose', wall: 0xefd0d3, accents: [PALE_GREY, WARM_GREY, STONE] },
  { family: FAMILY.cacilhas, name: 'salmon', wall: 0xeab8a3, accents: [PALE_GREY, STONE, WARM_GREY] },
  { family: FAMILY.cacilhas, name: 'chalk', wall: 0xf1eee4, accents: [PALE_GREY, STONE, WARM_GREY] },
  { family: FAMILY.cacilhas, name: 'white', wall: 0xf6f3ea, accents: [PALE_GREY, STONE, SLATE_BLUE] },
  { family: FAMILY.block, name: 'sand', wall: 0xe6dfcf, accents: [TURQUOISE, RUST, WARM_GREY, DARK_SLATE] },
  { family: FAMILY.block, name: 'weathered grey', wall: 0xd9d5ca, accents: [TURQUOISE, TEAL, RUST] },
  { family: FAMILY.block, name: 'tan', wall: 0xd3c4a2, accents: [RUST, DARK_SLATE, MOSS] },
  { family: FAMILY.block, name: 'blue grey', wall: 0xdbe5ea, accents: [TURQUOISE, TEAL, WARM_GREY] },
  { family: FAMILY.block, name: 'refurbished salmon', wall: 0xe0a898, accents: [WARM_GREY, RUST, TEAL] },
  { family: FAMILY.block, name: 'refurbished mint', wall: 0xb5d6c0, accents: [TEAL, MOSS, WARM_GREY] },
  { family: FAMILY.block, name: 'cream render', wall: 0xf0e9d8, accents: [TURQUOISE, RUST, MOSS] },
  { family: FAMILY.tower, name: 'beige', wall: 0xe0dbcd, accents: [DARK_SLATE, 0xc46a2a, 0xd9b34a] },
  { family: FAMILY.tower, name: 'grey green', wall: 0xa9b9a5, accents: [DARK_SLATE, 0xe8d8c8] },
  { family: FAMILY.tower, name: 'off white', wall: 0xe8dccd, accents: [DARK_SLATE, 0xc46a2a, 0x5fa05b] },
  { family: FAMILY.tower, name: 'light grey', wall: 0xe2e4e1, accents: [DARK_SLATE, TEAL, 0xd9b34a] }
];

const FRAMES = { green: 0, white: 1, brown: 2, aluminium: 3 };
const BANDS = { none: 0, base: 1, quoins: 2, both: 3, slabs: 4 };
const AZULEJO = { none: 0, blueWhole: 1, greenWhole: 2, blueLower: 3, greenLower: 4 };
const SHUTTERS = { none: 0, external: 1, rollerBox: 2 };
const BALCONIES = { iron: 0, loggia: 1, slab: 2, varanda: 3 };
const DETAIL_FLAGS = { registo: 4, squareDoor: 8 };

const STREET_CELL = 40;
const STREET_PALETTE_SIZE = 4;
const MIN_TILED_HEIGHT = 6;
const WHOLE_TILED = 0.006;
const LOWER_TILED = 0.01;

const PLASTERS_OF = Object.values(FAMILY).map((family) =>
  PLASTERS.map((plaster, index) => (plaster.family === family ? index : -1)).filter((index) => index >= 0));

function hashCell(ix, iz) {
  let h = Math.imul(ix, 0x9e3779b1) ^ Math.imul(iz, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// A street's mood: the first plaster of a short run of neighbouring colours that its buildings pick from
function streetStart(cx, cz, count) {
  return Math.floor(hashCell(Math.floor(cx / STREET_CELL), Math.floor(cz / STREET_CELL)) * count);
}

function pick(list, value) {
  return list[Math.min(Math.floor(value * list.length), list.length - 1)];
}

function frameFor(family, rand) {
  const roll = rand();
  if (family === FAMILY.tower) return FRAMES.aluminium;
  if (family === FAMILY.block) return roll < 0.6 ? FRAMES.white : roll < 0.85 ? FRAMES.aluminium : FRAMES.brown;
  return roll < 0.82 ? FRAMES.white : roll < 0.94 ? FRAMES.brown : FRAMES.green;
}

function bandFor(family, rand) {
  const roll = rand();
  if (family === FAMILY.tower) return BANDS.slabs;
  if (family === FAMILY.block) return roll < 0.55 ? BANDS.slabs : BANDS.none;
  return roll < 0.12 ? BANDS.none : roll < 0.8 ? BANDS.base : roll < 0.9 ? BANDS.quoins : BANDS.both;
}

function shuttersFor(family, rand) {
  const roll = rand();
  if (family === FAMILY.block) return roll < 0.8 ? SHUTTERS.rollerBox : SHUTTERS.none;
  if (family === FAMILY.tower) return SHUTTERS.none;
  return roll < 0.07 ? SHUTTERS.external : SHUTTERS.none;
}

function detailFor(family, rand) {
  let code = 0;
  if (family === FAMILY.block) code = pick([BALCONIES.loggia, BALCONIES.slab, BALCONIES.varanda, BALCONIES.varanda, BALCONIES.slab], rand());
  else rand();
  const registo = family <= FAMILY.cacilhas && rand() < (family === FAMILY.oldTown ? 0.4 : 0.12);
  const squareDoor = family <= FAMILY.cacilhas ? rand() < 0.8 : rand() < 0.3;
  return code + (registo ? DETAIL_FLAGS.registo : 0) + (squareDoor ? DETAIL_FLAGS.squareDoor : 0);
}

// The paint of the building at cx, cz (a pure function of its place); `avoid` lists plaster indices of touching
// neighbours, which the building steps past so that a row of houses does not repeat one colour. A surveyed
// `override` (building-overrides.js) pins any of the dice to the building's real look
function paintBuilding(b, avoid = [], family = familyOf(b), override = null) {
  const { cx, cz, height } = b;
  const rand = mulberry32(Math.round(cx * 31 + cz * 17) ^ 0x50415054);
  const candidates = PLASTERS_OF[family];
  const runStart = streetStart(cx, cz, candidates.length);
  const wild = rand() < 0.1;
  let slot = wild ? Math.floor(rand() * candidates.length)
    : (runStart + Math.floor(rand() * Math.min(STREET_PALETTE_SIZE, candidates.length))) % candidates.length;
  for (let step = 0; step < candidates.length && avoid.includes(candidates[slot]); step++) slot = (slot + 1) % candidates.length;
  const plaster = candidates[slot];
  const { wall, accents } = PLASTERS[plaster];

  const tiledRoll = rand();
  const blue = rand() < 0.65;
  let azulejo = AZULEJO.none;
  if (height >= MIN_TILED_HEIGHT && family <= FAMILY.cacilhas) {
    if (tiledRoll < WHOLE_TILED) azulejo = blue ? AZULEJO.blueWhole : AZULEJO.greenWhole;
    else if (tiledRoll < WHOLE_TILED + LOWER_TILED) azulejo = blue ? AZULEJO.blueLower : AZULEJO.greenLower;
  }
  azulejo = override?.azulejo ?? (override?.wall !== undefined ? AZULEJO.none : azulejo);

  const band = azulejo ? BANDS.none : bandFor(family, rand);
  const accent = pick(accents, rand());
  const frame = azulejo ? FRAMES.white : frameFor(family, rand);
  const shutters = shuttersFor(family, rand);
  const detail = detailFor(family, rand);

  return {
    plaster,
    wall: override?.wall ?? wall,
    accent: override?.accent ?? (azulejo ? 0xf1ebdc : accent),
    family: family,
    style: [azulejo, override?.frame ?? frame, override?.band ?? band, override?.shutters ?? shutters],
    look: [family, storeyHeight(b, floorHeightOf(family, height)), bayWidthOf(family), detail]
  };
}

export { paintBuilding, PLASTERS, AZULEJO, BANDS, FRAMES, SHUTTERS, BALCONIES, DETAIL_FLAGS };
