import * as THREE from 'three/webgpu';

// Real names and numbers on the buildings, all from OpenStreetMap (city-geodata.js and the street
// names street-attributes.js put on the streets): a street-name plaque (white tile, blue letters)
// on the corner buildings at both ends of every named street, the door number of every mapped
// address on the wall facing its street, and the name plate of every named building, school,
// hospital and clinic. Nothing here is invented: a building without a mapped name or number has
// none. The text lives in two canvas atlases; each sign is a quad on its wall.

const NAME_CELL = { w: 256, h: 64 }, NAME_COLS = 16, NAME_ROWS = 64; // 4096 x 4096
const NUMBER_CELL = { w: 64, h: 40 }, NUMBER_COLS = 32, NUMBER_ROWS = 32; // 2048 x 1280
const WALL_CELL = 16;
const WALL_REACH = 9;

const PLAQUE = { w: 1.1, h: 0.275, y: 3.55 };
const NUMBER = { w: 0.3, h: 0.19, y: 2.25 };
const NAMEPLATE = { w: 1.8, h: 0.45, y: 3.6 };

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > z) !== (b.z > z) && x < a.x + (b.x - a.x) * (z - a.z) / (b.z - a.z)) inside = !inside;
  }
  return inside;
}

// Building walls by cell, each with its outward normal.
function wallIndex(buildings) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const building of buildings) {
    for (const polygon of building.polygons) {
      const ring = polygon.outer;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 1.2) continue;
        const tx = (b.x - a.x) / length, tz = (b.z - a.z) / length;
        let nx = tz, nz = -tx;
        const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
        if (pointInRing(mx + nx * 0.2, mz + nz * 0.2, ring)) { nx = -nx; nz = -nz; }
        const wall = { ax: a.x, az: a.z, tx, tz, nx, nz, length, building, ring };
        for (let cx = Math.floor(Math.min(a.x, b.x) / WALL_CELL); cx <= Math.floor(Math.max(a.x, b.x) / WALL_CELL); cx++) {
          for (let cz = Math.floor(Math.min(a.z, b.z) / WALL_CELL); cz <= Math.floor(Math.max(a.z, b.z) / WALL_CELL); cz++) {
            const k = key(cx, cz);
            const list = cells.get(k);
            if (list) list.push(wall); else cells.set(k, [wall]);
          }
        }
      }
    }
  }
  // Walls within `reach` of (x, z): { wall, s (along it), distance }, nearest first.
  return (x, z, reach) => {
    const found = [];
    const seen = new Set();
    for (let cx = Math.floor((x - reach) / WALL_CELL); cx <= Math.floor((x + reach) / WALL_CELL); cx++) {
      for (let cz = Math.floor((z - reach) / WALL_CELL); cz <= Math.floor((z + reach) / WALL_CELL); cz++) {
        for (const w of cells.get(key(cx, cz)) || []) {
          if (seen.has(w)) continue;
          seen.add(w);
          const s = Math.max(0, Math.min(w.length, (x - w.ax) * w.tx + (z - w.az) * w.tz));
          const distance = Math.hypot(w.ax + w.tx * s - x, w.az + w.tz * s - z);
          if (distance <= reach) found.push({ wall: w, s, distance });
        }
      }
    }
    return found.sort((a, b) => a.distance - b.distance);
  };
}

// A canvas atlas with one cell per distinct text, drawn by `draw(ctx, text, w, h)`.
function createAtlas(cell, cols, rows, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = cell.w * cols;
  canvas.height = cell.h * rows;
  const ctx = canvas.getContext('2d');
  const index = new Map();
  return {
    // UV rectangle [u0, v0, u1, v1] for the text, or null once the atlas is full.
    uv(text) {
      let i = index.get(text);
      if (i === undefined) {
        if (index.size >= cols * rows) return null;
        i = index.size;
        index.set(text, i);
        const c = i % cols, r = Math.floor(i / cols);
        ctx.save();
        ctx.translate(c * cell.w, r * cell.h);
        ctx.beginPath();
        ctx.rect(0, 0, cell.w, cell.h);
        ctx.clip();
        draw(ctx, text, cell.w, cell.h);
        ctx.restore();
      }
      const c = i % cols, r = Math.floor(i / cols);
      return [c / cols, 1 - (r + 1) / rows, (c + 1) / cols, 1 - r / rows];
    },
    texture() {
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      return texture;
    },
    get size() { return index.size; }
  };
}

function fitText(ctx, text, maxWidth, size, weight, family = '"Helvetica Neue", Arial, sans-serif') {
  let px = size;
  ctx.font = `${weight} ${px}px ${family}`;
  while (ctx.measureText(text).width > maxWidth && px > 8) {
    px -= 1;
    ctx.font = `${weight} ${px}px ${family}`;
  }
  return px;
}

// Two lines when a long name would shrink too much on one.
function splitName(ctx, text, maxWidth, size, weight) {
  ctx.font = `${weight} ${size}px "Helvetica Neue", Arial, sans-serif`;
  if (ctx.measureText(text).width <= maxWidth * 1.15) return [text];
  const words = text.split(' ');
  let best = [text], bestScore = Infinity;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
    const score = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
    if (score < bestScore) { bestScore = score; best = [a, b]; }
  }
  return best;
}

function drawPlaque(ctx, text, w, h) {
  // A street-name tile: white glaze, a blue border, blue capitals.
  ctx.fillStyle = '#f4f2ec';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#1f4f9a';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.fillStyle = '#1f4f9a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const upper = text.toLocaleUpperCase('pt-PT');
  const lines = splitName(ctx, upper, w - 24, 22, 700);
  const px = Math.min(...lines.map((line) => fitText(ctx, line, w - 24, lines.length > 1 ? 19 : 24, 700)));
  ctx.font = `700 ${px}px "Helvetica Neue", Arial, sans-serif`;
  lines.forEach((line, i) => ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * px * 1.1 + 1));
}

function drawNameplate(ctx, text, w, h) {
  // A building's name: dark bronze plate, light letters.
  const name = text.slice(2);
  ctx.fillStyle = '#2d2a26';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#b89a5a';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, w - 6, h - 6);
  ctx.fillStyle = '#efe6cf';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = splitName(ctx, name, w - 20, 22, 600);
  const px = Math.min(...lines.map((line) => fitText(ctx, line, w - 20, lines.length > 1 ? 19 : 24, 600)));
  ctx.font = `600 ${px}px "Helvetica Neue", Arial, sans-serif`;
  lines.forEach((line, i) => ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * px * 1.1 + 1));
}

function drawNumber(ctx, text, w, h) {
  ctx.fillStyle = '#f4f2ec';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#1f4f9a';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, w - 4, h - 4);
  ctx.fillStyle = '#1f2a44';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const px = fitText(ctx, text, w - 10, 26, 700);
  ctx.font = `700 ${px}px "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText(text, w / 2, h / 2 + 1);
}

// options: streets (with .name, street-attributes.js), buildings (building-geodata.js polygons),
// city (city-geodata.js CITY), groundHeight.
function buildCitySigns(scene, { streets, buildings, city, groundHeight }) {
  const walls = wallIndex(buildings);
  const names = createAtlas(NAME_CELL, NAME_COLS, NAME_ROWS, (ctx, text, w, h) => (text.startsWith('B:') ? drawNameplate : drawPlaque)(ctx, text, w, h));
  const numbers = createAtlas(NUMBER_CELL, NUMBER_COLS, NUMBER_ROWS, drawNumber);
  const quads = { names: { positions: [], uvs: [], indices: [] }, numbers: { positions: [], uvs: [], indices: [] } };
  const placed = { plaques: 0, numbers: 0, nameplates: 0 };

  // A sign on a wall: centred `s` metres along it, `size.y` above the ground outside it.
  const putOnWall = (target, uv, hit, size) => {
    const { wall } = hit;
    const s = Math.max(size.w / 2 + 0.1, Math.min(wall.length - size.w / 2 - 0.1, hit.s));
    if (wall.length < size.w + 0.2) return false;
    const x = wall.ax + wall.tx * s + wall.nx * 0.04, z = wall.az + wall.tz * s + wall.nz * 0.04;
    const y = groundHeight(x + wall.nx * 0.6, z + wall.nz * 0.6) + size.y;
    const rx = wall.nz, rz = -wall.nx; // The reader's right, facing the wall.
    const hw = size.w / 2, hh = size.h / 2;
    const base = target.positions.length / 3;
    target.positions.push(x - rx * hw, y - hh, z - rz * hw, x + rx * hw, y - hh, z + rz * hw, x + rx * hw, y + hh, z + rz * hw, x - rx * hw, y + hh, z - rz * hw);
    const [u0, v0, u1, v1] = uv;
    target.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return true;
  };

  // Street-name plaques: near each end of a named street, on a wall beside it that runs along it
  // and faces it. One per end, and no repeat of a name within 25 m.
  const plaqueSpots = [];
  const streetsByName = new Map();
  for (const street of streets) {
    if (!street.name) continue;
    if (!streetsByName.has(street.name)) streetsByName.set(street.name, []);
    streetsByName.get(street.name).push(street);
    const pts = street.points;
    for (const end of [0, pts.length - 1]) {
      const [ex, ez] = pts[end];
      const [nx2, nz2] = pts[end === 0 ? 1 : pts.length - 2];
      const length = Math.hypot(nx2 - ex, nz2 - ez);
      if (length < 1) continue;
      const tx = (nx2 - ex) / length, tz = (nz2 - ez) / length;
      const inset = Math.min(length * 0.5, street.width / 2 + 3);
      const px = ex + tx * inset, pz = ez + tz * inset;
      if (plaqueSpots.some(([n, x, z]) => n === street.name && Math.hypot(x - px, z - pz) < 25)) continue;
      const hit = walls(px, pz, street.width / 2 + WALL_REACH).find(({ wall, s }) => {
        if (Math.abs(wall.tx * tx + wall.tz * tz) < 0.8) return false;
        const wx = wall.ax + wall.tx * s - px, wz = wall.az + wall.tz * s - pz;
        return wall.nx * wx + wall.nz * wz < 0; // The wall faces the street.
      });
      if (!hit) continue;
      const uv = names.uv(street.name);
      if (uv && putOnWall(quads.names, uv, hit, PLAQUE)) {
        plaqueSpots.push([street.name, px, pz]);
        placed.plaques++;
      }
    }
  }

  // The nearest point of the named street (or of any street), for the wall a number or name faces.
  const nearestOn = (list, x, z) => {
    let best = null, bestDistance = Infinity;
    for (const street of list) {
      const pts = street.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
        const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
        if (d < bestDistance) { bestDistance = d; best = [ax + dx * t, az + dz * t]; }
      }
    }
    return bestDistance < 60 ? best : null;
  };
  const allNamed = [...streetsByName.values()].flat();
  // The wall of the building at (x, z) that faces the point (fx, fz), nearest it.
  const facingWall = (x, z, fx, fz) => {
    const near = walls(x, z, 14);
    if (!near.length) return null;
    const building = near[0].wall.building;
    let best = null, bestScore = Infinity;
    for (const hit of near) {
      if (hit.wall.building !== building) continue;
      const w = hit.wall;
      const s = fx === null ? hit.s : Math.max(0, Math.min(w.length, (fx - w.ax) * w.tx + (fz - w.az) * w.tz));
      const wx = w.ax + w.tx * s, wz = w.az + w.tz * s;
      if (fx !== null && (fx - wx) * w.nx + (fz - wz) * w.nz < 0) continue; // Faces away from the street.
      const score = fx === null ? hit.distance : Math.hypot(fx - wx, fz - wz);
      if (score < bestScore) { bestScore = score; best = { wall: w, s: fx === null ? hit.s : Math.max(0, Math.min(w.length, (x - w.ax) * w.tx + (z - w.az) * w.tz)), distance: hit.distance }; }
    }
    return best;
  };

  // Door numbers.
  const usedNumbers = new Set();
  for (const [x, z, number, streetName] of city.addresses || []) {
    const street = nearestOn(streetsByName.get(streetName) || allNamed, x, z);
    const hit = facingWall(x, z, street ? street[0] : null, street ? street[1] : null);
    if (!hit) continue;
    const key = `${number}|${Math.round(hit.wall.ax + hit.wall.tx * hit.s)}|${Math.round(hit.wall.az + hit.wall.tz * hit.s)}`;
    if (usedNumbers.has(key)) continue;
    usedNumbers.add(key);
    const uv = numbers.uv(number);
    if (uv && putOnWall(quads.numbers, uv, hit, NUMBER)) placed.numbers++;
  }

  // Building names: named buildings, schools, hospitals and clinics, each once.
  const seenNames = [];
  for (const [x, z, name] of [...(city.namedBuildings || []), ...(city.institutions || [])]) {
    if (!name || seenNames.some(([n, sx, sz]) => n === name && Math.hypot(sx - x, sz - z) < 60)) continue;
    const street = nearestOn(allNamed.length ? allNamed : streets, x, z);
    const hit = facingWall(x, z, street ? street[0] : null, street ? street[1] : null);
    if (!hit || hit.distance > 14) continue;
    const uv = names.uv(`B:${name}`);
    if (uv && putOnWall(quads.names, uv, hit, NAMEPLATE)) {
      seenNames.push([name, x, z]);
      placed.nameplates++;
    }
  }

  const group = new THREE.Group();
  group.name = 'CitySigns';
  for (const [key, atlas] of [['names', names], ['numbers', numbers]]) {
    const q = quads[key];
    if (!q.indices.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(q.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(q.uvs, 2));
    geometry.setIndex(q.indices);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardNodeMaterial({ map: atlas.texture(), roughness: 0.35, metalness: 0 });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `CitySigns-${key}`;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  scene.add(group);
  group.updateMatrixWorld(true);
  console.info(`[signs] ${placed.plaques} street plaques, ${placed.numbers} door numbers, ${placed.nameplates} building names`);
  return { group, placed };
}

// The façade each point faces its street from: for every [x, z, ...] in `points`, the wall of the
// building at (x, z) with a street in front of it (the nearest such wall, at least 3 m long), as
// { x, z, tx, tz, nx, nz, of }: the point on the wall, the direction along it, the outward normal and
// the entry it was found for. Points with no such wall near are skipped.
function facadeSpots(buildings, streets, points) {
  const walls = wallIndex(buildings);
  // Street segments by 24 m cell.
  const CELL = 24, segs = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const street of streets) {
    const pts = street.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++) {
        for (let cz = Math.floor(Math.min(az, bz) / CELL); cz <= Math.floor(Math.max(az, bz) / CELL); cz++) {
          const k = key(cx, cz);
          if (!segs.has(k)) segs.set(k, []);
          segs.get(k).push([ax, az, bx, bz]);
        }
      }
    }
  }
  const streetNear = (x, z, range) => {
    for (let cx = Math.floor((x - range) / CELL); cx <= Math.floor((x + range) / CELL); cx++) {
      for (let cz = Math.floor((z - range) / CELL); cz <= Math.floor((z + range) / CELL); cz++) {
        for (const [ax, az, bx, bz] of segs.get(key(cx, cz)) || []) {
          const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
          if (Math.hypot(ax + dx * t - x, az + dz * t - z) < range) return true;
        }
      }
    }
    return false;
  };
  const spots = [];
  for (const entry of points) {
    const [x, z] = entry;
    const hit = walls(x, z, 18).find(({ wall: w, s }) => w.length >= 3 &&
      streetNear(w.ax + w.tx * s + w.nx * 7, w.az + w.tz * s + w.nz * 7, 6));
    if (!hit) continue;
    const w = hit.wall;
    spots.push({ x: w.ax + w.tx * hit.s, z: w.az + w.tz * hit.s, tx: w.tx, tz: w.tz, nx: w.nx, nz: w.nz, of: entry, building: w.building, ring: w.ring, s: hit.s, wallLength: w.length });
  }
  return spots;
}

export { buildCitySigns, facadeSpots, createAtlas, fitText };
