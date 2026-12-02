import * as THREE from 'three/webgpu';
import { stairTreads } from './stairs.js';

const FOOTING = 0.12;
const TREAD_COLOR = new THREE.Color(0x8f897e);
const RISER_COLOR = new THREE.Color(0x78736a);
const SIDE_COLOR = new THREE.Color(0x7a766d);

function stairGeometry(streets, groundHeight) {
  const positions = [], normals = [], colors = [];
  const quad = (corners, normal, color) => {
    const [a, b, c] = corners;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const facing = (uy * vz - uz * vy) * normal[0] + (uz * vx - ux * vz) * normal[1] + (ux * vy - uy * vx) * normal[2];
    const order = facing >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const i of order) {
      positions.push(...corners[i]);
      normals.push(...normal);
      colors.push(color.r, color.g, color.b);
    }
  };
  for (const street of streets) {
    if (!street.steps || street.points.length < 2) continue;
    const half = street.width / 2;
    for (const t of stairTreads(street.points, groundHeight, street.width)) {
      const nx = -t.dz, nz = t.dx;
      const at = (along, across, y) => [t.x + t.dx * along + nx * across, y, t.z + t.dz * along + nz * across];
      const front = -t.depth / 2, back = t.depth / 2;
      const bottomAt = (along, across) => {
        const [x, , z] = at(along, across, 0);
        return groundHeight(x, z) - FOOTING;
      };
      quad([at(front, -half, t.top), at(front, half, t.top), at(back, half, t.top), at(back, -half, t.top)], [0, 1, 0], TREAD_COLOR);
      const riserBottom = Math.min(t.previousTop, t.top);
      quad([at(front, half, riserBottom), at(front, -half, riserBottom), at(front, -half, t.top), at(front, half, t.top)], [-t.dx, 0, -t.dz], RISER_COLOR);
      for (const side of [-1, 1]) {
        const across = side * half;
        const sideNormal = [nx * side, 0, nz * side];
        const low = [bottomAt(front, across), bottomAt(back, across)];
        const corners = [at(front, across, Math.min(low[0], t.top - 0.05)), at(back, across, Math.min(low[1], t.top - 0.05)),
          at(back, across, t.top), at(front, across, t.top)];
        quad(corners, sideNormal, SIDE_COLOR);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

export { stairGeometry };
