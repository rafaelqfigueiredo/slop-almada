import { TERRAIN_GRID as SOURCE_GRID } from './terrain-geodata.js';
import { STREETS, PAVED_AREAS } from './street-geodata.js';
import { conditionStreets } from './terrain-conditioning.js';
import { createStairIndex } from './stairs.js';
import { createSidewalkIndex } from './sidewalks.js';
import { REAL_BUILDINGS } from './building-geodata.js';
import { LANDMARK_FEATURES } from './amenity-geodata.js';
import { dropElevatedStreets } from './elevated-streets.js';
import { annotateStreets } from './street-attributes.js';
import { CITY } from './city-geodata.js';

dropElevatedStreets(STREETS, LANDMARK_FEATURES.filter((f) => f.tags.man_made === 'bridge').flatMap((f) => f.rings));
// Names, one-way directions, speed limits and cobbled surfaces from OpenStreetMap, on every street.
const STREET_FACTS = annotateStreets(STREETS, CITY);
console.info(`[streets] from OpenStreetMap: ${STREET_FACTS.name} named, ${STREET_FACTS.oneway} one-way, ${STREET_FACTS.maxspeed} with a speed limit, ${STREET_FACTS.sett} cobbled`);

// The ground of the whole game: one height field baked from the DGT LiDAR terrain model (tools/build-terrain.mjs). The terrain
// mesh (ground.js) and every query below read the same triangles, so what you stand on is what you see.

const WATER_LEVEL = 0;
const SEABED = -0.6;
const SHORE_HEIGHT = 0.25;
const WALKABLE_MARGIN = 0.1;
const MAX_WALKABLE_SLOPE = 0.45;

const RAW_GROUND = /[?&]raw\b/.test(globalThis.location?.search ?? '');
const TERRAIN_GRID = RAW_GROUND ? SOURCE_GRID : { ...SOURCE_GRID, heights: conditionStreets(SOURCE_GRID, STREETS) };

const STAIRS = createStairIndex(STREETS);

const { cols: COLS, rows: ROWS, step: STEP, minX: MIN_X, minZ: MIN_Z } = TERRAIN_GRID;

const surface = Float32Array.from(TERRAIN_GRID.heights, (h) => (h < SHORE_HEIGHT ? SEABED : h));

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The triangle under (x, z): corner heights and the position inside its cell. Cells split along the diagonal from
// their north-east to their south-west corner.
const cellState = { h00: 0, h10: 0, h01: 0, h11: 0, fx: 0, fz: 0, upper: true };

function locate(x, z) {
  const gx = clamp((x - MIN_X) / STEP, 0, COLS - 1.0001), gz = clamp((z - MIN_Z) / STEP, 0, ROWS - 1.0001);
  const c = Math.floor(gx), r = Math.floor(gz), i = r * COLS + c;
  const s = cellState;
  s.h00 = surface[i]; s.h10 = surface[i + 1]; s.h01 = surface[i + COLS]; s.h11 = surface[i + COLS + 1];
  s.fx = gx - c; s.fz = gz - r;
  s.upper = s.fx + s.fz <= 1;
  return s;
}

// The bare terrain: what the terrain mesh and the road ribbons are draped on.
function terrainHeight(x, z) {
  const s = locate(x, z);
  return s.upper
    ? s.h00 + (s.h10 - s.h00) * s.fx + (s.h01 - s.h00) * s.fz
    : s.h11 + (s.h01 - s.h11) * (1 - s.fx) + (s.h10 - s.h11) * (1 - s.fz);
}

// Rise over run of the ground at (x, z)
function groundSlope(x, z) {
  const s = locate(x, z);
  const dx = s.upper ? s.h10 - s.h00 : s.h11 - s.h01;
  const dz = s.upper ? s.h01 - s.h00 : s.h11 - s.h10;
  return Math.hypot(dx, dz) / STEP;
}

const isWater = (x, z) => terrainHeight(x, z) < WATER_LEVEL;

// Raised pavements along the roads (sidewalks.js).
const SIDEWALKS = createSidewalkIndex(STREETS, { pavedAreas: PAVED_AREAS ?? [], buildings: REAL_BUILDINGS });

// What you stand on: the terrain, plus the kerb height on a pavement.
function groundHeight(x, z) {
  const h = terrainHeight(x, z);
  return h >= SHORE_HEIGHT ? h + SIDEWALKS.lift(x, z) : h;
}

// Stair flights that stop a car: three steps or more (stairs.js). Built once the height field can be read.
const CAR_STAIRS = createStairIndex(STREETS, { minRise: 0.5, groundHeight: terrainHeight, margin: 0 });

// Dry enough and gentle enough to stand on: the shoreline and the cliffs stop the player, but stairs climb any slope
function isWalkable(x, z) {
  return terrainHeight(x, z) >= SHORE_HEIGHT + WALKABLE_MARGIN && (groundSlope(x, z) <= MAX_WALKABLE_SLOPE || STAIRS.contains(x, z));
}

// Where a car's wheels may roll: dry land that is not a real stair flight. Grades are left to the
// drive physics (gravity makes the cliffs unclimbable), so only water and steps are walls.
function isDrivable(x, z) {
  return terrainHeight(x, z) >= SHORE_HEIGHT && !CAR_STAIRS.contains(x, z);
}

// Where a building stands: the lowest ground under its outline, never under the water line
function lowestGroundUnder(polygons) {
  let lowest = Infinity;
  for (const polygon of polygons) {
    for (const p of polygon.outer) lowest = Math.min(lowest, terrainHeight(p.x, p.z));
  }
  return Math.max(lowest, SHORE_HEIGHT);
}

export {
  TERRAIN_GRID, WATER_LEVEL, SEABED, MAX_WALKABLE_SLOPE,
  groundHeight, terrainHeight, groundSlope, isWater, isWalkable, isDrivable, lowestGroundUnder, SIDEWALKS
};
