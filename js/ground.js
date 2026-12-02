import * as THREE from 'three/webgpu';
import { Fn, attribute, positionWorld, sin, floor, fract, dot, vec2, vec3 } from 'three/tsl';
import { createRoadSurfaceMaterial } from './tsl-materials.js';
import { createSettsMaterial, createWavesMaterial, createMosaicMaterial } from './calcada-materials.js';
import { pavedAreaGeometry, outsidePavedAreas, insidePavedArea } from './paved-areas.js';
import { stairGeometry } from './stair-mesh.js';
import { isFlight } from './stairs.js';
import { STREETS, PAVED_AREAS } from './street-geodata.js';
import { createTramCorridor } from './tram-corridor.js';
import { TERRAIN_GRID, groundHeight, groundSlope } from './terrain.js';

// The terrain, with the surveyed streets draped over it as ribbons.

const APRON = 4000;
const CHUNK_CELLS = 32;
const ROAD_HEIGHT = 0.06;
const PEDESTRIAN_HEIGHT = 0.04;
const PAVING_MATERIALS = [createSettsMaterial, createMosaicMaterial, createWavesMaterial];
const PAVING_NAMES = ['SettsAreas', 'MosaicAreas', 'WaveAreas'];
const MAX_MITER = 2.2;
const RIBBON_STEP = 3;
const FLAT_COLOR = new THREE.Color(0x9c9382);
const CLIFF_COLOR = new THREE.Color(0x7d7258);
const SHORE_COLOR = new THREE.Color(0xb3a685);
const SEABED_COLOR = new THREE.Color(0x4f5a52);

function densify(points) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i];
    const pieces = Math.ceil(Math.hypot(bx - ax, bz - az) / RIBBON_STEP);
    for (let k = 1; k <= pieces; k++) out.push([ax + (bx - ax) * k / pieces, az + (bz - az) * k / pieces]);
  }
  return out;
}

function ribbonFrame(source) {
  const points = densify(source);
  const normals = [];
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1][0] - points[i][0], dz = points[i + 1][1] - points[i][1];
    const length = Math.hypot(dx, dz) || 1;
    normals.push([-dz / length, dx / length]);
  }
  return points.map(([x, z], i) => {
    const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
    let nx = a[0] + b[0], nz = a[1] + b[1];
    const length = Math.hypot(nx, nz);
    if (length < 1e-6) { nx = b[0]; nz = b[1]; } else { nx /= length; nz /= length; }
    const miter = Math.min(MAX_MITER, 1 / Math.max(0.01, nx * b[0] + nz * b[1]));
    return { x, z, nx, nz, miter, tx: b[1], tz: -b[0] };
  });
}

function appendStrips(positions, indices, frame, spansAt, lift) {
  const laneCount = spansAt(frame[0]).length;
  for (let lane = 0; lane < laneCount; lane++) {
    const base = positions.length / 3;
    const spans = frame.map((f) => spansAt(f)[lane]);
    for (let i = 0; i < frame.length; i++) {
      const { x, z, nx, nz, miter } = frame[i];
      const [inner, outer] = spans[i];
      const lx = x + nx * outer * miter, lz = z + nz * outer * miter, rx = x + nx * inner * miter, rz = z + nz * inner * miter;
      positions.push(lx, groundHeight(lx, lz) + lift, lz, rx, groundHeight(rx, rz) + lift, rz);
    }
    for (let i = 0; i < frame.length - 1; i++) {
      if (spans[i][0] === spans[i][1] && spans[i + 1][0] === spans[i + 1][1]) continue;
      const a = base + i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
}

function appendRibbon(positions, indices, source, width, lift, carve) {
  const half = width / 2;
  const spansAt = carve
    ? (f) => carve(f.x, f.z, f.tx, f.tz, f.nx, f.nz, half)
    : () => [[-half, half]];
  appendStrips(positions, indices, ribbonFrame(source), spansAt, lift);
}

function ribbonMesh(streets, y, material, name, carve) {
  const positions = [];
  const indices = [];
  for (const street of streets) {
    if (street.points.length >= 2) appendRibbon(positions, indices, street.points, street.width, y(street), carve);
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

const weatheredGround = Fn(([base]) => {
  const p = positionWorld.xz;
  const patch = sin(p.x.mul(0.043).add(sin(p.y.mul(0.029)).mul(2.1))).mul(sin(p.y.mul(0.051).add(sin(p.x.mul(0.037)).mul(1.7))));
  const grain = fract(sin(dot(floor(p.mul(2.0)), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
  const tint = vec3(0.92, 1.0, 0.86).mul(patch.mul(0.5).add(0.5)).add(vec3(1.0).mul(patch.mul(-0.5).add(0.5)));
  return vec3(base).mul(tint).mul(grain.mul(0.14).add(0.96));
});

function terrainChunk(xLines, zLines, c0, c1, r0, r1) {
  const positions = [], normals = [], colors = [], indices = [];
  const color = new THREE.Color();
  const step = TERRAIN_GRID.step;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const x = xLines[c], z = zLines[r], y = groundHeight(x, z);
      positions.push(x, y, z);
      const gx = (groundHeight(x + step, z) - groundHeight(x - step, z)) / (2 * step);
      const gz = (groundHeight(x, z + step) - groundHeight(x, z - step)) / (2 * step);
      const length = Math.hypot(gx, 1, gz);
      normals.push(-gx / length, 1 / length, -gz / length);
      const cliff = Math.min(1, Math.max(0, (groundSlope(x, z) - 0.12) / 0.3));
      color.copy(FLAT_COLOR).lerp(CLIFF_COLOR, cliff).lerp(SHORE_COLOR, Math.min(1, Math.max(0, (3 - y) / 2.5)) * (1 - cliff));
      if (y < 0) color.copy(SEABED_COLOR);
      colors.push(color.r, color.g, color.b);
    }
  }
  const stride = c1 - c0 + 1;
  for (let r = 0; r < r1 - r0; r++) {
    for (let c = 0; c < c1 - c0; c++) {
      const i00 = r * stride + c, i10 = i00 + 1, i01 = i00 + stride, i11 = i01 + 1;
      indices.push(i00, i01, i10, i10, i01, i11);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildTerrain(group) {
  const { cols, rows, step, minX, minZ } = TERRAIN_GRID;
  const xLines = [minX - APRON, ...Array.from({ length: cols }, (_, c) => minX + c * step), minX + (cols - 1) * step + APRON];
  const zLines = [minZ - APRON, ...Array.from({ length: rows }, (_, r) => minZ + r * step), minZ + (rows - 1) * step + APRON];
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0 });
  material.colorNode = weatheredGround(attribute('color', 'vec3'));
  for (let r0 = 0; r0 < zLines.length - 1; r0 += CHUNK_CELLS) {
    for (let c0 = 0; c0 < xLines.length - 1; c0 += CHUNK_CELLS) {
      const mesh = new THREE.Mesh(terrainChunk(xLines, zLines, c0, Math.min(c0 + CHUNK_CELLS, xLines.length - 1),
        r0, Math.min(r0 + CHUNK_CELLS, zLines.length - 1)), material);
      mesh.receiveShadow = true;
      mesh.name = 'TerrainChunk';
      group.add(mesh);
    }
  }
}

function buildGround(scene) {
  const group = new THREE.Group();
  group.name = 'AlmadaGround';

  buildTerrain(group);

  const pavingMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xd8d2c4, roughness: 0.9, metalness: 0 });
  const middleOf = ({ points }) => points[Math.floor(points.length / 2)];
  const flights = STREETS.filter((s) => s.steps && isFlight(s.points, groundHeight) && !insidePavedArea(PAVED_AREAS, ...middleOf(s)));
  const walkable = STREETS.filter((s) => !flights.includes(s)).flatMap((s) => outsidePavedAreas(s, PAVED_AREAS));
  const settsStreets = walkable.filter((s) => s.calcada);
  const footways = walkable.filter((s) => s.pedestrian && !s.calcada);
  const roads = walkable.filter((s) => !s.pedestrian);
  const bySize = (a, b) => b.width - a.width;
  group.add(ribbonMesh(footways.sort(bySize), () => PEDESTRIAN_HEIGHT, pavingMaterial, 'Footways'));
  group.add(ribbonMesh(settsStreets.sort(bySize), () => PEDESTRIAN_HEIGHT, createSettsMaterial(), 'PedestrianStreets'));
  group.add(ribbonMesh(roads.sort(bySize), () => ROAD_HEIGHT, createRoadSurfaceMaterial(), 'Streets', createTramCorridor().carve));

  PAVING_MATERIALS.forEach((createMaterial, paving) => {
    const areas = PAVED_AREAS.filter((a) => a.paving === paving);
    if (!areas.length) return;
    const mesh = new THREE.Mesh(pavedAreaGeometry(areas), createMaterial());
    mesh.name = PAVING_NAMES[paving];
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  const stairMaterial = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const stairs = new THREE.Mesh(stairGeometry(flights, groundHeight), stairMaterial);
  stairs.name = 'Stairs';
  stairs.receiveShadow = true;
  stairs.castShadow = true;
  group.add(stairs);

  scene.add(group);
  return { group };
}

export { buildGround };
