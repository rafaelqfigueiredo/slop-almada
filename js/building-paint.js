import { mulberry32 } from './random.js';

const BLUE = 0x2f5f94;
const NAVY = 0x2e4a6d;
const GREEN = 0x34584a;
const BROWN = 0x6a4331;
const OXBLOOD = 0x7a3b2e;
const CREAM = 0xf1ebdc;
const GREY = 0x6d7478;

// Ordered round a colour wheel, so that wall colours a few steps apart stay harmonious
const PLASTERS = [
  { name: 'white', wall: 0xfaf7ee, light: true, accents: [BLUE, GREEN, 0xc9923f, GREY] },
  { name: 'pale blue', wall: 0xbad3e8, accents: [CREAM, NAVY, 0xf1ede2] },
  { name: 'pale green', wall: 0xc6ddbd, accents: [CREAM, GREEN, 0xf1ede2] },
  { name: 'cream', wall: 0xf5ead0, light: true, accents: [BLUE, OXBLOOD, GREEN, BROWN] },
  { name: 'yellow', wall: 0xf0cf70, accents: [CREAM, BLUE, GREEN] },
  { name: 'ochre', wall: 0xdfaa63, accents: [CREAM, BROWN, OXBLOOD] },
  { name: 'salmon', wall: 0xecaa94, accents: [CREAM, OXBLOOD, NAVY] }
];

const FRAMES = { green: 0, white: 1, brown: 2 };
const BANDS = { none: 0, base: 1, quoins: 2, both: 3 };
const AZULEJO = { none: 0, blueWhole: 1, greenWhole: 2, blueLower: 3, greenLower: 4 };

const STREET_CELL = 40;
const STREET_PALETTE_SIZE = 4;
const MIN_TILED_HEIGHT = 6;

function hashCell(ix, iz) {
  let h = Math.imul(ix, 0x9e3779b1) ^ Math.imul(iz, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// A street's mood: the first plaster of a short run of neighbouring colours that its buildings pick from
function streetStart(cx, cz) {
  return Math.floor(hashCell(Math.floor(cx / STREET_CELL), Math.floor(cz / STREET_CELL)) * PLASTERS.length);
}

function pick(list, value) {
  return list[Math.min(Math.floor(value * list.length), list.length - 1)];
}

// The paint of the building at cx, cz (a pure function of its place); `avoid` lists plaster indices of touching
// neighbours, which the building steps past so that a row of houses does not repeat one colour
function paintBuilding({ cx, cz, height }, avoid = []) {
  const rand = mulberry32(Math.round(cx * 31 + cz * 17) ^ 0x50415054);
  const runStart = streetStart(cx, cz);
  const wild = rand() < 0.1;
  let plaster = wild ? Math.floor(rand() * PLASTERS.length)
    : (runStart + Math.floor(rand() * STREET_PALETTE_SIZE)) % PLASTERS.length;
  for (let step = 0; step < PLASTERS.length && avoid.includes(plaster); step++) plaster = (plaster + 1) % PLASTERS.length;
  const { wall, accents, light } = PLASTERS[plaster];

  const tiledRoll = rand();
  const blue = rand() < 0.65;
  let azulejo = AZULEJO.none;
  if (height >= MIN_TILED_HEIGHT) {
    if (tiledRoll < 0.05) azulejo = blue ? AZULEJO.blueWhole : AZULEJO.greenWhole;
    else if (tiledRoll < 0.085) azulejo = blue ? AZULEJO.blueLower : AZULEJO.greenLower;
  }

  const bandRoll = rand();
  const band = azulejo ? BANDS.none : bandRoll < 0.35 ? BANDS.none : bandRoll < 0.7 ? BANDS.base : bandRoll < 0.85 ? BANDS.quoins : BANDS.both;
  const accent = pick(accents, rand());

  const frameChoices = light ? [FRAMES.green, FRAMES.green, FRAMES.brown] : [FRAMES.green, FRAMES.brown, FRAMES.white, FRAMES.white];
  const frame = azulejo ? pick([FRAMES.green, FRAMES.brown], rand()) : pick(frameChoices, rand());
  const shutters = rand() < 0.4 ? 1 : 0;

  return { plaster, wall, accent: azulejo ? CREAM : accent, style: [azulejo, frame, band, shutters] };
}

export { paintBuilding, PLASTERS, AZULEJO, BANDS, FRAMES };
