import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BAG } from './crowd-people.js';

const BAG_COLORS = [0xb03a32, 0x2f4b7c, 0xd6b045, 0xe8e4da, 0x3f6b4c, 0x1d1d1f];
const SHOPPING_SIZE = [0.1, 0.3, 0.34];
const BACKPACK_SIZE = [0.3, 0.4, 0.17];

function createBagMesh(capacity) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, capacity));
  mesh.name = 'AlmadaCrowdBags';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.count = 1;
  const color = new THREE.Color();
  mesh.setColorAt(0, color.setHex(BAG_COLORS[0]));
  mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let count = 0;

  return {
    mesh,
    begin() { count = 0; },
    add(person, x, y, z, yaw, swing) {
      if (person.bag === BAG.NONE || count >= capacity) return;
      const s = person.rig.s;
      const sinY = Math.sin(yaw), cosY = Math.cos(yaw);
      let side, up_, forward, size;
      if (person.bag === BAG.SHOPPING) {
        side = person.bagSide * 0.3 * s; up_ = 0.58 * s; forward = swing * 0.05; size = SHOPPING_SIZE;
      } else {
        side = 0; up_ = 1.17 * s; forward = -0.17 * s; size = BACKPACK_SIZE;
      }
      position.set(x + cosY * side + sinY * forward, y + up_, z - sinY * side + cosY * forward);
      quaternion.setFromAxisAngle(up, yaw);
      scale.set(size[0] * s, size[1] * s, size[2] * s);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(count, matrix);
      mesh.setColorAt(count, color.setHex(BAG_COLORS[person.bagColor]));
      count++;
    },
    end() {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  };
}

// Umbrellas in the rain: a canopy over the head on a short shaft from the hand, one colour per person.
const UMBRELLA_COLORS = [0x1d1d1f, 0x2f4b7c, 0xb03a32, 0x3f6b4c, 0x6b3f7a, 0xd6b045, 0x1d1d1f, 0x1d1d1f];
function createUmbrellaMesh(capacity) {
  const canopy = new THREE.ConeGeometry(0.52, 0.22, 10, 1, true).translate(0, 0.11, 0);
  const shaft = new THREE.CylinderGeometry(0.014, 0.014, 0.95, 4).translate(0, -0.42, 0);
  const geometry = mergeGeometries([canopy.toNonIndexed(), shaft.toNonIndexed()]);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, capacity));
  mesh.name = 'AlmadaCrowdUmbrellas';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  const color = new THREE.Color();
  mesh.setColorAt(0, color.setHex(UMBRELLA_COLORS[0]));
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
  const euler = new THREE.Euler();
  let count = 0;
  return {
    mesh,
    begin() { count = 0; },
    add(person, x, y, z, yaw, swing) {
      if (count >= capacity) return;
      const s = person.rig.s;
      const side = person.bagSide * -0.12 * s, forward = 0.12 * s;
      position.set(x + Math.cos(yaw) * side + Math.sin(yaw) * forward, y + 1.9 * s + swing * 0.02, z - Math.sin(yaw) * side + Math.cos(yaw) * forward);
      quaternion.setFromEuler(euler.set(0.12, yaw, -person.bagSide * 0.06, 'YXZ'));
      scale.set(s, s, s);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(count, matrix);
      mesh.setColorAt(count, color.setHex(UMBRELLA_COLORS[person.bagColor + (person.bagSide > 0 ? 2 : 0)]));
      count++;
    },
    end() {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  };
}

export { createBagMesh, createUmbrellaMesh };
