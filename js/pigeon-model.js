import * as THREE from 'three/webgpu';
import { Fn, attribute, positionGeometry, positionLocal, time, vec3, float, sin, cos, pow, max, mix, step, normalView, normalize, transformNormalToView } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PART_BODY = 0, PART_WING_RIGHT = 1, PART_WING_LEFT = 2, PART_HEAD = 3;
const SHOULDER_Y = 0.17;
const SHOULDER_X = 0.05;
const BODY_PIVOT_Y = 0.13;
const NECK_PIVOT = { y: 0.165, z: 0.085 };
const WING_BEAT_RATE = Math.PI * 2 * 7.5;
const PECK_RATE = 8.5;

function piece(geometry, { part, color, wing = [0, 0] }) {
  geometry.deleteAttribute('uv');
  const count = geometry.attributes.position.count;
  const c = new THREE.Color(color);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [c.r, c.g, c.b]).flat(), 3));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(count).fill(part), 1));
  geometry.setAttribute('aWing', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => wing).flat(), 2));
  return geometry;
}

function blob(rx, ry, rz, x, y, z, options, detail = [8, 6]) {
  const geometry = new THREE.SphereGeometry(1, detail[0], detail[1]);
  geometry.scale(rx, ry, rz);
  geometry.translate(x, y, z);
  return piece(geometry, options);
}

function box(w, h, d, x, y, z, options) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return piece(geometry, options);
}

function wingGeometry(side) {
  const spans = [0, 0.35, 0.7, 1];
  const positions = [], colors = [], parts = [], wings = [], normals = [], index = [];
  const dark = new THREE.Color(0x3d424b), base = new THREE.Color(0x8b919c), bar = new THREE.Color(0x2e333b);
  spans.forEach((u, i) => {
    for (let v = 0; v <= 1; v++) {
      const lead = 0.05 - u * 0.05, chord = 0.15 - u * 0.075;
      positions.push(side * (SHOULDER_X + u * 0.3), SHOULDER_Y, lead - v * chord);
      const colour = u > 0.85 ? dark : (u > 0.3 && u < 0.5 && v === 1 ? bar : base);
      colors.push(colour.r, colour.g, colour.b);
      parts.push(side > 0 ? PART_WING_RIGHT : PART_WING_LEFT);
      wings.push(u, v);
      normals.push(0, 1, 0);
    }
    if (i > 0) index.push(...(side > 0 ? [i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2] : [i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1]));
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  geometry.setAttribute('aWing', new THREE.Float32BufferAttribute(wings, 2));
  geometry.setIndex(index);
  return geometry;
}

function createPigeonGeometry() {
  const grey = 0x8d939e, sheen = 0x55707a, dark = 0x474c55, pink = 0xc4687f, beak = 0xcfc3b4, eye = 0xd8782c;
  const pieces = [
    blob(0.072, 0.072, 0.125, 0, BODY_PIVOT_Y, -0.01, { part: PART_BODY, color: grey }),
    blob(0.066, 0.066, 0.06, 0, 0.145, 0.07, { part: PART_BODY, color: sheen }),
    box(0.075, 0.008, 0.1, 0, 0.125, -0.16, { part: PART_BODY, color: dark }),
    box(0.008, 0.1, 0.008, 0.028, 0.05, 0.015, { part: PART_BODY, color: pink }),
    box(0.008, 0.1, 0.008, -0.028, 0.05, 0.015, { part: PART_BODY, color: pink }),
    box(0.03, 0.006, 0.04, 0.028, 0.003, 0.03, { part: PART_BODY, color: pink }),
    box(0.03, 0.006, 0.04, -0.028, 0.003, 0.03, { part: PART_BODY, color: pink }),
    blob(0.036, 0.05, 0.04, 0, 0.2, 0.1, { part: PART_HEAD, color: sheen }, [7, 5]),
    blob(0.032, 0.032, 0.036, 0, 0.235, 0.13, { part: PART_HEAD, color: grey }, [7, 5]),
    box(0.012, 0.01, 0.026, 0, 0.23, 0.17, { part: PART_HEAD, color: beak }),
    blob(0.006, 0.006, 0.006, 0.026, 0.24, 0.14, { part: PART_HEAD, color: eye }, [4, 3]),
    blob(0.006, 0.006, 0.006, -0.026, 0.24, 0.14, { part: PART_HEAD, color: eye }, [4, 3])
  ];
  const geometries = [...pieces, wingGeometry(1), wingGeometry(-1)];
  for (const g of geometries) if (g.index === null) g.setIndex([...Array(g.attributes.position.count).keys()]);
  return mergeGeometries(geometries);
}

const rotateAroundX = (rel, angle) => vec3(rel.x, rel.y.mul(cos(angle)).sub(rel.z.mul(sin(angle))), rel.y.mul(sin(angle)).add(rel.z.mul(cos(angle))));
const rotateAroundZ = (rel, angle) => vec3(rel.x.mul(cos(angle)).sub(rel.y.mul(sin(angle))), rel.x.mul(sin(angle)).add(rel.y.mul(cos(angle))), rel.z);
const rotateAroundY = (rel, angle) => vec3(rel.x.mul(cos(angle)).add(rel.z.mul(sin(angle))), rel.y, rel.z.mul(cos(angle)).sub(rel.x.mul(sin(angle))));

function createPigeonMaterial() {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
  const state = attribute('aPigeon', 'vec4');
  const fade = attribute('aPigeonFade', 'float');
  const part = attribute('aPart', 'float');
  const wing = attribute('aWing', 'vec2');
  const flying = state.x, pecking = state.y, phase = state.z, heading = state.w;

  material.colorNode = attribute('color', 'vec3');
  const wingMask = step(0.5, part).mul(step(part, 2.5));
  material.normalNode = normalize(mix(normalView, transformNormalToView(vec3(0.0, 1.0, 0.0)), wingMask));
  material.positionNode = Fn(() => {
    const g = positionGeometry;
    const isWing = step(0.5, part).mul(step(part, 2.5));
    const isHead = step(2.5, part);
    const side = float(3.0).sub(part.mul(2.0));
    const beat = time.mul(WING_BEAT_RATE).add(phase);

    const u = wing.x, v = wing.y;
    const shoulder = vec3(side.mul(SHOULDER_X), SHOULDER_Y, 0.0);
    const stroke = sin(beat.sub(u.mul(0.9))).mul(0.85).add(0.15);
    const spread = shoulder.add(rotateAroundZ(g.sub(shoulder), side.mul(stroke)));
    const folded = vec3(
      side.mul(float(0.058).add(float(0.022).mul(float(1.0).sub(u)).mul(float(1.0).sub(v.mul(0.5))))),
      float(SHOULDER_Y + 0.005).sub(v.mul(0.07)).sub(u.mul(0.02)),
      float(0.05).sub(u.mul(0.22))
    );
    const wingPosition = mix(folded, spread, flying);

    const rate = float(PECK_RATE).add(phase.mul(0.3));
    const pulse = pow(max(sin(time.mul(rate).add(phase.mul(3.0))), 0.0), 2.0);
    const peck = pecking.mul(pulse).mul(1.05);
    const idleBob = float(1.0).sub(pecking).sub(flying).max(0.0).mul(sin(time.mul(rate.mul(1.3)).add(phase)).mul(0.012));
    const neck = vec3(0.0, NECK_PIVOT.y, NECK_PIVOT.z);
    const headRel = g.sub(neck);
    const headPosition = neck.add(rotateAroundX(headRel, peck)).add(vec3(0.0, 0.0, idleBob));

    const posed = mix(mix(g, wingPosition, isWing), headPosition, isHead);
    const pivot = vec3(0.0, BODY_PIVOT_Y, 0.0);
    const pitched = pivot.add(rotateAroundX(posed.sub(pivot), flying.mul(-0.3)));
    const bobbed = pitched.add(vec3(0.0, sin(beat).mul(0.018).mul(flying), 0.0));
    const delta = rotateAroundY(bobbed.sub(g), heading).mul(fade);
    return positionLocal.add(delta);
  })();
  return material;
}

export { createPigeonGeometry, createPigeonMaterial };
