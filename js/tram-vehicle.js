import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const MODULE_LENGTHS = [10.6, 8.4, 8.4, 10.6];
const GAP = 0.9;
const WIDTH = 2.65;
const FLOOR = 0.5;
const ROOF = 3.35;
const BOGIE_INSET = 2.1;
const NOSE_RAKE = 1.1;
const NOSE_TAPER = 0.8;

const WHITE = new THREE.Color(0xeceff0);
const BLUE = new THREE.Color(0x0e5fa8);
const LIME = new THREE.Color(0xa5c93a);
const ROOF_GREY = new THREE.Color(0x8d959b);
const DARK = new THREE.Color(0x1d2127);
const GLASS = new THREE.Color(0x35566b);
const DOOR = new THREE.Color(0x2f6c9d);
const BELLOWS = new THREE.Color(0x23282e);

const totalLength = MODULE_LENGTHS.reduce((a, b) => a + b, 0) + GAP * (MODULE_LENGTHS.length - 1);

function moduleOffsets() {
  let at = -totalLength / 2;
  return MODULE_LENGTHS.map((length) => {
    const centre = at + length / 2;
    at += length + GAP;
    return { length, centre };
  });
}

function coloured(geometry, color) {
  const g = geometry.index ? geometry : geometry.toNonIndexed();
  g.deleteAttribute('uv');
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) { colors[i * 3] = color.r; colors[i * 3 + 1] = color.g; colors[i * 3 + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function box(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return coloured(g, color);
}

function bodyShell(length, frontCab, rearCab) {
  const g = new THREE.BoxGeometry(WIDTH, ROOF - FLOOR, length);
  g.translate(0, (ROOF + FLOOR) / 2, 0);
  const position = g.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i), y = position.getY(i);
    const cab = z > 0 ? frontCab : rearCab;
    if (!cab || Math.abs(z) < length / 2 - 1e-3) continue;
    position.setX(i, position.getX(i) * NOSE_TAPER);
    if (y > (ROOF + FLOOR) / 2) position.setZ(i, z - Math.sign(z) * NOSE_RAKE);
  }
  g.computeVertexNormals();
  return coloured(g, WHITE);
}

function windowPanes(length, frontCab, rearCab) {
  const panes = [];
  const start = -length / 2 + (rearCab ? 2.4 : 0.9), end = length / 2 - (frontCab ? 2.4 : 0.9);
  const count = Math.max(1, Math.floor((end - start) / 1.5));
  const pitch = (end - start) / count;
  for (let i = 0; i < count; i++) panes.push({ z: start + pitch * (i + 0.5), length: pitch - 0.22, door: (i === 1 || i === count - 2) && count > 3 });
  return panes;
}

function moduleGeometries(length, frontCab, rearCab) {
  const bodyParts = [bodyShell(length, frontCab, rearCab)];
  const glassParts = [];
  bodyParts.push(box(WIDTH + 0.03, 0.46, length - 0.2, 0, FLOOR + 0.23, 0, BLUE));
  bodyParts.push(box(WIDTH + 0.035, 0.12, length - 0.2, 0, FLOOR + 0.58, 0, LIME));
  bodyParts.push(box(WIDTH * 0.82, 0.16, length - 0.6, 0, ROOF + 0.08, 0, ROOF_GREY));
  bodyParts.push(box(WIDTH * 0.62, 0.34, Math.min(length - 2, 4.5), 0, ROOF + 0.25, length * 0.12, DARK));
  for (const pane of windowPanes(length, frontCab, rearCab)) {
    for (const side of [-1, 1]) {
      const x = side * (WIDTH / 2 + 0.012);
      if (pane.door) {
        bodyParts.push(box(0.05, 1.95, pane.length + 0.2, x, FLOOR + 1.35, pane.z, DOOR));
        glassParts.push(box(0.06, 1.3, pane.length - 0.2, x + side * 0.005, FLOOR + 1.55, pane.z, GLASS));
      } else {
        glassParts.push(box(0.05, 1.05, pane.length, x, FLOOR + 1.55, pane.z, GLASS));
      }
    }
  }
  for (const z of [length / 2 - BOGIE_INSET, -length / 2 + BOGIE_INSET]) bodyParts.push(box(WIDTH - 0.5, 0.34, 2.6, 0, 0.31, z, DARK));
  const ends = [[1, frontCab], [-1, rearCab]];
  for (const [sign, cab] of ends) {
    if (!cab) continue;
    const screen = new THREE.PlaneGeometry(WIDTH * NOSE_TAPER * 0.86, 1.25);
    const rake = Math.atan2(NOSE_RAKE, ROOF - FLOOR - 0.5);
    screen.rotateX(sign > 0 ? -rake : rake);
    screen.rotateY(sign > 0 ? 0 : Math.PI);
    screen.translate(0, FLOOR + 2.05, sign * (length / 2 - NOSE_RAKE * 0.55 + 0.02));
    glassParts.push(coloured(screen, GLASS));
    for (const x of [-0.8, 0.8]) {
      bodyParts.push(box(0.34, 0.16, 0.06, x * NOSE_TAPER, FLOOR + 0.85, sign * (length / 2 + 0.02), new THREE.Color(0xfff4d0)));
      bodyParts.push(box(0.2, 0.1, 0.06, x * NOSE_TAPER * 0.9, FLOOR + 1.12, sign * (length / 2 + 0.02), new THREE.Color(0xc23030)));
    }
  }
  return { body: mergeGeometries(bodyParts.map((g) => (g.index ? g.toNonIndexed() : g)), false), glass: mergeGeometries(glassParts.map((g) => (g.index ? g.toNonIndexed() : g)), false) };
}

function pantograph() {
  const parts = [
    box(1.7, 0.06, 0.06, 0, ROOF + 1.55, 0, DARK),
    box(0.05, 1.3, 0.05, -0.55, ROOF + 0.9, -0.5, DARK),
    box(0.05, 1.3, 0.05, 0.55, ROOF + 0.9, -0.5, DARK),
    box(1.3, 0.05, 0.05, 0, ROOF + 0.3, -0.7, DARK)
  ];
  return mergeGeometries(parts.map((g) => g.toNonIndexed()), false);
}

function createTramMaterials() {
  return {
    body: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.3 }),
    glass: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.2 })
  };
}

function createTramVehicle(materials) {
  const root = new THREE.Group();
  root.name = 'Tram';
  const modules = [];
  const bellowsGeometry = box(WIDTH - 0.4, ROOF - FLOOR - 0.35, GAP + 0.5, 0, (ROOF + FLOOR) / 2 - 0.05, 0, BELLOWS);
  moduleOffsets().forEach(({ length, centre }, i) => {
    const last = i === MODULE_LENGTHS.length - 1;
    const geometries = moduleGeometries(length, last, i === 0);
    const group = new THREE.Group();
    const body = new THREE.Mesh(geometries.body, materials.body);
    const glass = new THREE.Mesh(geometries.glass, materials.glass);
    body.castShadow = true;
    glass.castShadow = false;
    group.add(body, glass);
    if (i === 1) group.add(new THREE.Mesh(pantograph(), materials.body));
    root.add(group);
    modules.push({ group, length, centre, halfLength: length / 2 });
  });
  const joints = [];
  for (let i = 0; i < MODULE_LENGTHS.length - 1; i++) {
    const bellows = new THREE.Mesh(bellowsGeometry, materials.body);
    bellows.castShadow = true;
    root.add(bellows);
    joints.push({ mesh: bellows, before: modules[i], after: modules[i + 1] });
  }
  return { root, modules, joints, length: totalLength, halfWidth: WIDTH / 2, bogieInset: BOGIE_INSET };
}

export { createTramVehicle, createTramMaterials, WIDTH as TRAM_WIDTH, totalLength as TRAM_LENGTH, GAP as TRAM_GAP };
