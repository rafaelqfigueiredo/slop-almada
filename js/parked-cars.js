import * as THREE from 'three/webgpu';
import { planParkingSpots } from './parking.js';
import { createCarBodies, createCarMaterials, pickCarColor } from './car-model.js';
import { createClearanceField } from './pigeon-placement.js';
import { groundHeight, groundSlope, isWater } from './terrain.js';
import { prand } from './random.js';

// Parked cars along the kerbs: planned once (parking.js), drawn as static instanced meshes and
// walled off with the same box colliders the buildings use, so the player, the crowd and the
// pigeons all treat them as solid.

const MAX_PARKED = 1100;
const SHORE_MARGIN = 0.45;
const MAX_SLOPE = 0.16;
const TREE_MARGIN = 2.4;
const BODY_SHARE = [0.45, 0.85, 1]; // hatchback, sedan, van

function treeIndex(trees) {
  const cells = new Map();
  const cell = 12;
  const key = (cx, cz) => cx * 100003 + cz;
  for (let i = 0; i < trees.length; i += 2) {
    const k = key(Math.round(trees[i] / cell), Math.round(trees[i + 1] / cell));
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(trees[i], trees[i + 1]);
  }
  return (x, z, radius) => {
    const cx = Math.round(x / cell), cz = Math.round(z / cell);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = cells.get(key(cx + i, cz + j)) || [];
        for (let k = 0; k < list.length; k += 2) {
          if (Math.hypot(list[k] - x, list[k + 1] - z) < radius) return true;
        }
      }
    }
    return false;
  };
}

function buildParkedCars(scene, { streets, colliders, trees, carve, junctions }) {
  const field = createClearanceField(colliders);
  const nearTree = treeIndex(trees);

  const clear = (x, z, heading) => {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    for (const along of [-1.9, 0, 1.9]) {
      const px = x + sin * along, pz = z + cos * along;
      const ground = groundHeight(px, pz);
      if (ground < SHORE_MARGIN || isWater(px, pz)) return false;
      if (field.clearance(px, pz) < 1.05) return false;
    }
    if (groundSlope(x, z) > MAX_SLOPE) return false;
    if (nearTree(x, z, TREE_MARGIN)) return false;
    return true;
  };

  const spots = planParkingSpots(streets, { carve, junctions, clear, maxSpots: MAX_PARKED });

  const bodies = createCarBodies();
  const materials = createCarMaterials({ lit: false });
  const byBody = bodies.map(() => []);
  for (const spot of spots) {
    const roll = prand(spot.x, spot.z, 53);
    byBody[BODY_SHARE.findIndex((share) => roll <= share)].push(spot);
  }

  const group = new THREE.Group();
  group.name = 'AlmadaParkedCars';
  const carColliders = [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const one = new THREE.Vector3(1, 1, 1);
  const color = new THREE.Color();

  bodies.forEach((body, bodyIndex) => {
    const list = byBody[bodyIndex];
    if (!list.length) return;
    const parts = [
      { geometry: body.paint, material: materials.paint, painted: true, castShadow: true },
      { geometry: body.trim, material: materials.trim, castShadow: true },
      { geometry: body.lamps, material: materials.lamps, castShadow: false },
      { geometry: body.glass, material: materials.glass, castShadow: false }
    ];
    const meshes = parts.map((part) => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      mesh.name = `ParkedCar-${body.name}`;
      mesh.castShadow = part.castShadow;
      mesh.receiveShadow = true;
      if (part.painted) mesh.setColorAt(0, color.setHex(0xffffff));
      return mesh;
    });

    list.forEach((spot, i) => {
      const sin = Math.sin(spot.heading), cos = Math.cos(spot.heading);
      const axle = body.halfLength * 0.72;
      const front = groundHeight(spot.x + sin * axle, spot.z + cos * axle);
      const rear = groundHeight(spot.x - sin * axle, spot.z - cos * axle);
      const y = (front + rear) / 2;
      euler.set(-Math.atan2(front - rear, axle * 2), spot.heading, 0);
      quaternion.setFromEuler(euler);
      position.set(spot.x, y, spot.z);
      matrix.compose(position, quaternion, one);
      meshes.forEach((mesh) => mesh.setMatrixAt(i, matrix));
      meshes[0].setColorAt(i, color.setHex(pickCarColor(prand(spot.x, spot.z, 59))));

      const hl = body.halfLength + 0.08, hw = body.halfWidth + 0.06;
      const corners = [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]].map(([a, b]) => ({
        x: spot.x + sin * a + cos * b,
        z: spot.z + cos * a - sin * b
      }));
      carColliders.push({
        minX: Math.min(...corners.map((c) => c.x)), maxX: Math.max(...corners.map((c) => c.x)),
        minZ: Math.min(...corners.map((c) => c.z)), maxZ: Math.max(...corners.map((c) => c.z)),
        minY: y - 0.5, maxY: y + body.height,
        polygon: { outer: corners, holes: [] }
      });
    });
    meshes.forEach((mesh) => group.add(mesh));
  });

  scene.add(group);
  console.info(`[parked] ${spots.length} parked cars`);
  return { group, colliders: carColliders, count: spots.length };
}

export { buildParkedCars, MAX_PARKED };
