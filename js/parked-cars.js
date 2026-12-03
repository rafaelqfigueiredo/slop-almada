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

function buildParkedCars(scene, { streets, colliders, trees, carve, junctions, lotSpots = [] }) {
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
  // Cars in the car parks OpenStreetMap maps (city-features.js planLotSpots), where the bay is clear.
  for (const spot of lotSpots) if (clear(spot.x, spot.z, spot.heading)) spots.push(spot);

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
  const fleet = [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const one = new THREE.Vector3(1, 1, 1);
  const zero = new THREE.Vector3(0, 0, 0);
  const color = new THREE.Color();

  const poseMatrix = (body, x, z, heading, out) => {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const axle = body.halfLength * 0.72;
    const front = groundHeight(x + sin * axle, z + cos * axle);
    const rear = groundHeight(x - sin * axle, z - cos * axle);
    const y = (front + rear) / 2;
    euler.set(-Math.atan2(front - rear, axle * 2), heading, 0);
    quaternion.setFromEuler(euler);
    position.set(x, y, z);
    out.compose(position, quaternion, one);
    return y;
  };

  const shapeCollider = (collider, body, x, z, heading, y) => {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const hl = body.halfLength + 0.08, hw = body.halfWidth + 0.06;
    const corners = [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]].map(([a, b]) => ({
      x: x + sin * a + cos * b,
      z: z + cos * a - sin * b
    }));
    collider.minX = Math.min(...corners.map((c) => c.x));
    collider.maxX = Math.max(...corners.map((c) => c.x));
    collider.minZ = Math.min(...corners.map((c) => c.z));
    collider.maxZ = Math.max(...corners.map((c) => c.z));
    collider.minY = y - 0.5;
    collider.maxY = y + body.height;
    collider.polygon.outer = corners;
  };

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
      mesh.userData.noShadowStandIn = true;
      if (part.painted) mesh.setColorAt(0, color.setHex(0xffffff));
      return mesh;
    });

    list.forEach((spot, i) => {
      const y = poseMatrix(body, spot.x, spot.z, spot.heading, matrix);
      meshes.forEach((mesh) => mesh.setMatrixAt(i, matrix));
      const colorHex = pickCarColor(prand(spot.x, spot.z, 59));
      meshes[0].setColorAt(i, color.setHex(colorHex));

      const collider = { polygon: { outer: [], holes: [] }, disabled: false };
      shapeCollider(collider, body, spot.x, spot.z, spot.heading, y);
      carColliders.push(collider);
      fleet.push({
        x: spot.x, z: spot.z, heading: spot.heading,
        homeX: spot.x, homeZ: spot.z,
        body: bodyIndex, colorHex, collider, meshes, instance: i, taken: false
      });
    });
    meshes.forEach((mesh) => group.add(mesh));
  });

  scene.add(group);

  // Scene culling (scene-culling.js) replaces these instanced meshes with spatial chunks after
  // start-up; an instance edit follows its id into the chunk that carries it.
  const setInstanceMatrix = (mesh, index, m) => {
    const chunks = mesh.userData.chunks;
    const target = chunks ? chunks.find((chunk) => chunk.userData.sourceIds.includes(index)) : mesh;
    if (!target) return;
    const local = chunks ? target.userData.sourceIds.indexOf(index) : index;
    target.setMatrixAt(local, m);
    target.instanceMatrix.needsUpdate = true;
  };

  function takeSpot(spot) {
    if (spot.taken) return null;
    spot.taken = true;
    spot.collider.disabled = true;
    matrix.compose(zero, quaternion.identity(), zero);
    for (const mesh of spot.meshes) setInstanceMatrix(mesh, spot.instance, matrix);
    return { body: bodies[spot.body], colorHex: spot.colorHex };
  }

  function releaseSpot(spot, x, z, heading) {
    if (!spot.taken) return;
    spot.taken = false;
    spot.x = x;
    spot.z = z;
    spot.heading = heading;
    const y = poseMatrix(bodies[spot.body], x, z, heading, matrix);
    for (const mesh of spot.meshes) setInstanceMatrix(mesh, spot.instance, matrix);
    shapeCollider(spot.collider, bodies[spot.body], x, z, heading, y);
    spot.collider.disabled = false;
  }

  function nearestSpot(x, z, range) {
    let best = null, bestDistance = range;
    for (const spot of fleet) {
      if (spot.taken) continue;
      const dx = spot.x - x, dz = spot.z - z;
      if (Math.abs(dx) > bestDistance || Math.abs(dz) > bestDistance) continue;
      const d = Math.hypot(dx, dz);
      if (d < bestDistance) { best = spot; bestDistance = d; }
    }
    return best;
  }

  // Cars left away from their kerb: AI traffic must brake for these (traffic.js), since only
  // original spots were carved out of the lane plan.
  function displacedSpots(out) {
    for (const spot of fleet) {
      if (spot.taken || (Math.abs(spot.x - spot.homeX) < 2 && Math.abs(spot.z - spot.homeZ) < 2)) continue;
      out.push({ x: spot.x, z: spot.z, halfLength: bodies[spot.body].halfLength });
    }
    return out;
  }

  console.info(`[parked] ${spots.length} parked cars`);
  return { group, colliders: carColliders, count: spots.length, bodies, nearestSpot, takeSpot, releaseSpot, displacedSpots };
}

export { buildParkedCars, MAX_PARKED };
