import * as THREE from 'three/webgpu';
import { Fn, attribute, positionWorld, sin, floor, fract, dot, vec2, vec3 } from 'three/tsl';
import { createRoadSurfaceMaterial, createParkLawnMaterial } from './tsl-materials.js';
import { createSettsMaterial, createWavesMaterial, createMosaicMaterial, createCobblesMaterial } from './calcada-materials.js';
import { pavedAreaGeometry, pavedAreaTriangles, outsidePavedAreas, insidePavedArea } from './paved-areas.js';
import { GREEN_AREAS } from './amenity-geodata.js';
import { stairGeometry } from './stair-mesh.js';
import { isFlight } from './stairs.js';
import { STREETS, PAVED_AREAS } from './street-geodata.js';
import { createTramCorridor } from './tram-corridor.js';
// The meshes here lie on the bare terrain; the pavements' kerb height is added where they are drawn.
import { TERRAIN_GRID, terrainHeight as groundHeight, groundSlope, SIDEWALKS } from './terrain.js';
import { KERB_HEIGHT } from './sidewalks.js';
import { roadPaint } from './road-paint.js';
import { CITY } from './city-geodata.js';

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

// The pavements (sidewalks.js): a calçada top each side of a road, with a granite kerb face
// toward the road and a lip toward the open ground behind, cut wherever the pavement's band
// meets another road (junctions) or a paved square.
function pavementGeometries() {
  const top = { positions: [], indices: [] };
  const faces = { positions: [], indices: [] };
  const lifted = (x, z) => SIDEWALKS.lift(x, z) > 0;
  const quadStrip = (target, a, b, flipped) => {
    // a and b: arrays of [x, y, z] along the run, one pair of rows
    const base = target.positions.length / 3;
    for (let i = 0; i < a.length; i++) target.positions.push(...a[i], ...b[i]);
    for (let i = 0; i < a.length - 1; i++) {
      const p = base + i * 2;
      if (flipped) target.indices.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
      else target.indices.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
  };
  for (const { street, half, walk } of SIDEWALKS.roads) {
    if (!walk) continue;
    const frame = ribbonFrame(street.points);
    for (const side of [-1, 1]) {
      let run = [];
      const flush = () => {
        if (run.length >= 2) {
          const inner = run.map((r) => r.inner), outer = run.map((r) => r.outer);
          const innerTop = inner.map(([x, y, z]) => [x, y + KERB_HEIGHT, z]);
          const outerTop = outer.map(([x, y, z]) => [x, y + KERB_HEIGHT, z]);
          // Wind every strip so its face points up (top) or out of the pavement (faces).
          const [ax, , az] = innerTop[0], [bx, , bz] = outerTop[0], [cx, , cz] = innerTop[1];
          const up = (bx - ax) * (cz - az) - (bz - az) * (cx - ax) < 0;
          quadStrip(top, innerTop, outerTop, !up);
          quadStrip(faces, inner.map(([x, y, z]) => [x, y + 0.02, z]), innerTop, up);
          quadStrip(faces, outerTop, outer.map(([x, y, z]) => [x, y - 0.05, z]), up);
        }
        run = [];
      };
      for (const f of frame) {
        const reach = (d) => [f.x + f.nx * side * d * f.miter, f.z + f.nz * side * d * f.miter];
        const [mx, mz] = reach(half + walk / 2);
        const [ix, iz] = reach(half + 0.25), [ox, oz] = reach(half + walk - 0.25);
        if (!lifted(mx, mz) || !lifted(ix, iz) || !lifted(ox, oz)) { flush(); continue; }
        // Out to the facade where a building stands just behind the pavement.
        let outer = half + walk;
        while (outer < half + SIDEWALKS.reach && lifted(...reach(outer + 0.25))) outer += 0.5;
        const [ax, az] = reach(half), [bx, bz] = reach(outer);
        run.push({ inner: [ax, groundHeight(ax, az), az], outer: [bx, groundHeight(bx, bz), bz] });
      }
      flush();
    }
  }
  const geometry = ({ positions, indices }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  };
  return { top: geometry(top), faces: geometry(faces) };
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

// Parks, gardens and lawns (mown turf), and meadows, scrub and woods (rougher grass), from
// OpenStreetMap (amenity-geodata.js), draped on the bare terrain under the paths and roads.
const MOWN = new Set(['park', 'garden', 'lawn', 'playground', 'flowerbed']);
function greenAreaMeshes() {
  const meshes = [];
  for (const [mown, lift, name] of [[true, 0.025, 'Lawns'], [false, 0.015, 'Meadows']]) {
    const positions = [], normals = [];
    for (const area of GREEN_AREAS) {
      if (MOWN.has(area.kind) !== mown) continue;
      for (const triangle of pavedAreaTriangles(area.points, { fine: false })) {
        for (const [x, z] of triangle) {
          positions.push(x, groundHeight(x, z) + lift, z);
          const gx = (groundHeight(x + 1.5, z) - groundHeight(x - 1.5, z)) / 3;
          const gz = (groundHeight(x, z + 1.5) - groundHeight(x, z - 1.5)) / 3;
          const length = Math.hypot(gx, 1, gz);
          normals.push(-gx / length, 1 / length, -gz / length);
        }
      }
    }
    if (!positions.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    const material = createParkLawnMaterial(!mown);
    material.polygonOffset = true;
    material.polygonOffsetFactor = -1;
    material.polygonOffsetUnits = -1;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  return meshes;
}

function buildGround(scene) {
  const group = new THREE.Group();
  group.name = 'AlmadaGround';

  buildTerrain(group);
  for (const mesh of greenAreaMeshes()) group.add(mesh);

  const pavingMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xd8d2c4, roughness: 0.9, metalness: 0 });
  const middleOf = ({ points }) => points[Math.floor(points.length / 2)];
  const flights = STREETS.filter((s) => s.steps && isFlight(s.points, groundHeight) && !insidePavedArea(PAVED_AREAS, ...middleOf(s)));
  const walkable = STREETS.filter((s) => !flights.includes(s)).flatMap((s) => outsidePavedAreas(s, PAVED_AREAS));
  const settsStreets = walkable.filter((s) => s.calcada);
  const footways = walkable.filter((s) => s.pedestrian && !s.calcada);
  const roads = walkable.filter((s) => !s.pedestrian && !s.sett);
  // Roads OpenStreetMap says are paved in setts or cobbles (street-attributes.js).
  const cobbled = walkable.filter((s) => !s.pedestrian && s.sett);
  const bySize = (a, b) => b.width - a.width;
  group.add(ribbonMesh(footways.sort(bySize), () => PEDESTRIAN_HEIGHT, pavingMaterial, 'Footways'));
  group.add(ribbonMesh(settsStreets.sort(bySize), () => PEDESTRIAN_HEIGHT, createSettsMaterial(), 'PedestrianStreets'));
  group.add(ribbonMesh(roads.sort(bySize), () => ROAD_HEIGHT, createRoadSurfaceMaterial(), 'Streets', createTramCorridor().carve));
  if (cobbled.length) group.add(ribbonMesh(cobbled.sort(bySize), () => ROAD_HEIGHT, createCobblesMaterial(), 'CobbledStreets', createTramCorridor().carve));

  PAVING_MATERIALS.forEach((createMaterial, paving) => {
    const areas = PAVED_AREAS.filter((a) => a.paving === paving);
    if (!areas.length) return;
    const mesh = new THREE.Mesh(pavedAreaGeometry(areas), createMaterial());
    mesh.name = PAVING_NAMES[paving];
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  const paint = roadPaint(STREETS, groundHeight, { crossings: CITY.crossings });
  const paintGeometry = new THREE.BufferGeometry();
  paintGeometry.setAttribute('position', new THREE.BufferAttribute(paint.positions, 3));
  paintGeometry.setIndex(paint.indices);
  paintGeometry.computeVertexNormals();
  const paintMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xe4e2da, roughness: 0.6, metalness: 0 });
  paintMaterial.polygonOffset = true;
  paintMaterial.polygonOffsetFactor = -2;
  paintMaterial.polygonOffsetUnits = -2;
  const markings = new THREE.Mesh(paintGeometry, paintMaterial);
  markings.name = 'RoadMarkings';
  markings.receiveShadow = true;
  group.add(markings);

  const pavement = pavementGeometries();
  const pavementTop = new THREE.Mesh(pavement.top, createSettsMaterial());
  pavementTop.name = 'Pavements';
  pavementTop.receiveShadow = true;
  group.add(pavementTop);
  const kerbs = new THREE.Mesh(pavement.faces, new THREE.MeshStandardNodeMaterial({ color: 0xa8a59d, roughness: 0.85, metalness: 0 }));
  kerbs.name = 'Kerbs';
  kerbs.receiveShadow = true;
  group.add(kerbs);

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
