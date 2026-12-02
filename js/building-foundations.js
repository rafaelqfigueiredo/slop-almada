const SAMPLE_SPACING = 2;
const STEP_LENGTH = 4;
const FLAT_RELIEF = 0.5;
const SKIRT_MARGIN = 0.3;
const LOWEST_SKIRT = -0.2;

function sampleRun(ground, x0, z0, x1, z1) {
  const length = Math.hypot(x1 - x0, z1 - z0);
  const count = Math.max(1, Math.ceil(length / SAMPLE_SPACING));
  let lowest = Infinity, highest = -Infinity;
  for (let i = 0; i <= count; i++) {
    const h = ground(x0 + (x1 - x0) * i / count, z0 + (z1 - z0) * i / count);
    lowest = Math.min(lowest, h);
    highest = Math.max(highest, h);
  }
  return { lowest, highest };
}

const STOREYS_LEFT_STANDING = 2;

// How far above its reference base a wall may start its storeys, so that two storeys of the building are always left
const maxRiseOf = (height, groundFloor) => Math.max(0, height - groundFloor * STOREYS_LEFT_STANDING);

// Where a wall run starts its storeys: the mean ground at its two ends, never below the building's reference base and
// never above `maxRise` over it
function runOrigin(ground, x0, z0, x1, z1, base, maxRise) {
  const mean = (ground(x0, z0) + ground(x1, z1)) / 2;
  return base + Math.min(Math.max(mean - base, 0), Math.max(maxRise, 0));
}

// A wall from (ax, az) to (bx, bz) cut into runs that each follow the ground: `origin` is where the run's ground
// floor stands, `floor` how deep its foundation reaches. `t0` and `t1` place the run along the whole wall (0 to 1).
// Shop walls pass their number of `units`, so that every run is one shop; other walls are cut only on a slope.
function wallRuns(ground, ax, az, bx, bz, { base, maxRise, units = 0 }) {
  const width = Math.hypot(bx - ax, bz - az);
  const { lowest, highest } = sampleRun(ground, ax, az, bx, bz);
  const count = units || (highest - lowest > FLAT_RELIEF ? Math.ceil(width / STEP_LENGTH) : 1);
  const runs = [];
  for (let i = 0; i < count; i++) {
    const t0 = i / count, t1 = (i + 1) / count;
    const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
    const origin = runOrigin(ground, x0, z0, x1, z1, base, maxRise);
    const low = sampleRun(ground, x0, z0, x1, z1).lowest;
    runs.push({ t0, t1, x0, z0, x1, z1, origin, floor: Math.min(origin, Math.max(low - SKIRT_MARGIN, LOWEST_SKIRT)) });
  }
  return runs;
}

export { wallRuns, runOrigin, maxRiseOf, SKIRT_MARGIN };
