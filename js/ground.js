import * as THREE from 'three/webgpu';
import { createRoadSurfaceMaterial } from './tsl-materials.js';
import { STREETS } from './street-geodata.js';
import { WORLD_BOUNDS } from './world-config.js';

// A flat ground plane with the surveyed streets laid over it as ribbons.

const GROUND_MARGIN = 3000;
const ROAD_HEIGHT = 0.02;
const PEDESTRIAN_HEIGHT = 0.012;
const MAX_MITER = 2.2;

function appendRibbon(positions, indices, points, width, y) {
  const half = width / 2;
  const normals = [];
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1][0] - points[i][0], dz = points[i + 1][1] - points[i][1];
    const length = Math.hypot(dx, dz) || 1;
    normals.push([-dz / length, dx / length]);
  }
  const base = positions.length / 3;
  for (let i = 0; i < points.length; i++) {
    const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
    let nx = a[0] + b[0], nz = a[1] + b[1];
    const length = Math.hypot(nx, nz);
    if (length < 1e-6) { nx = b[0]; nz = b[1]; } else { nx /= length; nz /= length; }
    const miter = Math.min(MAX_MITER, 1 / Math.max(0.01, nx * b[0] + nz * b[1]));
    const [x, z] = points[i];
    positions.push(x + nx * half * miter, y, z + nz * half * miter, x - nx * half * miter, y, z - nz * half * miter);
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = base + i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}

function ribbonMesh(streets, y, material, name) {
  const positions = [];
  const indices = [];
  for (const street of streets) {
    if (street.points.length >= 2) appendRibbon(positions, indices, street.points, street.width, y(street));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  return mesh;
}

function buildGround(scene) {
  const group = new THREE.Group();
  group.name = 'AlmadaGround';

  const groundMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x9c9382, roughness: 0.94, metalness: 0 });
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + GROUND_MARGIN * 2;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ + GROUND_MARGIN * 2;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), groundMaterial);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set((WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) / 2, 0, (WORLD_BOUNDS.minZ + WORLD_BOUNDS.maxZ) / 2);
  plane.receiveShadow = true;
  plane.name = 'GroundPlane';
  group.add(plane);

  const pavingMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xd8d2c4, roughness: 0.9, metalness: 0 });
  const paved = STREETS.filter((s) => s.pedestrian);
  const roads = STREETS.filter((s) => !s.pedestrian);
  const bySize = (a, b) => b.width - a.width;
  group.add(ribbonMesh(paved.sort(bySize), () => PEDESTRIAN_HEIGHT, pavingMaterial, 'PedestrianStreets'));
  group.add(ribbonMesh(roads.sort(bySize), () => ROAD_HEIGHT, createRoadSurfaceMaterial(), 'Streets'));

  scene.add(group);
  return { group };
}

export { buildGround };
