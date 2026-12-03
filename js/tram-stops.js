import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRAM_LENGTH } from './tram-vehicle.js';

const PLATFORM_WIDTH = 3.2;
const PLATFORM_LENGTH = TRAM_LENGTH + 4;
const PLATFORM_LIFT = 0.3; // Level boarding for the low-floor Combino trams.
const RAMP_LENGTH = 3.6; // An accessible ramp down to street level at each end.
const KERB_CLEARANCE = 1.75;
const SHELTER_LENGTH = 12;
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
  const blue = new THREE.Color(MTS_BLUE), lime = new THREE.Color(LIME), screen = new THREE.Color(0x101418), grey = new THREE.Color(0xb9bdc0);
  const roofSpan = 2.5;
  const steel = [
    // Roof frame: two edge beams, cross beams, columns along the back.
    at(colouredBox(0.14, 0.18, SHELTER_LENGTH + 0.4, 0, 0, 0, colors.dark), back - frame.side * 0.05, 2.75, 0),
    at(colouredBox(0.14, 0.12, SHELTER_LENGTH + 0.4, 0, 0, 0, colors.dark), back - frame.side * roofSpan, 2.62, 0),
    // A thin lime fascia along the platform edge of the roof.
    at(colouredBox(0.04, 0.16, SHELTER_LENGTH + 0.4, 0, 0, 0, lime), back - frame.side * (roofSpan + 0.08), 2.62, 0)
  ];
  for (let k = 0; k <= 4; k++) {
    const along = -half + (SHELTER_LENGTH * k) / 4;
    steel.push(at(colouredBox(0.12, 2.7, 0.12, 0, 0, 0, colors.dark), back, 1.35, along));
    steel.push(at(colouredBox(roofSpan, 0.1, 0.08, 0, 0, 0, colors.dark), back - frame.side * roofSpan / 2, 2.7, along));
  }
  // Benches in the two middle bays.
  for (const along of [-half / 2, half / 2]) {
    steel.push(at(colouredBox(0.45, 0.06, 2.4, 0, 0, 0, colors.wood), back - frame.side * 0.32, 0.47, along));
    steel.push(at(colouredBox(0.06, 0.4, 2.4, 0, 0, 0, colors.wood), back - frame.side * 0.1, 0.75, along));
    for (const e of [-1.1, 1.1]) steel.push(at(colouredBox(0.4, 0.44, 0.06, 0, 0, 0, colors.dark), back - frame.side * 0.32, 0.22, along + e));
  }
  // Ticket machine beyond the shelter, facing the platform; validators by the boarding points.
  const tm = half + 1.4;
  steel.push(at(colouredBox(0.55, 1.75, 0.7, 0, 0, 0, blue), back - frame.side * 0.35, 0.875, tm));
  steel.push(at(colouredBox(0.02, 0.4, 0.34, 0, 0, 0, screen), back - frame.side * 0.635, 1.35, tm));
  steel.push(at(colouredBox(0.02, 0.12, 0.5, 0, 0, 0, lime), back - frame.side * 0.635, 1.65, tm));
  for (const along of [-half - 1.6, 0.0, half + 3.2]) {
    steel.push(at(colouredBox(0.1, 1.15, 0.1, 0, 0, 0, grey), back - frame.side * 1.25, 0.575, along));
    steel.push(at(colouredBox(0.22, 0.28, 0.18, 0, 0, 0, blue), back - frame.side * 1.25, 1.25, along));
  }
  const glass = [
    at(colouredBox(0.03, 2.2, SHELTER_LENGTH - 0.25, 0, 0, 0, colors.glass), back + frame.side * 0.08, 1.35, 0),
    at(colouredBox(roofSpan, 0.03, SHELTER_LENGTH + 0.3, 0, 0, 0, colors.glass), back - frame.side * roofSpan / 2, 2.78, 0)
  ];
  return { steel, glass };
}

function followSurface(geometry, surface) {
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) position.setY(i, position.getY(i) + surface(position.getX(i), position.getZ(i)));
  return geometry;
}

function buildSigns(group, stop, frame, surface) {
  const poleGeometry = new THREE.CylinderGeometry(0.045, 0.05, SIGN_POLE_HEIGHT, 8);
  const poleMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x3b4148, roughness: 0.5, metalness: 0.5 });
  const signMaterial = new THREE.MeshStandardNodeMaterial({ map: signTexture(stop.name), roughness: 0.55, metalness: 0 });
  const across = frame.side * (PLATFORM_WIDTH / 2 - 0.3), along = PLATFORM_LENGTH / 2 - 2.5;
  const x = frame.x + frame.rx * across + frame.fx * along, z = frame.z + frame.rz * across + frame.fz * along;
  const y = surface(x, z);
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
  const full = PLATFORM_LENGTH + 2 * RAMP_LENGTH;
  const pieces = Math.ceil(PLATFORM_LENGTH / PLATFORM_STEP) + 4;
  const alongs = [];
  for (let i = 0; i <= pieces - 4; i++) alongs.push(-PLATFORM_LENGTH / 2 + (PLATFORM_LENGTH * i) / (pieces - 4));
  alongs.unshift(-full / 2, -full / 2 + RAMP_LENGTH / 2);
  alongs.push(full / 2 - RAMP_LENGTH / 2, full / 2);
  return alongs.map((along) => {
    const lift = PLATFORM_LIFT * Math.max(0.05, Math.min(1, (full / 2 - Math.abs(along)) / RAMP_LENGTH));
    return [-1, 1].map((edge) => {
      const across = edge * frame.side * (PLATFORM_WIDTH / 2);
      const x = frame.x + frame.rx * across + frame.fx * along, z = frame.z + frame.rz * across + frame.fz * along;
      return [x, heightAt(x, z) + lift, z];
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
  const lerp = (f) => near.map((p, i) => p.map((v, k) => v + (far[i][k] - v) * f));
  const edgeLine = lerp(0.12 / PLATFORM_WIDTH), inner = lerp((0.12 + TACTILE_WIDTH) / PLATFORM_WIDTH), safety = lerp((0.22 + TACTILE_WIDTH) / PLATFORM_WIDTH);
  strip(safety, far, concrete);
  strip(inner, safety, new THREE.Color(0xf2f0e8));
  strip(edgeLine, inner, tactile);
  strip(near, edgeLine, new THREE.Color(0xd8d4c8));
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

      paving.push(platformGeometry(frame, heightAt, concrete, tactile));
      // Built level, then sheared onto the platform: on Almada's hills a platform climbs up to 2.5 m
      // along its length, and the shelter, machines and sign follow it.
      const surface = (x, z) => heightAt(x, z) + PLATFORM_LIFT;
      const parts = shelterParts(frame, 0);
      for (const g of [...parts.steel, ...parts.glass]) followSurface(g, surface);
      steel.push(...parts.steel);
      glass.push(...parts.glass);
      buildSigns(group, stop, frame, surface);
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
