import * as THREE from 'three/webgpu';
import { Fn, attribute, positionWorld, positionView, normalView, float, vec2, vec3, floor, fract, abs, sin, dot, min, mix, smoothstep, length, fwidth } from 'three/tsl';
import { cityUniforms } from './tsl-materials.js';

const STONE = 0.05;
const LIMESTONE = [0.38, 0.37, 0.34];
const BASALT = [0.02, 0.02, 0.022];
const WAVE_LENGTH = 1.7;
const WAVE_AMPLITUDE = 0.2;
const WAVE_BAND = 0.2;
const MOSAIC_CELL = 0.8;
const MOSAIC_RINGS = 4;
const BORDER = { firstBlack: [0, 0.3], secondBlack: [0.5, 0.8], width: 1.0 };
const BLACK_SHARE = { setts: 0.07, mosaic: 0.5, waves: 0.5 };

const hash21 = Fn(([p]) => fract(sin(dot(fract(vec2(p).div(1024)).mul(1024), vec2(12.9898, 78.233))).mul(43758.5453)));

const pixelFootprint = () => length(fwidth(positionWorld.xz));

const detailFade = (pixel, from, to) => float(1).sub(smoothstep(from, to, pixel));

const stoneShade = Fn(([p, pixel]) => {
  const q = vec2(p).div(STONE).toVar();
  const row = floor(q.y);
  const shifted = vec2(q.x.add(row.mul(0.5)), q.y);
  const cell = floor(shifted);
  const local = fract(shifted);
  const edge = min(min(local.x, float(1).sub(local.x)), min(local.y, float(1).sub(local.y)));
  const joint = float(1).sub(smoothstep(0.05, 0.16, edge));
  const tone = hash21(cell).mul(0.3).add(0.82);
  const shade = float(1).sub(joint.mul(0.4)).mul(tone);
  return mix(float(0.9), shade, detailFade(pixel, 0.025, 0.065));
});

const squareWave = (phase, antialias) => smoothstep(antialias.negate(), antialias, sin(phase));

const wavesBlack = Fn(([p, pixel]) => {
  const t = p.y.add(sin(p.x.mul(Math.PI * 2 / WAVE_LENGTH)).mul(WAVE_AMPLITUDE));
  const black = squareWave(t.mul(Math.PI / WAVE_BAND), pixel.mul(Math.PI / WAVE_BAND).mul(1.6));
  return mix(float(BLACK_SHARE.waves), black, detailFade(pixel, 0.05, 0.16));
});

const diamondRings = Fn(([p, pixel]) => {
  const u = fract(vec2(p).div(MOSAIC_CELL)).sub(0.5);
  const rings = abs(u.x).add(abs(u.y)).mul(MOSAIC_RINGS);
  return squareWave(rings.mul(Math.PI).add(Math.PI * 0.5), pixel.mul(Math.PI * MOSAIC_RINGS / MOSAIC_CELL).mul(1.6));
});

const band = (edge, from, to, aa) => smoothstep(aa.negate().add(from), aa.add(from), edge).mul(float(1).sub(smoothstep(aa.negate().add(to), aa.add(to), edge)));

const borderBlack = Fn(([edge, pixel]) => {
  const aa = pixel.mul(1.5);
  return band(edge, BORDER.firstBlack[0], BORDER.firstBlack[1], aa).add(band(edge, BORDER.secondBlack[0], BORDER.secondBlack[1], aa));
});

const mosaicBlack = Fn(([p, edge, pixel]) => {
  const field = diamondRings(p, pixel);
  const inBorder = float(1).sub(smoothstep(BORDER.width, pixel.mul(2).add(BORDER.width), edge));
  const black = mix(field, borderBlack(edge, pixel), inBorder);
  return mix(float(BLACK_SHARE.mosaic), black, detailFade(pixel, 0.05, 0.16));
});

const settsBlack = Fn(([p, pixel]) => {
  const cell = floor(vec2(p).div(STONE));
  const dark = smoothstep(0.92, 0.94, hash21(cell.add(vec2(17, 5))));
  return mix(float(BLACK_SHARE.setts), dark, detailFade(pixel, 0.025, 0.065));
});

const stoneHeight = Fn(([p, pixel]) => {
  const q = vec2(p).div(STONE).toVar();
  const shifted = vec2(q.x.add(floor(q.y).mul(0.5)), q.y);
  const local = fract(shifted);
  const edge = min(min(local.x, float(1).sub(local.x)), min(local.y, float(1).sub(local.y)));
  const dome = smoothstep(0.0, 0.3, edge).mul(0.0025);
  return mix(float(0.0012), dome.add(hash21(floor(shifted)).mul(0.0008)), detailFade(pixel, 0.02, 0.05));
});

const bumpedNormal = Fn(([height]) => {
  const dpdx = positionView.dFdx();
  const dpdy = positionView.dFdy();
  const r1 = dpdy.cross(normalView);
  const r2 = normalView.cross(dpdx);
  const det = dpdx.dot(r1);
  const grad = det.sign().mul(height.dFdx().mul(r1).add(height.dFdy().mul(r2)));
  return det.abs().mul(normalView).sub(grad).normalize();
});

function calcadaMaterial(blackNode) {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0 });
  const pixel = pixelFootprint();
  const p = positionWorld.xz;
  const limestone = vec3(...LIMESTONE), basalt = vec3(...BASALT);
  material.colorNode = mix(limestone, basalt, blackNode(p, pixel)).mul(stoneShade(p, pixel));
  const height = float(stoneHeight(p, pixel)).toVar();
  material.normalNode = bumpedNormal(height);
  const polish = smoothstep(0.0, 0.003, height).mul(detailFade(pixel, 0.02, 0.05));
  material.roughnessNode = mix(float(0.86), float(0.5), polish.mul(cityUniforms.uRoadWetness.mul(1.6).add(0.12).min(0.85)));
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  return material;
}

// Granite cobbles (paralelos) for the roads OpenStreetMap paves in setts: grey stones about 12 cm
// across in staggered rows, darker joints, a little colour from stone to stone.
const COBBLE = 0.12;
const GRANITE = [0.17, 0.17, 0.18];
const cobbleShade = Fn(([p, pixel]) => {
  const q = vec2(p).div(COBBLE).toVar();
  const shifted = vec2(q.x.add(floor(q.y).mul(0.5)), q.y);
  const cell = floor(shifted);
  const local = fract(shifted);
  const edge = min(min(local.x, float(1).sub(local.x)), min(local.y, float(1).sub(local.y)));
  const joint = float(1).sub(smoothstep(0.04, 0.14, edge));
  const tone = hash21(cell).mul(0.45).add(0.75);
  const shade = float(1).sub(joint.mul(0.55)).mul(tone);
  return mix(float(0.88), shade, detailFade(pixel, 0.05, 0.13));
});
const cobbleHeight = Fn(([p, pixel]) => {
  const q = vec2(p).div(COBBLE).toVar();
  const shifted = vec2(q.x.add(floor(q.y).mul(0.5)), q.y);
  const local = fract(shifted);
  const edge = min(min(local.x, float(1).sub(local.x)), min(local.y, float(1).sub(local.y)));
  return mix(float(0.002), smoothstep(0.0, 0.35, edge).mul(0.005), detailFade(pixel, 0.04, 0.1));
});
function createCobblesMaterial() {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
  const pixel = pixelFootprint();
  const p = positionWorld.xz;
  material.colorNode = vec3(...GRANITE).mul(cobbleShade(p, pixel));
  const height = float(cobbleHeight(p, pixel)).toVar();
  material.normalNode = bumpedNormal(height);
  material.roughnessNode = mix(float(0.84), float(0.45), cityUniforms.uRoadWetness.mul(0.8));
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  return material;
}

const createSettsMaterial = () => calcadaMaterial((p, pixel) => settsBlack(p, pixel));
const createWavesMaterial = () => calcadaMaterial((p, pixel) => wavesBlack(p, pixel));
const createMosaicMaterial = () => calcadaMaterial((p, pixel) => mosaicBlack(p, attribute('edge', 'float'), pixel));

export { createSettsMaterial, createWavesMaterial, createMosaicMaterial, createCobblesMaterial };
