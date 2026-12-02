import * as THREE from 'three/webgpu';
import { Fn, float, sin, cos, time, positionWorld, positionView, normalView } from 'three/tsl';
import { WORLD_BOUNDS } from './world-config.js';
import { WATER_LEVEL } from './terrain.js';

// The Tagus: one lit plane at sea level, rippled by a few crossing waves. The terrain dips below it where the elevation
// data is at sea level.

const WATER_MARGIN = 6000;

const rippleHeight = Fn(() => {
  const p = positionWorld.xz;
  return sin(p.x.mul(0.31).add(p.y.mul(0.17)).add(time.mul(0.9))).mul(0.5)
    .add(sin(p.x.mul(0.83).sub(p.y.mul(0.41)).add(time.mul(1.7))).mul(0.3))
    .add(cos(p.y.mul(0.27).sub(p.x.mul(0.12)).sub(time.mul(1.3))).mul(0.4))
    .mul(0.05);
});

// Hardware-derivative bump mapping of the ripples on the view-space normal
const rippledNormal = Fn(() => {
  const h = float(rippleHeight()).toVar();
  const dpdx = positionView.dFdx();
  const dpdy = positionView.dFdy();
  const r1 = dpdy.cross(normalView);
  const r2 = normalView.cross(dpdx);
  const det = dpdx.dot(r1);
  const grad = det.sign().mul(h.dFdx().mul(r1).add(h.dFdy().mul(r2)));
  return det.abs().mul(normalView).sub(grad).normalize();
});

function createWaterMaterial() {
  const material = new THREE.MeshStandardNodeMaterial({ color: 0x35697a, roughness: 0.14, metalness: 0.0 });
  material.normalNode = rippledNormal();
  return material;
}

function buildWater(scene) {
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + WATER_MARGIN * 2;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ + WATER_MARGIN * 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), createWaterMaterial());
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) / 2, WATER_LEVEL, (WORLD_BOUNDS.minZ + WORLD_BOUNDS.maxZ) / 2);
  mesh.receiveShadow = true;
  mesh.name = 'Tagus';
  scene.add(mesh);
  return mesh;
}

export { buildWater };
