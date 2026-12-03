import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addBuildingDetails } from './building-details.js';
import { assignShopNames, hasRealShop } from './shop-assignment.js';
import { landmarkHides } from './landmarks.js';
import { createStorefrontDetails } from './storefront-details.js';
import { WORLD_BOUNDS, SPAWN } from './world-config.js';
import {
  createPortugueseFacadeMaterial,
  createStorefrontMaterial
} from './tsl-materials.js';
import { REAL_BUILDINGS } from './building-geodata.js';
import { annotateLevels } from './building-levels.js';
import { CITY } from './city-geodata.js';

// Real storey counts from OpenStreetMap, where they fit the measured height.
const LEVELLED = annotateLevels(REAL_BUILDINGS, CITY.levels);
console.info(`[levels] ${LEVELLED} buildings with their real storey count`);
import { lowestGroundUnder } from './terrain.js';
import { createBuildingFootprints } from './building-footprints.js';
import { paintBuilding } from './building-paint.js';
import { familyOf } from './building-family.js';
import { overrideFor } from './building-overrides.js';
import { planRoof } from './building-roofs.js';
import { polygonBoxOverlaps } from './building-collision.js';
import { mulberry32 } from './random.js';

// Surveyed footprints define buildings and collisions; architectural details stream around the player.


/**
 * Spatial 2D quadtree for range queries around the active player/camera position.
 */
class Quadtree {
  constructor(bounds, capacity = 6, maxDepth = 6, depth = 0) {
    this.bounds = bounds; // { minX, maxX, minZ, maxZ }
    this.capacity = capacity;
    this.maxDepth = maxDepth;
    this.depth = depth;
    this.items = [];
    this.divided = false;
    this.nw = null;
    this.ne = null;
    this.sw = null;
    this.se = null;
  }

  containsPoint(x, z) {
    const b = this.bounds;
    return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
  }

  intersectsCircle(cx, cz, radius) {
    const b = this.bounds;
    const closestX = Math.max(b.minX, Math.min(cx, b.maxX));
    const closestZ = Math.max(b.minZ, Math.min(cz, b.maxZ));
    const dx = cx - closestX;
    const dz = cz - closestZ;
    return (dx * dx + dz * dz) <= (radius * radius);
  }

  subdivide() {
    const b = this.bounds;
    const midX = (b.minX + b.maxX) * 0.5;
    const midZ = (b.minZ + b.maxZ) * 0.5;
    const nextDepth = this.depth + 1;

    this.nw = new Quadtree({ minX: b.minX, maxX: midX, minZ: b.minZ, maxZ: midZ }, this.capacity, this.maxDepth, nextDepth);
    this.ne = new Quadtree({ minX: midX, maxX: b.maxX, minZ: b.minZ, maxZ: midZ }, this.capacity, this.maxDepth, nextDepth);
    this.sw = new Quadtree({ minX: b.minX, maxX: midX, minZ: midZ, maxZ: b.maxZ }, this.capacity, this.maxDepth, nextDepth);
    this.se = new Quadtree({ minX: midX, maxX: b.maxX, minZ: midZ, maxZ: b.maxZ }, this.capacity, this.maxDepth, nextDepth);
    this.divided = true;

    for (const item of this.items) {
      this._insertIntoChildren(item);
    }
    this.items.length = 0;
  }

  _insertIntoChildren(item) {
    if (this.nw.containsPoint(item.cx, item.cz)) return this.nw.insert(item);
    if (this.ne.containsPoint(item.cx, item.cz)) return this.ne.insert(item);
    if (this.sw.containsPoint(item.cx, item.cz)) return this.sw.insert(item);
    if (this.se.containsPoint(item.cx, item.cz)) return this.se.insert(item);
    return false;
  }

  insert(item) {
    if (!this.containsPoint(item.cx, item.cz)) return false;

    if (!this.divided) {
      if (this.items.length < this.capacity || this.depth >= this.maxDepth) {
        this.items.push(item);
        return true;
      }
      this.subdivide();
    }
    return this._insertIntoChildren(item);
  }

  queryRange(cx, cz, radius, found = []) {
    if (!this.intersectsCircle(cx, cz, radius)) return found;

    const rSq = radius * radius;
    if (!this.divided) {
      for (let i = 0; i < this.items.length; i++) {
        const item = this.items[i];
        const dx = item.cx - cx;
        const dz = item.cz - cz;
        if (dx * dx + dz * dz <= rSq) {
          found.push(item);
        }
      }
      return found;
    }

    this.nw.queryRange(cx, cz, radius, found);
    this.ne.queryRange(cx, cz, radius, found);
    this.sw.queryRange(cx, cz, radius, found);
    this.se.queryRange(cx, cz, radius, found);
    return found;
  }
}

function buildCityBlocks(scene) {
  const group = new THREE.Group();
  group.name = 'AlmadaBuildings';
  const colliders = [];

  // Stream nearby architectural details.
  const quadtree = new Quadtree({
    minX: WORLD_BOUNDS.minX - 50,
    maxX: WORLD_BOUNDS.maxX + 50,
    minZ: WORLD_BOUNDS.minZ - 50,
    maxZ: WORLD_BOUNDS.maxZ + 50
  }, 6, 9);
  const allBlocks = [];

  const FLOOR_HEIGHT = 3.3;
  const material = createPortugueseFacadeMaterial({
    windowGlassColor: 0x2f4658,
    windowWidth: 2.2,
    floorHeight: FLOOR_HEIGHT,
    litProbability: 0.54,
    warmth: 0.80,
    seed: 12.4,
    plaster: 1.0,
    footprintLocal: true
  });

  const surveyedBuildings = REAL_BUILDINGS;
  const hitR = (a, x0, x1, z0, z1) => a.x0 < x1 && a.x1 > x0 && a.z0 < z1 && a.z1 > z0;
  const buildingReserves = [];
  const reserveCells = new Map();
  function addReserve(r) {
    const index = buildingReserves.length;
    buildingReserves.push(r);
    for (let ix = Math.floor(r.x0 / 128); ix <= Math.floor(r.x1 / 128); ix++) {
      for (let iz = Math.floor(r.z0 / 128); iz <= Math.floor(r.z1 / 128); iz++) {
        const key = ix + ',' + iz;
        if (!reserveCells.has(key)) reserveCells.set(key, []);
        reserveCells.get(key).push(index);
      }
    }
  }
  for (const b of surveyedBuildings) addReserve({
    x0: b.minX, x1: b.maxX, z0: b.minZ, z1: b.maxZ, height: b.height + 0.22, polygons: b.polygons
  });
  function nearbyReserves(b, padding = 0) {
    const minX = b.minX - padding, maxX = b.maxX + padding;
    const minZ = b.minZ - padding, maxZ = b.maxZ + padding;
    const found = new Set();
    for (let ix = Math.floor(minX / 128); ix <= Math.floor(maxX / 128); ix++) {
      for (let iz = Math.floor(minZ / 128); iz <= Math.floor(maxZ / 128); iz++) {
        for (const index of reserveCells.get(ix + ',' + iz) || []) {
          if (hitR(buildingReserves[index], minX, maxX, minZ, maxZ)) found.add(index);
        }
      }
    }
    return Array.from(found, (index) => buildingReserves[index]);
  }
  const surveyedRecords = [];
  const plasterOf = new Map();
  const detailsToPlace = [];
  for (const b of surveyedBuildings) {
    // Landmarks (landmarks.js) replace OpenStreetMap's plain box for them, keeping its collider or not.
    const hidden = landmarkHides(b);
    if (hidden) {
      if (hidden.collider) {
        const baseY = lowestGroundUnder(b.polygons);
        for (const polygon of b.polygons) {
          const xs = polygon.outer.map((p) => p.x), zs = polygon.outer.map((p) => p.z);
          colliders.push({ minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), minY: baseY, maxY: baseY + b.height + 0.22, polygon });
        }
      }
      continue;
    }
    const seed = Math.round(b.cx * 31 + b.cz * 17);
    const rand = mulberry32(seed);
    const tone = rand();
    const touching = new Set();
    for (const reserve of nearbyReserves(b, 1)) {
      if (plasterOf.has(reserve.polygons)) touching.add(plasterOf.get(reserve.polygons));
    }
    const override = overrideFor(b);
    const family = override?.family ?? familyOf(b);
    const paint = paintBuilding(b, [...touching], family, override);
    plasterOf.set(b.polygons, paint.plaster);
    // A building with a real shop or service in it always has storefronts, for its name; others are
    // chosen at random, independently of facade style and roof details.
    const storefronts = override?.storefronts ?? (hasRealShop(b) || (b.height >= 6 && mulberry32(seed ^ 0x53544f52)() < 0.55));
    const baseY = lowestGroundUnder(b.polygons);
    const record = { ...b, tone, storefronts, baseY, paint, family, roof: planRoof(b, family), groundFloor: paint.look[1] };
    surveyedRecords.push(record);
    const detail = {
      cx: b.cx, cz: b.cz, minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ,
      cornices: [], chimneys: [], awnings: [], footprints: []
    };
    // Filled by addBuildingDetails below: shops under an awning leave the name to it (createBuildingFootprints)
    record.awnings = detail.awnings;
    const top = b.height + 0.22;
    for (const polygon of b.polygons) {
      const xs = polygon.outer.map((p) => p.x), zs = polygon.outer.map((p) => p.z);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      colliders.push({ minX, maxX, minZ, maxZ, minY: baseY, maxY: baseY + top, polygon });
      detail.footprints.push({ h: top, pts: polygon.outer, holes: polygon.holes });
    }
    detailsToPlace.push({ b: record, detail, rand });
    allBlocks.push(detail);
  }
  for (const { b, detail, rand } of detailsToPlace) {
    const neighbours = nearbyReserves(b, 6);
    if (b.storefronts) b.shopNames = assignShopNames(b, neighbours);
    for (const reserve of addBuildingDetails(b, detail, { rand, neighbours, groundFloor: b.groundFloor })) addReserve(reserve);
    quadtree.insert(detail);
  }
  // Shop walls draw their ground floor with the storefront material, at each facade's own storey height
  group.add(createBuildingFootprints([{ material, records: surveyedRecords, getNeighbours: b => nearbyReserves(b, 2),
    groundFloor: FLOOR_HEIGHT }], createStorefrontMaterial()));

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();

  // ============================================================================
  // STREAMED ARCHITECTURAL DETAILS
  // ============================================================================
  const MAX_CORNICES = 9000;
  const MAX_CHIMNEYS = 2600;
  const MAX_AWNINGS = 1800;

  // 1. Projecting horizontal stone cornices & parapet ledges
  const corniceMat = new THREE.MeshStandardNodeMaterial({ color: 0xc8bca6, roughness: 0.78, metalness: 0.08 });
  const corniceInst = new THREE.InstancedMesh(unitBox, corniceMat, MAX_CORNICES);
  corniceInst.castShadow = true;
  corniceInst.receiveShadow = true;
  corniceInst.frustumCulled = false;
  group.add(corniceInst);

  // 2. Whitewashed chimney stacks, each with a stone cap
  const chimneyMat = new THREE.MeshStandardNodeMaterial({ color: 0xe9e3d4, roughness: 0.9, metalness: 0.0 });
  const chimneyInst = new THREE.InstancedMesh(unitBox, chimneyMat, MAX_CHIMNEYS);
  chimneyInst.castShadow = chimneyInst.receiveShadow = true;
  chimneyInst.frustumCulled = false;
  group.add(chimneyInst);

  // 3. Ground-floor shop awnings and projecting blade signs, hung on the shops the storefront material paints, and the
  //    lights under the nearest awnings
  const storefrontDetails = createStorefrontDetails(group, scene, MAX_AWNINGS);

  // ============================================================================
  // STREAMING AROUND THE PLAYER / CAMERA
  // ============================================================================
  let lastStreamX = Infinity;
  let lastStreamZ = Infinity;
  const STREAM_RADIUS = 560; // High-detail architectural radius around player in meters

  // Streaming rewrites only the active prefix; unused pool capacity need not cross the GPU queue.
  function flagRange(attribute, count) {
    if (count === 0) return;
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
  }

  function update(focusX, focusZ, force = false) {
    const dx = focusX - lastStreamX;
    const dz = focusZ - lastStreamZ;
    if (!force && (dx * dx + dz * dz) < 324) {
      // Player moved less than 18m since last Quadtree stream update
      return;
    }
    lastStreamX = focusX;
    lastStreamZ = focusZ;

    const nearbyBlocks = quadtree.queryRange(focusX, focusZ, STREAM_RADIUS);
    // Sort closest blocks first so if any pool hits capacity, closest blocks around the player always win
    nearbyBlocks.sort((a, b) => {
      const da = (a.cx - focusX) * (a.cx - focusX) + (a.cz - focusZ) * (a.cz - focusZ);
      const db = (b.cx - focusX) * (b.cx - focusX) + (b.cz - focusZ) * (b.cz - focusZ);
      return da - db;
    });

    let corniceCount = 0;
    let chimneyCount = 0;
    let awningBlocks = 0;
    storefrontDetails.begin();

    for (const blk of nearbyBlocks) {
      const collectNearLights = blk.awnings.length > 0 && awningBlocks++ < 20;

      // 1. Stone cornices & setback ledges, hung just below their roof line (top 0.1h under it, so no two ledges or
      //    roofs share a plane) so roofs & terraces keep their own roofing instead of a stone lid
      for (let i = 0; i < blk.cornices.length && corniceCount < MAX_CORNICES; i++) {
        const c = blk.cornices[i];
        dummy.rotation.set(0, c.ry || 0, 0);
        dummy.position.set(c.x, c.y - c.h * 0.6, c.z);
        dummy.scale.set(c.w, c.h, c.d);
        dummy.updateMatrix();
        corniceInst.setMatrixAt(corniceCount++, dummy.matrix);
      }

      // 2. Chimney stacks, with a cap wider than the stack
      for (let i = 0; i < blk.chimneys.length && chimneyCount < MAX_CHIMNEYS && corniceCount < MAX_CORNICES; i++) {
        const c = blk.chimneys[i];
        dummy.rotation.set(0, c.ry || 0, 0);
        dummy.position.set(c.x, c.y + c.h * 0.5, c.z);
        dummy.scale.set(c.w, c.h, c.d);
        dummy.updateMatrix();
        chimneyInst.setMatrixAt(chimneyCount++, dummy.matrix);
        dummy.position.set(c.x, c.y + c.h + 0.07, c.z);
        dummy.scale.set(c.w + 0.16, 0.14, c.d + 0.16);
        dummy.updateMatrix();
        corniceInst.setMatrixAt(corniceCount++, dummy.matrix);
      }

      // 3. Shop awnings & blade signs
      for (let i = 0; i < blk.awnings.length; i++) {
        if (!storefrontDetails.add(blk.awnings[i], collectNearLights)) break;
      }

    }
    dummy.rotation.set(0, 0, 0);

    corniceInst.count = corniceCount;
    flagRange(corniceInst.instanceMatrix, corniceCount);

    chimneyInst.count = chimneyCount;
    flagRange(chimneyInst.instanceMatrix, chimneyCount);

    storefrontDetails.end();

  }

  update(SPAWN.x, SPAWN.z, true);

  scene.add(group);
  return {
    group,
    colliders,
    allBlocks,
    update,
    updateLights: storefrontDetails.updateLights
  };
}

export { buildCityBlocks };
