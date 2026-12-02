import { mulberry32 } from './random.js';
import { FAMILY } from './building-family.js';

const PITCH = Math.tan(22 * Math.PI / 180);
const MAX_RISE = 2.6;
const MIN_SHORT_SIDE = 4;
const MIN_LONG_SIDE = 5;
const MIN_HEIGHT = 5;
const COLLINEAR_TOLERANCE = 0.3;
const PARALLELOGRAM_TOLERANCE = 0.8;
const RIGHT_ANGLE_TOLERANCE = 0.2;
const SQUARE_RATIO = 1.3;
const GABLE_SHARE = { [FAMILY.oldTown]: 0.45, [FAMILY.cacilhas]: 0.3 };

const ROOF_KINDS = { flat: 'flat', hip: 'hip', gable: 'gable', pyramid: 'pyramid' };

function corners(ring) {
  const points = ring.slice();
  if (points.length > 1 && points[0].x === points[points.length - 1].x && points[0].z === points[points.length - 1].z) points.pop();
  let changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length], b = points[i], c = points[(i + 1) % points.length];
      const length = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      const offset = Math.abs((c.x - a.x) * (a.z - b.z) - (a.x - b.x) * (c.z - a.z)) / length;
      if (offset < COLLINEAR_TOLERANCE) {
        points.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return points;
}

const mid = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const distance = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);

function rectangleOf(b) {
  if (b.polygons.length !== 1 || b.polygons[0].holes.length) return null;
  const quad = corners(b.polygons[0].outer);
  if (quad.length !== 4) return null;
  const [p0, p1, p2, p3] = quad;
  if (Math.hypot(p0.x + p2.x - p1.x - p3.x, p0.z + p2.z - p1.z - p3.z) > PARALLELOGRAM_TOLERANCE) return null;
  const a = distance(p0, p1), c = distance(p1, p2);
  const cosine = ((p0.x - p1.x) * (p2.x - p1.x) + (p0.z - p1.z) * (p2.z - p1.z)) / (a * c || 1);
  if (Math.abs(cosine) > RIGHT_ANGLE_TOLERANCE) return null;
  const ordered = a >= c ? quad : [p1, p2, p3, p0];
  return { ordered, length: Math.max(a, c), width: Math.min(a, c) };
}

// The pitched roof of a building, or null for a flat one: hips, gables and pyramids on the rectangles of the old town
// and Cacilhas, since a hip needs the straight skeleton that only a rectangle has in closed form. `ordered` lists the
// corners with the long edges first (0-1 and 2-3); `ridge` runs from the middle of edge 3-0 to the middle of edge 1-2.
function planRoof(b, family) {
  if (family > FAMILY.cacilhas || b.height < MIN_HEIGHT) return null;
  const rect = rectangleOf(b);
  if (!rect || rect.width < MIN_SHORT_SIDE || rect.length < MIN_LONG_SIDE) return null;
  const [q0, q1, q2, q3] = rect.ordered;
  const rand = mulberry32(Math.round(b.cx * 19 + b.cz * 23) ^ 0x524f4f46);
  const squarish = rect.length / rect.width < SQUARE_RATIO;
  const half = rect.width / 2;
  const end0 = mid(q3, q0), end1 = mid(q1, q2);
  const axis = { x: (end1.x - end0.x) / (distance(end0, end1) || 1), z: (end1.z - end0.z) / (distance(end0, end1) || 1) };
  const centre = mid(mid(q0, q2), mid(q1, q3));
  const rise = Math.min(half * PITCH, MAX_RISE);
  const gable = !squarish && rand() < (GABLE_SHARE[family] ?? 0);
  if (squarish) return { kind: ROOF_KINDS.pyramid, ordered: rect.ordered, ridge: [centre, centre], rise };
  if (gable) return { kind: ROOF_KINDS.gable, ordered: rect.ordered, ridge: [end0, end1], rise };
  const inset = (p, sign) => ({ x: p.x + axis.x * half * sign, z: p.z + axis.z * half * sign });
  return { kind: ROOF_KINDS.hip, ordered: rect.ordered, ridge: [inset(end0, 1), inset(end1, -1)], rise };
}

export { planRoof, ROOF_KINDS };
