import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './random.js';

// The small furniture that makes a real square recognisable: bollards and litter bins along its
// kerbs, café terraces of tables and parasols on its esplanade, and its central monument.
// Everything is placed by the hand-surveyed site table below (world metres, like places-geodata)
// and merged into one mesh per material, so a site costs a handful of draw calls.

const BOLLARD_HEIGHT = 0.85;
const BOLLARD_RADIUS = 0.055;
const BIN_HEIGHT = 0.92;
const BIN_RADIUS = 0.26;
const TABLE_HEIGHT = 0.74;
const TABLE_RADIUS = 0.4;
const CHAIR_SEAT = 0.46;
const PARASOL_POLE = 2.1;
const PARASOL_RADIUS = 1.45;
const PARASOL_DROP = 0.5;
const TERRACE_PITCH = 2.6;

const STEEL = new THREE.Color(0x3c4147);
const DARK_GREEN = new THREE.Color(0x2e4636);
const STONE_WHITE = new THREE.Color(0xe8e4d8);
const STONE_GREY = new THREE.Color(0xb9b2a4);
const TABLE_TOP = new THREE.Color(0xd8d4c8);
const CHAIR_WOOD = new THREE.Color(0x7a5a38);
const PARASOL_RED = new THREE.Color(0xa83432);
const PARASOL_CREAM = new THREE.Color(0xefe9da);

const SITES = [
  {
    name: 'Largo Alfredo Dinis',
    monuments: [{ x: 480, z: -396 }],
    bollardRows: [
      { from: [497, -376], to: [497, -468], spacing: 3.2 },
      { from: [452, -366], to: [492, -368], spacing: 3.4 },
      { from: [470, -488], to: [496, -474], spacing: 3.4 }
    ],
    bins: [[496, -392], [496, -440], [468, -370], [452, -462]],
    terraces: [
      { x: 467.5, z: -412, heading: 0.12, rows: 2, cols: 3, parasol: PARASOL_CREAM },
      { x: 477, z: -424, heading: 0.12, rows: 2, cols: 2, parasol: PARASOL_RED },
      { x: 466, z: -441, heading: 0.06, rows: 2, cols: 3, parasol: PARASOL_RED },
      { x: 463, z: -458, heading: 0.06, rows: 2, cols: 3, parasol: PARASOL_CREAM },
      { x: 459, z: -474, heading: 0.0, rows: 2, cols: 2, parasol: PARASOL_RED }
    ]
  },
  {
    name: 'Praça São João Baptista',
    monuments: [],
    bollardRows: [
      { from: [-338, 462], to: [-352, 516], spacing: 3.0 },
      { from: [-346, 460], to: [-360, 514], spacing: 3.0 }
    ],
    bins: [[-342, 470], [-356, 508], [-384, 520]],
    terraces: [
      { x: -392, z: 512, heading: 0.3, rows: 2, cols: 2, parasol: PARASOL_CREAM }
    ]
  }
];

function tinted(geometry, color) {
  const g = geometry.toNonIndexed();
  g.deleteAttribute('uv');
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = color.r; colors[i + 1] = color.g; colors[i + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

const at = (geometry, x, y, z, ry = 0) => {
  if (ry) geometry.rotateY(ry);
  geometry.translate(x, y, z);
  return geometry;
};

function bollard(x, y, z) {
  return [
    at(tinted(new THREE.CylinderGeometry(BOLLARD_RADIUS, BOLLARD_RADIUS * 1.2, BOLLARD_HEIGHT, 8), STEEL), x, y + BOLLARD_HEIGHT / 2, z),
    at(tinted(new THREE.SphereGeometry(BOLLARD_RADIUS * 1.15, 8, 6), STEEL), x, y + BOLLARD_HEIGHT, z)
  ];
}

function bin(x, y, z) {
  return [
    at(tinted(new THREE.CylinderGeometry(BIN_RADIUS, BIN_RADIUS * 0.9, BIN_HEIGHT, 10), DARK_GREEN), x, y + BIN_HEIGHT / 2, z),
    at(tinted(new THREE.CylinderGeometry(BIN_RADIUS * 1.06, BIN_RADIUS * 1.06, 0.07, 10), STEEL), x, y + BIN_HEIGHT, z)
  ];
}

function chair(x, y, z, facing) {
  const seat = at(tinted(new THREE.BoxGeometry(0.42, 0.05, 0.42), CHAIR_WOOD), 0, CHAIR_SEAT, 0.62);
  const back = at(tinted(new THREE.BoxGeometry(0.42, 0.45, 0.05), CHAIR_WOOD), 0, CHAIR_SEAT + 0.25, 0.83);
  const legs = at(tinted(new THREE.BoxGeometry(0.36, CHAIR_SEAT, 0.04), STEEL), 0, CHAIR_SEAT / 2, 0.62);
  return [seat, back, legs].map((g) => at(g, x, y, z, facing));
}

function table(x, y, z, seed) {
  const rand = mulberry32(seed);
  const facing = rand() * Math.PI * 2;
  return [
    at(tinted(new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS, 0.04, 10), TABLE_TOP), x, y + TABLE_HEIGHT, z),
    at(tinted(new THREE.CylinderGeometry(0.035, 0.035, TABLE_HEIGHT, 6), STEEL), x, y + TABLE_HEIGHT / 2, z),
    at(tinted(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 8), STEEL), x, y + 0.03, z),
    ...chair(x, y, z, facing),
    ...chair(x, y, z, facing + Math.PI + (rand() - 0.5) * 0.6)
  ];
}

function parasol(x, y, z, color, seed) {
  const rand = mulberry32(seed ^ 0x50415253);
  const canopy = new THREE.ConeGeometry(PARASOL_RADIUS, PARASOL_DROP, 8);
  return [
    at(tinted(new THREE.CylinderGeometry(0.03, 0.03, PARASOL_POLE + PARASOL_DROP, 6), STEEL), x, y + (PARASOL_POLE + PARASOL_DROP) / 2, z),
    at(tinted(canopy, color), x, y + PARASOL_POLE + PARASOL_DROP / 2, z, rand() * Math.PI)
  ];
}

function monument(x, y, z) {
  return [
    at(tinted(new THREE.CylinderGeometry(2.3, 2.5, 0.35, 8), STONE_GREY), x, y + 0.175, z),
    at(tinted(new THREE.CylinderGeometry(1.5, 1.7, 0.9, 8), STONE_WHITE), x, y + 0.75, z),
    at(tinted(new THREE.BoxGeometry(1.3, 2.1, 1.3), STONE_WHITE), x, y + 2.2, z),
    at(tinted(new THREE.BoxGeometry(1.55, 0.22, 1.55), STONE_GREY), x, y + 3.3, z),
    at(tinted(new THREE.ConeGeometry(1.0, 1.3, 4), STONE_WHITE), x, y + 4.05, z, Math.PI / 4),
    at(tinted(new THREE.SphereGeometry(0.16, 8, 6), STONE_WHITE), x, y + 4.8, z)
  ];
}

function terraceParts(terrace, heightAt) {
  const parts = [];
  const sin = Math.sin(terrace.heading), cos = Math.cos(terrace.heading);
  const originC = -(terrace.cols - 1) / 2, originR = -(terrace.rows - 1) / 2;
  for (let r = 0; r < terrace.rows; r++) {
    for (let c = 0; c < terrace.cols; c++) {
      const u = (originC + c) * TERRACE_PITCH, v = (originR + r) * TERRACE_PITCH;
      const x = terrace.x + u * cos - v * sin, z = terrace.z + u * sin + v * cos;
      const y = heightAt(x, z);
      const seed = Math.round(x * 29 + z * 31);
      parts.push(...table(x, y, z, seed));
      if ((r + c) % 2 === 0) parts.push(...parasol(x, y, z, terrace.parasol, seed));
    }
  }
  return parts;
}

function monumentCollider(x, z, baseY) {
  const r = 2.5;
  const corners = [
    { x: x - r, z: z - r }, { x: x + r, z: z - r }, { x: x + r, z: z + r }, { x: x - r, z: z + r }
  ];
  return {
    minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r,
    minY: baseY, maxY: baseY + 5,
    polygon: { outer: corners, holes: [] }
  };
}

function buildStreetFurniture(scene, { heightAt }) {
  const group = new THREE.Group();
  group.name = 'AlmadaFurniture';
  const parts = [];
  const colliders = [];
  for (const site of SITES) {
    for (const row of site.bollardRows) {
      const [ax, az] = row.from, [bx, bz] = row.to;
      const length = Math.hypot(bx - ax, bz - az);
      const count = Math.max(2, Math.round(length / row.spacing) + 1);
      for (let i = 0; i < count; i++) {
        const x = ax + ((bx - ax) * i) / (count - 1), z = az + ((bz - az) * i) / (count - 1);
        parts.push(...bollard(x, heightAt(x, z), z));
      }
    }
    for (const [x, z] of site.bins) parts.push(...bin(x, heightAt(x, z), z));
    for (const terrace of site.terraces) parts.push(...terraceParts(terrace, heightAt));
    for (const m of site.monuments) {
      const y = heightAt(m.x, m.z);
      parts.push(...monument(m.x, y, m.z));
      colliders.push(monumentCollider(m.x, m.z, y));
    }
  }
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.08 });
  const mesh = new THREE.Mesh(mergeGeometries(parts, false), material);
  mesh.name = 'StreetFurniture';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  scene.add(group);
  return { group, colliders };
}

export { SITES, buildStreetFurniture };
