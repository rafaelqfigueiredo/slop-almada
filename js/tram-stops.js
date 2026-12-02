import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRAM_LENGTH } from './tram-vehicle.js';

const PLATFORM_WIDTH = 3.2;
const PLATFORM_LENGTH = TRAM_LENGTH + 4;
const PLATFORM_LIFT = 0.12;
const KERB_CLEARANCE = 1.75;
const SHELTER_LENGTH = 6.4;
const SIGN_WIDTH = 2.0;
const SIGN_HEIGHT = 0.62;
const SIGN_POLE_HEIGHT = 3.1;
const SIGN_FONT = '700 62px "Helvetica Neue", Arial, sans-serif';
const MTS_BLUE = '#0e5fa8';
const LIME = '#a5c93a';

const right = (heading) => [-Math.cos(heading), Math.sin(heading)];

function signTexture(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 200;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = MTS_BLUE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = LIME;
  ctx.fillRect(0, canvas.height - 22, canvas.width, 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 30px "Helvetica Neue", Arial, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('MTS  METRO TRANSPORTES DO SUL', 28, 52);
  ctx.font = SIGN_FONT;
  let size = 62;
  while (ctx.measureText(name).width > canvas.width - 56 && size > 28) {
    size -= 2;
    ctx.font = SIGN_FONT.replace('62px', `${size}px`);
  }
  ctx.fillText(name, 28, 136);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function colouredBox(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.deleteAttribute('uv');
  g.translate(x, y, z);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = color.r; colors[i + 1] = color.g; colors[i + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

const distanceToPolyline = (x, z, line) => {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i], [bx, bz] = line[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return line.length === 1 ? Math.hypot(x - line[0][0], z - line[0][1]) : best;
};

function platformPlacement(track, stop) {
  const hit = track.project(stop.x, stop.z);
  const centre = track.sample(hit.s);
  const [rx, rz] = right(centre.heading);
  const nearest = stop.platforms.reduce((best, line) => {
    const d = distanceToPolyline(centre.x, centre.z, line);
    return d < best.d ? { d, line } : best;
  }, { d: Infinity, line: null });
  let side = 1;
  if (nearest.line) {
    const mid = nearest.line[Math.floor(nearest.line.length / 2)];
    side = (mid[0] - centre.x) * rx + (mid[1] - centre.z) * rz >= 0 ? 1 : -1;
  }
  return { s: hit.s, x: centre.x, z: centre.z, heading: centre.heading, side, rx, rz };
}

function placed(geometry, frame, across, y, along) {
  geometry.rotateY(frame.heading);
  geometry.translate(frame.x + frame.rx * across + frame.fx * along, y, frame.z + frame.rz * across + frame.fz * along);
  return geometry;
}

function platformFrame(track, stop) {
  const placement = platformPlacement(track, stop);
  const lateral = placement.side * (KERB_CLEARANCE + PLATFORM_WIDTH / 2);
  return {
    ...placement,
    x: placement.x + placement.rx * lateral,
    z: placement.z + placement.rz * lateral,
    fx: Math.sin(placement.heading),
    fz: Math.cos(placement.heading)
  };
}

function shelterParts(frame, top) {
  const colors = { dark: new THREE.Color(0x3b4148), wood: new THREE.Color(0x9a6b3f), glass: new THREE.Color(0x9cc4d6) };
  const back = frame.side * (PLATFORM_WIDTH / 2 - 0.4);
  const half = SHELTER_LENGTH / 2;
  const at = (g, across, y, along) => placed(g, frame, across, top + y, along);
  const steel = [
    at(colouredBox(1.9, 0.12, SHELTER_LENGTH + 0.4, 0, 0, 0, colors.dark), back - frame.side * 0.65, 2.4, 0),
    at(colouredBox(0.1, 2.4, 0.1, 0, 0, 0, colors.dark), back, 1.2, -half + 0.1),
    at(colouredBox(0.1, 2.4, 0.1, 0, 0, 0, colors.dark), back, 1.2, half - 0.1),
    at(colouredBox(0.1, 2.4, 0.1, 0, 0, 0, colors.dark), back, 1.2, 0),
    at(colouredBox(0.5, 0.06, 3.0, 0, 0, 0, colors.wood), back - frame.side * 0.35, 0.5, 0),
    at(colouredBox(0.5, 0.4, 0.06, 0, 0, 0, colors.dark), back - frame.side * 0.35, 0.28, -1.4),
    at(colouredBox(0.5, 0.4, 0.06, 0, 0, 0, colors.dark), back - frame.side * 0.35, 0.28, 1.4)
  ];
  const glass = [at(colouredBox(0.03, 1.9, SHELTER_LENGTH - 0.25, 0, 0, 0, colors.glass), back + frame.side * 0.04, 1.2, 0)];
  return { steel, glass };
}

function buildSigns(group, stop, frame, y) {
  const poleGeometry = new THREE.CylinderGeometry(0.045, 0.05, SIGN_POLE_HEIGHT, 8);
  const poleMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x3b4148, roughness: 0.5, metalness: 0.5 });
  const signMaterial = new THREE.MeshStandardNodeMaterial({ map: signTexture(stop.name), roughness: 0.55, metalness: 0 });
  const across = frame.side * (PLATFORM_WIDTH / 2 - 0.3), along = PLATFORM_LENGTH / 2 - 2.5;
  const x = frame.x + frame.rx * across + frame.fx * along, z = frame.z + frame.rz * across + frame.fz * along;
  const pole = new THREE.Mesh(poleGeometry, poleMaterial);
  pole.position.set(x, y + SIGN_POLE_HEIGHT / 2, z);
  pole.castShadow = true;
  group.add(pole);
  for (const facing of [1, -1]) {
    const board = new THREE.Mesh(new THREE.PlaneGeometry(SIGN_WIDTH, SIGN_HEIGHT), signMaterial);
    board.rotation.y = frame.heading + facing * Math.PI / 2;
    board.position.set(x - facing * frame.rx * 0.06, y + SIGN_POLE_HEIGHT - SIGN_HEIGHT / 2 - 0.05, z - facing * frame.rz * 0.06);
    group.add(board);
  }
}

const PLATFORM_STEP = 2;
const SKIRT = 0.35;
const TACTILE_WIDTH = 0.42;

function platformRows(frame, heightAt) {
  const pieces = Math.ceil(PLATFORM_LENGTH / PLATFORM_STEP);
  return Array.from({ length: pieces + 1 }, (_, i) => {
    const along = -PLATFORM_LENGTH / 2 + (PLATFORM_LENGTH * i) / pieces;
    return [-1, 1].map((edge) => {
      const across = edge * frame.side * (PLATFORM_WIDTH / 2);
      const x = frame.x + frame.rx * across + frame.fx * along, z = frame.z + frame.rz * across + frame.fz * along;
      return [x, heightAt(x, z) + PLATFORM_LIFT, z];
    });
  });
}

function platformGeometry(frame, heightAt, concrete, tactile) {
  const rows = platformRows(frame, heightAt);
  const positions = [], colors = [], indices = [];
  const strip = (a, b, color) => {
    const base = positions.length / 3;
    for (let i = 0; i < a.length; i++) {
      positions.push(...a[i], ...b[i]);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
    for (let i = 0; i < a.length - 1; i++) {
      const k = base + i * 2;
      indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  };
  const near = rows.map((r) => r[0]), far = rows.map((r) => r[1]);
  const lower = (edge) => edge.map(([x, y, z]) => [x, y - SKIRT, z]);
  const inner = near.map((p, i) => p.map((v, k) => v + (far[i][k] - v) * (TACTILE_WIDTH / PLATFORM_WIDTH)));
  strip(inner, far, concrete);
  strip(near, inner, tactile);
  strip(near, lower(near), concrete);
  strip(far, lower(far), concrete);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildStops({ stops, tracks, heightAt }) {
  const group = new THREE.Group();
  group.name = 'TramStops';
  const paving = [], steel = [], glass = [];
  const concrete = new THREE.Color(0x77736a), tactile = new THREE.Color(0xd9b84a);
  const frames = [];

  for (const stop of stops) {
    for (const track of tracks) {
      if (track.project(stop.x, stop.z).distance > 25) continue;
      const frame = platformFrame(track, stop);
      if (frames.some((f) => Math.hypot(f.x - frame.x, f.z - frame.z) < 8)) continue;
      frames.push(frame);

      const top = Math.max(...platformRows(frame, heightAt).flat().map((p) => p[1]));
      paving.push(platformGeometry(frame, heightAt, concrete, tactile));
      const parts = shelterParts(frame, top);
      steel.push(...parts.steel);
      glass.push(...parts.glass);
      buildSigns(group, stop, frame, top);
    }
  }

  const materials = {
    paving: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide }),
    steel: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }),
    glass: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.28 })
  };
  for (const [name, list] of [['paving', paving], ['steel', steel], ['glass', glass]]) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(list, false), materials[name]);
    mesh.name = `TramStop-${name}`;
    mesh.castShadow = name !== 'glass';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

export { buildStops };
