import * as THREE from 'three/webgpu';
import { WALL_KINDS } from './tsl-materials.js';
import { polygonContains } from './building-collision.js';
import { shopsAlong, shopAt } from './building-details.js';
import { slotHoursCode } from './opening-hours.js';
import { groundHeight } from './terrain.js';
import { wallRuns, maxRiseOf } from './building-foundations.js';

function partyWallHeight(record, a, b, neighbours) {
  const dx = b.x - a.x, dz = b.y - a.y, length = Math.hypot(dx, dz);
  let height = 0;
  // Sample along the wall so a single touching corner does not blank the entire facade.
  for (const t of [0.15, 0.5, 0.85]) {
    const x = a.x + dx * t - dz / length, z = a.y + dz * t + dx / length;
    let roof = 0;
    for (const n of neighbours) {
      if (n.polygons === record.polygons || n.height <= 0 ||
        x < n.x0 || x > n.x1 || z < n.z0 || z > n.z1) continue;
      if (n.polygons.some(p => polygonContains(p, x, z))) roof = Math.max(roof, n.height);
    }
    if (!roof) return 0;
    height = Math.max(height, roof);
  }
  return height;
}

// One merged facade/roof mesh per facade material (`buckets`: { material, records, getNeighbours, groundFloor }) and
// 1 km cell. Explicit wall coordinates keep window bays metre-sized on any angle. With a `storefrontMaterial`, the
// ground floor of every shop wall (up to its bucket's `groundFloor` height) goes into one storefront mesh per cell
// instead, a quad per shop, so the facade shaders never run the shop fronts. Records list their `awnings`
// (building-details.js): the shops under them leave their names to the awnings.
const PAINT_STRIDE = 14;

function splitPaint(paints) {
  const wall = [], accent = [], style = [], look = [];
  for (let i = 0; i < paints.length; i += PAINT_STRIDE) {
    wall.push(paints[i], paints[i + 1], paints[i + 2]);
    accent.push(paints[i + 3], paints[i + 4], paints[i + 5]);
    style.push(paints[i + 6], paints[i + 7], paints[i + 8], paints[i + 9]);
    look.push(paints[i + 10], paints[i + 11], paints[i + 12], paints[i + 13]);
  }
  return { paintWall: [wall, 3], paintAccent: [accent, 3], paintStyle: [style, 4], paintLook: [look, 4] };
}


const SAME_POINT = 0.01;
const samePoint = (p, x, z) => Math.abs(p.x - x) < SAME_POINT && Math.abs(p.z - z) < SAME_POINT;

function gableApexOf(roof, a, b) {
  const [q0, q1, q2, q3] = roof.ordered;
  const joins = (p, q) => (samePoint(p, a.x, a.y) && samePoint(q, b.x, b.y)) || (samePoint(p, b.x, b.y) && samePoint(q, a.x, a.y));
  if (joins(q1, q2)) return roof.ridge[1];
  if (joins(q3, q0)) return roof.ridge[0];
  return null;
}

function addRoofTriangle(cell, points, base, height, seed, paintVertex) {
  const [p, q, r] = points;
  const ux = q.x - p.x, uy = q.y - p.y, uz = q.z - p.z, vx = r.x - p.x, vy = r.y - p.y, vz = r.z - p.z;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const flip = ny < 0;
  if (flip) { nx = -nx; ny = -ny; nz = -nz; }
  const length = Math.hypot(nx, ny, nz) || 1;
  const offset = cell.positions.length / 3;
  for (const point of flip ? [p, r, q] : [p, q, r]) {
    cell.positions.push(point.x, point.y, point.z);
    cell.normals.push(nx / length, ny / length, nz / length);
    cell.boxes.push(1, height, height, seed);
    cell.walls.push(0, 0, WALL_KINDS.front, base);
    cell.paints.push(...paintVertex);
  }
  cell.indices.push(offset, offset + 1, offset + 2);
}

function addPitchedRoof(cell, roof, eaveY, base, height, seed, paintVertex) {
  const at = (p, y = eaveY) => ({ x: p.x, y, z: p.z });
  const [q0, q1, q2, q3] = roof.ordered.map((p) => at(p));
  const [r0, r1] = roof.ridge.map((p) => at(p, eaveY + roof.rise));
  const add = (...points) => addRoofTriangle(cell, points, base, height, seed, paintVertex);
  if (roof.kind === 'pyramid') {
    add(q0, q1, r0); add(q1, q2, r0); add(q2, q3, r0); add(q3, q0, r0);
    return;
  }
  add(q0, q1, r1); add(q0, r1, r0);
  add(q2, q3, r0); add(q2, r0, r1);
  if (roof.kind === 'hip') { add(q1, q2, r1); add(q3, q0, r0); }
}

function createBuildingFootprints(buckets, storefrontMaterial = null) {
  const group = new THREE.Group();
  group.name = 'SurveyedBuildings';
  const pipelines = new Map();
  const addChunk = (name, material, attributes, indices) => {
    const geometry = new THREE.BufferGeometry();
    for (const [key, [array, size]] of Object.entries(attributes)) {
      geometry.setAttribute(key, new THREE.Float32BufferAttribute(array, size));
    }
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    // Most cells are too small for scene-culling.js to pick them as big casters on its own: opt in to its stand-ins.
    mesh.userData.shadowStandIn = true;
    if (pipelines.has(material)) mesh.userData.sharesPipelineWith = pipelines.get(material);
    else pipelines.set(material, mesh);
    group.add(mesh);
    return mesh;
  };
  const linear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  const DEFAULT_PAINT = { wall: 0xeadfc2, accent: 0xf1ebdc, style: [0, 0, 0, 0], look: [1, 3.3, 2.2, 0] };
  const cellKey = record => Math.floor(record.cx / 1000) + ',' + Math.floor(record.cz / 1000);
  const shopCells = new Map();

  for (const { material, records, getNeighbours, groundFloor: bucketGroundFloor = Infinity } of buckets) {
    const cells = new Map();
    records.forEach((record, index) => {
      if (!(record.height > 0)) return;
      const key = cellKey(record);
      let cell = cells.get(key);
      if (!cell) cells.set(key, (cell = { positions: [], normals: [], indices: [], boxes: [], walls: [], paints: [] }));
      const groundFloor = record.groundFloor ?? bucketGroundFloor;
      const height = record.height, top = height + 0.22, base = record.baseY ?? 0;
      const roof = record.roof;
      const seed = Math.floor(record.seed ?? index * 29) % 1000 + 0.1 + 0.8 * (record.tone ?? 0.5);
      const neighbours = getNeighbours && height <= 60 ? getNeighbours(record) : [];
      const paint = record.paint ?? DEFAULT_PAINT;
      const paintVertex = [...linear(paint.wall), ...linear(paint.accent), ...paint.style, ...(paint.look ?? DEFAULT_PAINT.look)];
      const awningShops = new Set((record.awnings ?? []).map(a => a.shop));

      for (const polygon of record.polygons) {
        const rings = [polygon.outer, ...(polygon.holes || [])].map((ring, i) => {
          const points = ring.map(p => new THREE.Vector2(p.x, p.z));
          if (points.length > 1 && points[0].equals(points[points.length - 1])) points.pop();
          // Clockwise outer walls face away from the building; courtyard walls face into their holes.
          if (THREE.ShapeUtils.isClockWise(points) !== (i === 0)) points.reverse();
          return points;
        });
        if (rings[0].length < 3) continue;
        rings.forEach((ring, i) => {
          for (let j = 0; j < ring.length; j++) {
            const a = ring[j], b = ring[(j + 1) % ring.length];
            const dx = b.x - a.x, dz = b.y - a.y, width = Math.hypot(dx, dz);
            if (width === 0) continue;
            const nx = -dz / width, nz = dx / width;
            const adjacentHeight = !i && neighbours.length ? partyWallHeight(record, a, b, neighbours) : 0;
            const kind = i ? WALL_KINDS.rear : adjacentHeight ? WALL_KINDS.lotLine
              : record.storefronts ? WALL_KINDS.shop : WALL_KINDS.front;
            const exposedHeight = adjacentHeight ? Math.max(0, top - adjacentHeight) : height;
            // Match the positive-world-axis tangent used by the shared interior-map view ray.
            const reverse = (Math.abs(dz) >= Math.abs(dx) ? dz : dx) < 0;
            const shopFront = storefrontMaterial && kind === WALL_KINDS.shop && top > groundFloor;
            const maxRise = Number.isFinite(groundFloor) ? maxRiseOf(height, groundFloor) : 0;
            const units = shopFront ? shopsAlong(width) : 0;
            const addFace = (run, from, to, faceKind, origin, wallHeight) => {
              const offset = cell.positions.length / 3;
              cell.positions.push(run.x0, from, run.z0, run.x1, from, run.z1, run.x0, to, run.z0, run.x1, to, run.z1);
              for (let k = 0; k < 4; k++) {
                cell.normals.push(nx, 0, nz);
                // Footprint walls use the box's unused depth for the exposed height above adjoining roofs.
                cell.boxes.push(width, wallHeight, adjacentHeight ? exposedHeight : wallHeight, seed);
                const along = k % 2 ? run.t1 : run.t0;
                cell.walls.push(reverse ? 1 - along : along, k < 2 ? to - from : 0, faceKind, origin);
                cell.paints.push(...paintVertex);
              }
              cell.indices.push(offset, offset + 1, offset + 2, offset + 2, offset + 1, offset + 3);
            };
            let lastOrigin = base;
            for (const run of wallRuns(groundHeight, a.x, a.y, b.x, b.y, { base, maxRise, units })) {
              const rise = run.origin - base;
              lastOrigin = run.origin;
              const bottom = shopFront ? run.origin + groundFloor : run.floor;
              addFace(run, bottom, top + base, kind, run.origin, height - rise);
              if (!shopFront) continue;
              const sill = run.origin + 0.22;
              if (sill - run.floor > 0.02) addFace(run, run.floor, sill, WALL_KINDS.front, run.origin, height - rise);
              let shop = shopCells.get(key);
              if (!shop) shopCells.set(key, (shop = { positions: [], normals: [], indices: [], walls: [], shops: [], bases: [] }));
              const shopWidth = width / units;
              const { shop: id, seed: shopSeed, namePick, lit } = shopAt((run.x0 + run.x1) / 2, (run.z0 + run.z1) / 2, record.shopNames);
              const o = shop.positions.length / 3;
              shop.positions.push(run.x0, sill, run.z0, run.x1, sill, run.z1, run.x0, bottom, run.z0, run.x1, bottom, run.z1);
              for (let k = 0; k < 4; k++) {
                shop.normals.push(nx, 0, nz);
                shop.bases.push(run.origin);
                // Metres from the shop's left end, its width and the top of its front; who keeps it
                shop.walls.push(k % 2 ? shopWidth : 0, shopWidth, groundFloor);
                shop.shops.push(shopSeed, namePick, slotHoursCode(id) ?? (lit ? 1 : 0), awningShops.has(id) ? 1 : 0);
              }
              shop.indices.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
            }
            const gableApex = !i && roof?.kind === 'gable' ? gableApexOf(roof, a, b) : null;
            if (gableApex) {
              const origin = lastOrigin, offset = cell.positions.length / 3, rise = roof.rise;
              cell.positions.push(a.x, top + base, a.y, b.x, top + base, b.y, gableApex.x, top + base + rise, gableApex.z);
              [[reverse ? 1 : 0, 0], [reverse ? 0 : 1, 0], [0.5, -rise]].forEach(([along, fromTop]) => {
                cell.normals.push(nx, 0, nz);
                cell.boxes.push(width, height - (origin - base), height - (origin - base), seed);
                cell.walls.push(along, fromTop, kind, origin);
                cell.paints.push(...paintVertex);
              });
              cell.indices.push(offset, offset + 1, offset + 2);
            }
          }
        });
        if (roof) {
          addPitchedRoof(cell, roof, top + base, base, height, seed, paintVertex);
          continue;
        }
        const triangles = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1));
        const points = rings.flat(), offset = cell.positions.length / 3;
        for (const p of points) {
          cell.positions.push(p.x, top + base, p.y);
          cell.normals.push(0, 1, 0);
          cell.boxes.push(1, height, height, seed);
          cell.walls.push(0, 0, WALL_KINDS.front, base);
          cell.paints.push(...paintVertex);
        }
        for (const [a, b, c] of triangles) cell.indices.push(offset + a, offset + c, offset + b);
      }
    });
    for (const cell of cells.values()) {
      if (!cell.indices.length) continue;
      addChunk('SurveyedBuildingChunk', material, { position: [cell.positions, 3], normal: [cell.normals, 3],
        box: [cell.boxes, 4], facadeWall: [cell.walls, 4], ...splitPaint(cell.paints) }, cell.indices);
    }
  }

  for (const shop of shopCells.values()) {
    const mesh = addChunk('SurveyedStorefrontChunk', storefrontMaterial, { position: [shop.positions, 3],
      normal: [shop.normals, 3], shopWall: [shop.walls, 3], shop: [shop.shops, 4], baseY: [shop.bases, 1] }, shop.indices);
    // Shop floors line every street at eye level: drawn before the rest, they hide the walls behind them early
    mesh.renderOrder = -1;
  }
  return group;
}

export { createBuildingFootprints };
