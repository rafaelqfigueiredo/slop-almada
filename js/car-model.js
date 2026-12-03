import * as THREE from 'three/webgpu';
import { attribute, smoothstep } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityUniforms } from './tsl-materials.js';

// Low-poly cars in the tram's visual language (tram-vehicle.js): merged coloured boxes, four
// draws per body type. The paint shell is white and tinted per instance (instanceColor), the
// trim (wheels, bumpers, grille) carries fixed vertex colours, the glass band gets the tram's
// glass material, and the lamps glow with the night on cars that are being driven.

const FLOOR = 0.34;
const WHEEL_RADIUS = 0.31;

const BODY_TYPES = [
  {
    name: 'hatchback', length: 3.95, width: 1.68, belt: 0.92, roof: 1.45,
    cabinBack: -1.68, cabinFront: 0.52, rakeFront: 0.5, rakeBack: 0.16, hoodDrop: 0.17, tailDrop: 0.05, overhang: 0.72
  },
  {
    name: 'sedan', length: 4.5, width: 1.74, belt: 0.92, roof: 1.42,
    cabinBack: -1.32, cabinFront: 0.6, rakeFront: 0.56, rakeBack: 0.46, hoodDrop: 0.17, tailDrop: 0.1, overhang: 0.82
  },
  {
    name: 'van', length: 4.6, width: 1.86, belt: 1.02, roof: 1.94,
    cabinBack: -1.95, cabinFront: 0.95, rakeFront: 0.34, rakeBack: 0.04, hoodDrop: 0.06, tailDrop: 0.02, overhang: 0.85
  },
  // A city bus: only traffic.js spawns it (BUS_BODY), on the wider streets, calling at the stops.
  {
    name: 'bus', length: 11.2, width: 2.5, belt: 1.25, roof: 3.05,
    cabinBack: -5.5, cabinFront: 5.45, rakeFront: 0.12, rakeBack: 0.02, hoodDrop: 0, tailDrop: 0, overhang: 2.5,
    topBand: 0.5, destination: true
  },
  // A rubbish truck: a short cab ahead of a tall box body (traffic.js, at night, calling at the ecopontos).
  {
    name: 'truck', length: 8.2, width: 2.45, belt: 1.35, roof: 3.0,
    cabinBack: 1.9, cabinFront: 3.55, rakeFront: 0.12, rakeBack: 0.02, hoodDrop: 0, tailDrop: 0, overhang: 0.6,
    topBand: 1.2
  }
];
const BUS_BODY = 3;
const TRUCK_BODY = 4;

// Everyday Portuguese kerbside mix: mostly whites, greys and silvers, some dark blues and
// reds, the odd warm accent. Weights sum to 1.
const CAR_PALETTE = [
  [0xe9e9e5, 0.2], [0xd9dad6, 0.1], [0xb9bcbf, 0.14], [0x84888c, 0.1], [0x4a4d52, 0.08],
  [0x1b1c20, 0.08], [0x24415e, 0.08], [0x32556e, 0.05], [0x5e2226, 0.07], [0x7c3028, 0.04],
  [0x2e4a3a, 0.03], [0xc9a22d, 0.02], [0xb4683a, 0.01]
];

const TRIM_DARK = new THREE.Color(0x1a1b1e);
const TRIM_BUMPER = new THREE.Color(0x2c2e31);
const HEADLIGHT = new THREE.Color(0xfff4d0);
const TAILLIGHT = new THREE.Color(0xc23030);

function pickCarColor(r) {
  let pick = r;
  for (const [hex, weight] of CAR_PALETTE) {
    pick -= weight;
    if (pick <= 0) return hex;
  }
  return CAR_PALETTE[0][0];
}

function coloured(geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) { colors[i * 3] = color.r; colors[i * 3 + 1] = color.g; colors[i * 3 + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function box(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function bodyShell(spec) {
  const height = spec.belt - FLOOR;
  const g = new THREE.BoxGeometry(spec.width, height, spec.length);
  g.translate(0, FLOOR + height / 2, 0);
  const position = g.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i), y = position.getY(i);
    if (Math.abs(z) < spec.length / 2 - 1e-3) continue;
    position.setX(i, position.getX(i) * 0.93);
    if (y > FLOOR + height / 2) {
      position.setY(i, y - (z > 0 ? spec.hoodDrop : spec.tailDrop));
      position.setZ(i, z - Math.sign(z) * 0.12);
    }
  }
  g.computeVertexNormals();
  return g;
}

function greenhouse(spec) {
  const height = spec.roof - spec.belt;
  const length = spec.cabinFront - spec.cabinBack;
  const g = new THREE.BoxGeometry(spec.width * 0.86, height, length);
  g.translate(0, spec.belt + height / 2, (spec.cabinFront + spec.cabinBack) / 2);
  const position = g.attributes.position;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) < spec.belt + height / 2) continue;
    const z = position.getZ(i);
    position.setZ(i, z - (z > (spec.cabinFront + spec.cabinBack) / 2 ? spec.rakeFront : -spec.rakeBack));
    position.setX(i, position.getX(i) * 0.96);
  }
  g.computeVertexNormals();
  return g;
}

function roofSlab(spec) {
  const length = spec.cabinFront - spec.cabinBack - spec.rakeFront - spec.rakeBack;
  const centre = (spec.cabinFront - spec.rakeFront + spec.cabinBack + spec.rakeBack) / 2;
  return box(spec.width * 0.84, 0.07, length + 0.12, 0, spec.roof + 0.02, centre);
}

function wheel(spec, sideX, z) {
  const g = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.24, 10);
  g.rotateZ(Math.PI / 2);
  g.translate(sideX, WHEEL_RADIUS, z);
  return g;
}

function buildCarGeometries(spec) {
  const paintParts = [bodyShell(spec), roofSlab(spec)];
  // Buses: painted bodywork above the windows, all round.
  if (spec.topBand) paintParts.push(box(spec.width * 0.87, spec.topBand, spec.cabinFront - spec.cabinBack - 0.1, 0, spec.roof - spec.topBand / 2, (spec.cabinFront + spec.cabinBack) / 2));
  const glass = greenhouse(spec);

  const trimParts = [];
  const axle = spec.length / 2 - spec.overhang;
  const wheelX = spec.width / 2 - 0.13;
  for (const z of [axle, -axle]) {
    for (const x of [wheelX, -wheelX]) trimParts.push(coloured(wheel(spec, x, z), TRIM_DARK));
  }
  const nose = spec.length / 2;
  trimParts.push(coloured(box(spec.width * 0.96, 0.17, 0.16, 0, 0.44, nose - 0.04), TRIM_BUMPER));
  trimParts.push(coloured(box(spec.width * 0.96, 0.17, 0.16, 0, 0.44, -nose + 0.04), TRIM_BUMPER));
  trimParts.push(coloured(box(spec.width * 0.42, 0.1, 0.05, 0, spec.belt - spec.hoodDrop - 0.12, nose - 0.08), TRIM_DARK));
  const lampParts = [];
  // A bus's destination board over the windscreen (lit amber at night with the lamps).
  if (spec.destination) lampParts.push(coloured(box(spec.width * 0.6, 0.28, 0.04, 0, spec.roof - spec.topBand / 2, spec.cabinFront + 0.0), new THREE.Color(0xf0a020)));
  const lampY = spec.belt - spec.hoodDrop - 0.1;
  for (const x of [spec.width * 0.31, -spec.width * 0.31]) {
    lampParts.push(coloured(box(0.3, 0.11, 0.06, x, lampY, nose - 0.11), HEADLIGHT));
    lampParts.push(coloured(box(0.26, 0.13, 0.06, x, spec.belt - spec.tailDrop - 0.1, -nose + 0.11), TAILLIGHT));
  }

  const toTris = (g) => (g.index ? g.toNonIndexed() : g);
  return {
    name: spec.name,
    paint: mergeGeometries(paintParts.map(toTris), false),
    trim: mergeGeometries(trimParts.map(toTris), false),
    lamps: mergeGeometries(lampParts.map(toTris), false),
    glass: toTris(glass),
    halfLength: spec.length / 2,
    halfWidth: spec.width / 2 + 0.03,
    height: spec.roof + 0.05
  };
}

function createCarBodies() {
  return BODY_TYPES.map(buildCarGeometries);
}

function createCarMaterials({ lit = false } = {}) {
  const lamps = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.1 });
  if (lit) lamps.emissiveNode = attribute('color', 'vec3').mul(smoothstep(0.12, 0.5, cityUniforms.uNight)).mul(2.2);
  return {
    paint: new THREE.MeshStandardNodeMaterial({ roughness: 0.36, metalness: 0.35 }),
    trim: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08 }),
    glass: new THREE.MeshStandardNodeMaterial({ color: 0x2c3f4d, roughness: 0.12, metalness: 0.25 }),
    lamps
  };
}

export { createCarBodies, createCarMaterials, pickCarColor, CAR_PALETTE, BODY_TYPES, BUS_BODY, TRUCK_BODY };
