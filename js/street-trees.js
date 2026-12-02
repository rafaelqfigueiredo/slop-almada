import * as THREE from 'three/webgpu';
import { createTreeField } from './trees.js';
import { REAL_TREES } from './tree-geodata.js';
import { hashPos } from './random.js';
import { groundHeight } from './terrain.js';

// Surveyed trees, planted where OpenStreetMap has them.

function buildStreetTrees(scene, colliders) {
  const sites = [];
  for (let i = 0; i < REAL_TREES.length; i += 2) {
    const x = REAL_TREES[i], z = REAL_TREES[i + 1];
    const size = hashPos(x, 6.1, z), kind = hashPos(x, 4.4, z);
    sites.push({ x, y: groundHeight(x, z), z, scale: 0.6 + size * 0.25, species: kind < 0.4 ? 0 : kind < 0.75 ? 1 : 2, tier: 1 });
  }
  const treeField = createTreeField(scene, sites, colliders);
  const group = new THREE.Group();
  group.name = 'AlmadaTrees';
  group.add(treeField.group);
  scene.add(group);
  console.info(`[trees] ${treeField.stats.trees} trees`);
  return { group, update: (camera) => treeField.update(camera.position) };
}

export { buildStreetTrees };
