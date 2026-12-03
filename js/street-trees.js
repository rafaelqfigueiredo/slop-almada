import * as THREE from 'three/webgpu';
import { createTreeField } from './trees.js';
import { REAL_TREES, TREE_CROWNS } from './tree-geodata.js';
import { hashPos } from './random.js';
import { groundHeight } from './terrain.js';

// Surveyed trees, planted where OpenStreetMap has them, plus the crowns the LiDAR canopy found; a measured crown
// sets the tree's size, an unmeasured one keeps the hashed street-tree size.

const MATURE_HEIGHT = 12;
const MATURE_RADIUS = 4.5;

function buildStreetTrees(scene, colliders) {
  const sites = [];
  for (let i = 0; i < REAL_TREES.length; i += 2) {
    const x = REAL_TREES[i], z = REAL_TREES[i + 1];
    const crownHeight = TREE_CROWNS[i], crownRadius = TREE_CROWNS[i + 1];
    const size = hashPos(x, 6.1, z), kind = hashPos(x, 4.4, z);
    const scale = crownHeight > 0 ? Math.min(1.6, Math.max(0.35, crownHeight / MATURE_HEIGHT)) : 0.6 + size * 0.25;
    const spread = crownRadius > 0 ? Math.min(1.3, Math.max(0.8, crownRadius / (MATURE_RADIUS * scale))) : 1;
    sites.push({ x, y: groundHeight(x, z), z, scale, sx: spread, sz: spread, species: kind < 0.4 ? 0 : kind < 0.75 ? 1 : 2, tier: 1 });
  }
  const treeField = createTreeField(scene, sites, colliders);
  const group = new THREE.Group();
  group.name = 'AlmadaTrees';
  group.add(treeField.group);
  scene.add(group);
  console.info(`[trees] ${treeField.stats.trees} trees`);
  return {
    group,
    update: (camera, dt = 0) => { treeField.update(camera.position); treeField.animateFalls(dt); },
    trunks: treeField.trunks, fell: treeField.fell, isFallen: treeField.isFallen
  };
}

export { buildStreetTrees };
