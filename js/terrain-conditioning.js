const SAMPLE_SPACING = 4;
const SMOOTHING_WINDOW = 52;
const FADE_DISTANCE = 10;
const FULL_PULL_MARGIN = 2;
const MIN_LAND_HEIGHT = 0.4;
const MAX_STREET_GRADE = 0.085;

function sampleAlong(points, spacing) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = lengths[lengths.length - 1];
  const count = Math.max(1, Math.round(total / spacing));
  const samples = [];
  let segment = 1;
  for (let k = 0; k <= count; k++) {
    const at = total * k / count;
    while (segment < points.length - 1 && lengths[segment] < at) segment++;
    const span = lengths[segment] - lengths[segment - 1] || 1;
    const t = (at - lengths[segment - 1]) / span;
    const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
    samples.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t });
  }
  return samples;
}

function smoothProfile(values, spacing = SAMPLE_SPACING, window = SMOOTHING_WINDOW) {
  const radius = Math.floor(window / spacing / 2);
  const prefix = [0];
  for (const v of values) prefix.push(prefix[prefix.length - 1] + v);
  return values.map((_, i) => {
    const from = Math.max(0, i - radius), to = Math.min(values.length - 1, i + radius);
    return (prefix[to + 1] - prefix[from]) / (to - from + 1);
  });
}

function limitGrade(values, spacing = SAMPLE_SPACING, maxGrade = MAX_STREET_GRADE) {
  const step = spacing * maxGrade;
  const limited = [...values];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < limited.length; i++) limited[i] = Math.max(limited[i - 1] - step, Math.min(limited[i - 1] + step, limited[i]));
    for (let i = limited.length - 2; i >= 0; i--) limited[i] = Math.max(limited[i + 1] - step, Math.min(limited[i + 1] + step, limited[i]));
  }
  return limited;
}

function sampleHeight(grid, heights, x, z) {
  const gx = Math.min(grid.cols - 1.0001, Math.max(0, (x - grid.minX) / grid.step));
  const gz = Math.min(grid.rows - 1.0001, Math.max(0, (z - grid.minZ) / grid.step));
  const c = Math.floor(gx), r = Math.floor(gz), fx = gx - c, fz = gz - r, i = r * grid.cols + c;
  const top = heights[i] * (1 - fx) + heights[i + 1] * fx;
  const bottom = heights[i + grid.cols] * (1 - fx) + heights[i + grid.cols + 1] * fx;
  return top * (1 - fz) + bottom * fz;
}

function streetProfile(grid, heights, street) {
  const samples = sampleAlong(street.points, SAMPLE_SPACING);
  const raw = samples.map((s) => Math.max(MIN_LAND_HEIGHT, sampleHeight(grid, heights, s.x, s.z)));
  const smooth = limitGrade(smoothProfile(raw));
  return samples.map((s, i) => ({ x: s.x, z: s.z, height: smooth[i] }));
}

function distanceToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return { distance: Math.hypot(px - ax - dx * t, pz - az - dz * t), t };
}

function pullWeight(distance, halfWidth) {
  const full = halfWidth + FULL_PULL_MARGIN;
  if (distance <= full) return 1;
  return Math.max(0, 1 - (distance - full) / FADE_DISTANCE);
}

function conditionStreets(grid, streets) {
  const raw = grid.heights;
  const weightSum = new Float32Array(raw.length);
  const targetSum = new Float32Array(raw.length);
  const strongest = new Float32Array(raw.length);

  for (const street of streets) {
    if (street.steps || street.points.length < 2) continue;
    const profile = streetProfile(grid, raw, street);
    const halfWidth = street.width / 2;
    const reach = halfWidth + FULL_PULL_MARGIN + FADE_DISTANCE;
    for (let k = 0; k < profile.length - 1; k++) {
      const a = profile[k], b = profile[k + 1];
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - grid.minX) / grid.step));
      const c1 = Math.min(grid.cols - 1, Math.ceil((Math.max(a.x, b.x) + reach - grid.minX) / grid.step));
      const r0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - grid.minZ) / grid.step));
      const r1 = Math.min(grid.rows - 1, Math.ceil((Math.max(a.z, b.z) + reach - grid.minZ) / grid.step));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const { distance, t } = distanceToSegment(grid.minX + c * grid.step, grid.minZ + r * grid.step, a.x, a.z, b.x, b.z);
          const weight = pullWeight(distance, halfWidth);
          if (weight <= 0) continue;
          const i = r * grid.cols + c;
          weightSum[i] += weight;
          targetSum[i] += weight * (a.height + (b.height - a.height) * t);
          strongest[i] = Math.max(strongest[i], weight);
        }
      }
    }
  }

  return Float32Array.from(raw, (height, i) => {
    if (weightSum[i] === 0) return height;
    const target = targetSum[i] / weightSum[i];
    return height + (target - height) * strongest[i];
  });
}

export { conditionStreets, smoothProfile, sampleAlong, streetProfile };
