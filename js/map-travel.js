const STREET_SNAP_RANGE = 80;
const MAX_STREET_CANDIDATES = 400;
const OPEN_GROUND_RANGE = 128;
const OPEN_GROUND_STEP = 2;
const OPEN_GROUND_RAYS = 32;

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const inWater = (water, x, z) => water.some((ring) => pointInRing(x, z, ring));

function closestOnStreets(streets, x, z) {
  const candidates = [];
  for (const street of streets) {
    const pts = street.points;
    let best = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], az = pts[i][1];
      const dx = pts[i + 1][0] - ax, dz = pts[i + 1][1] - az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
      const px = ax + dx * t, pz = az + dz * t;
      const distance = Math.hypot(px - x, pz - z);
      if (!best || distance < best.distance) {
        const length = Math.sqrt(lengthSq) || 1;
        best = { x: px, z: pz, distance, tx: dx / length, tz: dz / length };
      }
    }
    if (best) candidates.push(best);
  }
  return candidates.sort((a, b) => a.distance - b.distance).slice(0, MAX_STREET_CANDIDATES);
}

function headingAlongStreet(street, currentHeading) {
  const alignment = street.tx * Math.sin(currentHeading) + street.tz * Math.cos(currentHeading);
  return alignment >= 0 ? Math.atan2(street.tx, street.tz) : Math.atan2(-street.tx, -street.tz);
}

function resolveTravelTarget(point, { bounds, streets, water, isClear, currentHeading }) {
  const x = Math.max(bounds.minX, Math.min(bounds.maxX, point.x));
  const z = Math.max(bounds.minZ, Math.min(bounds.maxZ, point.z));
  const walkable = (px, pz) => px >= bounds.minX && px <= bounds.maxX && pz >= bounds.minZ && pz <= bounds.maxZ &&
    !inWater(water, px, pz) && isClear(px, pz);
  const nearbyStreets = closestOnStreets(streets, x, z);

  if (walkable(x, z)) {
    const street = nearbyStreets[0];
    const onStreet = street && street.distance <= 12;
    const heading = onStreet ? headingAlongStreet(street, currentHeading) : currentHeading;
    return { x, z, heading, snapped: null };
  }

  const reason = inWater(water, x, z) ? 'water' : 'building';
  const street = nearbyStreets.find((c) => c.distance <= STREET_SNAP_RANGE && walkable(c.x, c.z));
  if (street) {
    const heading = headingAlongStreet(street, currentHeading);
    return { x: street.x, z: street.z, heading, snapped: { reason, to: 'street' } };
  }

  for (let distance = OPEN_GROUND_STEP; distance <= OPEN_GROUND_RANGE; distance += OPEN_GROUND_STEP) {
    for (let i = 0; i < OPEN_GROUND_RAYS; i++) {
      const angle = (i * 2 * Math.PI) / OPEN_GROUND_RAYS;
      const px = x + Math.cos(angle) * distance, pz = z + Math.sin(angle) * distance;
      if (walkable(px, pz)) {
        return { x: px, z: pz, heading: currentHeading, snapped: { reason, to: 'open ground' } };
      }
    }
  }
  const farStreet = nearbyStreets.find((c) => walkable(c.x, c.z));
  if (!farStreet) return null;
  const heading = headingAlongStreet(farStreet, currentHeading);
  return { x: farStreet.x, z: farStreet.z, heading, snapped: { reason, to: 'street' } };
}

export { resolveTravelTarget, pointInRing, inWater };
