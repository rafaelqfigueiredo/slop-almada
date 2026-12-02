import * as THREE from 'three/webgpu';
import { TramTrack } from './tram-track.js';
import { PARALLEL_SINE } from './tram-corridor.js';

const GAUGE_HALF = 0.7175;
const RAIL_WIDTH = 0.07;
const RAIL_HEIGHT = 0.15;
const GRASS_WIDTH = 4.2;
const BALLAST_WIDTH = 2.7;
const GRASS_LIFT = 0.08;
const BALLAST_LIFT = 0.12;
const SLEEPER_SPACING = 1.1;
const POLE_SPACING = 36;
const POLE_OFFSET = 2.5;
const WIRE_HEIGHT = 5.6;
const WIRE_STEP = 6;
const WIRE_THICKNESS = 0.04;
const DECK_WIDTH = 4.6;
const DECK_THICKNESS = 0.9;
const PIER_SPACING = 24;
const CROSSING_MARGIN = 0.6;
const KERB_MARGIN = 2.4;
const KERB_WIDTH = 0.28;
const KERB_HEIGHT = 0.1;
const KERB = new THREE.Color(0xb9b6ae);
const STREET_CELL = 40;
const SAMPLE_STEP = 2;

const GRASS = new THREE.Color(0x6f8a45);
const GRASS_DRY = new THREE.Color(0x8a8f52);
const PAVING = new THREE.Color(0x77767a);
const DECK = new THREE.Color(0x9a9690);

const right = (heading) => [-Math.cos(heading), Math.sin(heading)];

function streetIndex(streets) {
  const cells = new Map();
  const add = (x, z, street) => {
    const k = `${Math.floor(x / STREET_CELL)},${Math.floor(z / STREET_CELL)}`;
    let list = cells.get(k);
    if (!list) cells.set(k, (list = new Set()));
    list.add(street);
  };
  for (const street of streets) {
    if (street.points.length < 2) continue;
    for (let i = 0; i < street.points.length - 1; i++) {
      const [ax, az] = street.points[i], [bx, bz] = street.points[i + 1];
      const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (STREET_CELL / 2)));
      for (let k = 0; k <= pieces; k++) add(ax + (bx - ax) * k / pieces, az + (bz - az) * k / pieces, street);
    }
  }
  const nearestSegment = (x, z, street) => {
    let best = { gap: Infinity };
    for (let i = 0; i < street.points.length - 1; i++) {
      const [ax, az] = street.points[i], [bx, bz] = street.points[i + 1];
      const dx = bx - ax, dz = bz - az;
      const length = Math.hypot(dx, dz) || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (length * length)));
      const gap = Math.hypot(x - ax - dx * t, z - az - dz * t) - street.width / 2;
      if (gap < best.gap) best = { gap, dx: dx / length, dz: dz / length };
    }
    return best;
  };
  return (x, z, heading, margin) => {
    const tx = Math.sin(heading), tz = Math.cos(heading);
    const cx = Math.floor(x / STREET_CELL), cz = Math.floor(z / STREET_CELL);
    let found = null;
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        for (const street of cells.get(`${i},${j}`) ?? []) {
          if (street.pedestrian) continue;
          const hit = nearestSegment(x, z, street);
          if (hit.gap >= margin) continue;
          if (Math.abs(hit.dx * tz - hit.dz * tx) > PARALLEL_SINE) return 'crossing';
          found = 'alongside';
        }
      }
    }
    return found;
  };
}

function samplesAlong(track, step = SAMPLE_STEP) {
  const count = Math.max(1, Math.round(track.length / step));
  const a = {}, b = {}, mid = {};
  const samples = [];
  for (let i = 0; i <= count; i++) {
    const s = track.length * i / count;
    track.sample(s, mid);
    track.sample(Math.max(0, s - 1), a);
    track.sample(Math.min(track.length, s + 1), b);
    samples.push({ s, x: mid.x, y: mid.y, z: mid.z, heading: Math.atan2(b.x - a.x, b.z - a.z), bridge: track.bridge[track.segmentAt(s)] === 1 });
  }
  return samples;
}

class Mesher {
  constructor() {
    this.positions = [];
    this.colors = [];
    this.indices = [];
  }

  quadStrip(left, rightSide, color) {
    const base = this.positions.length / 3;
    for (let i = 0; i < left.length; i++) {
      this.positions.push(...left[i], ...rightSide[i]);
      const c = typeof color === 'function' ? color(i) : color;
      this.colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    for (let i = 0; i < left.length - 1; i++) {
      const a = base + i * 2;
      this.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  geometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    return geometry;
  }
}

function appendBeam(positions, indices, samples, offset, halfWidth, height, lift) {
  const base = positions.length / 3;
  for (const p of samples) {
    const [rx, rz] = right(p.heading);
    const cx = p.x + rx * offset, cz = p.z + rz * offset;
    const y = p.y + lift;
    for (const [side, top] of [[-1, 0], [-1, 1], [1, 1], [1, 0]]) {
      positions.push(cx + rx * halfWidth * side, y + height * top, cz + rz * halfWidth * side);
    }
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = base + i * 4, b = a + 4;
    for (const [p, q] of [[0, 1], [1, 2], [2, 3]]) indices.push(a + p, b + p, a + q, a + q, b + p, b + q);
  }
}

function sleeperMatrices(track, lift) {
  const matrices = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), scale = new THREE.Vector3(1, 1, 1);
  const p = {};
  for (let s = SLEEPER_SPACING / 2; s < track.length; s += SLEEPER_SPACING) {
    track.sample(s, p);
    e.set(0, p.heading, 0);
    matrices.push(m.compose(new THREE.Vector3(p.x, p.y + lift, p.z), q.setFromEuler(e), scale).clone());
  }
  return matrices;
}

function instanced(geometry, material, matrices, name) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, matrices.length));
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = matrices.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function kerbRuns(samples, side) {
  const runs = [];
  let start = -1;
  samples.forEach((p, i) => {
    const on = !p.bridge && p.roadBeside[side < 0 ? 0 : 1];
    if (on && start < 0) start = i;
    if (!on && start >= 0) { if (i - start > 1) runs.push([start, i]); start = -1; }
  });
  if (start >= 0 && samples.length - start > 1) runs.push([start, samples.length]);
  return runs;
}

function buildTrackBed(rails, heightAt, streets) {
  const isRoad = streetIndex(streets);
  const grass = new Mesher(), ballast = new Mesher(), deck = new Mesher(), kerb = new Mesher();
  const railPositions = [], railIndices = [];
  const sleepers = [];
  const poles = [], piers = [], wire = [];
  const tracks = [];

  for (const rail of rails) {
    const track = new TramTrack(rail.points.map((p) => [p[0], p[1], rail.bridge ? 1 : 0]), heightAt);
    tracks.push(track);
    const samples = samplesAlong(track);
    if (samples.length < 2) continue;
    for (const p of samples) {
      p.roadContact = isRoad(p.x, p.z, p.heading, CROSSING_MARGIN);
      p.roadBeside = [-1, 1].map((side) => {
        const [rx, rz] = right(p.heading);
        const reach = side * (GRASS_WIDTH / 2 + KERB_MARGIN);
        return p.roadContact !== 'crossing' && isRoad(p.x + rx * reach, p.z + rz * reach, p.heading, 0.3) === 'alongside';
      });
    }
    const strip = (width, lift, onGround, centre = 0, from = 0, to = samples.length) => {
      const left = [], rightSide = [];
      for (const p of samples.slice(from, to)) {
        const [rx, rz] = right(p.heading);
        const cx = p.x + rx * centre, cz = p.z + rz * centre;
        const lx = cx - rx * width / 2, lz = cz - rz * width / 2, qx = cx + rx * width / 2, qz = cz + rz * width / 2;
        left.push([lx, (p.bridge || !onGround ? p.y : heightAt(lx, lz)) + lift, lz]);
        rightSide.push([qx, (p.bridge || !onGround ? p.y : heightAt(qx, qz)) + lift, qz]);
      }
      return [left, rightSide];
    };
    const crossing = (i) => samples[i].roadContact === 'crossing';
    const tint = (i) => (crossing(i) ? PAVING : (Math.floor(samples[i].s / 14) % 2 ? GRASS : GRASS_DRY));
    if (rail.bridge) {
      const [l, r] = strip(DECK_WIDTH, 0, false);
      deck.quadStrip(l, r, DECK);
      const [bl, br] = strip(DECK_WIDTH, -DECK_THICKNESS, false);
      deck.quadStrip(bl, br, DECK);
    } else {
      const [gl, gr] = strip(GRASS_WIDTH, GRASS_LIFT, true);
      grass.quadStrip(gl, gr, tint);
      for (const side of [-1, 1]) {
        for (const [from, to] of kerbRuns(samples, side)) {
          const [kl, kr] = strip(KERB_WIDTH, GRASS_LIFT + KERB_HEIGHT, true, side * (GRASS_WIDTH - KERB_WIDTH) / 2, from, to);
          kerb.quadStrip(kl, kr, KERB);
        }
      }
    }
    const [bl, br] = strip(BALLAST_WIDTH, rail.bridge ? 0.04 : BALLAST_LIFT, !rail.bridge);
    ballast.quadStrip(bl, br, rail.bridge ? new THREE.Color(0x6d6b68) : new THREE.Color(0x4a4640));

    const railLift = rail.bridge ? 0.04 : BALLAST_LIFT;
    for (const offset of [-GAUGE_HALF, GAUGE_HALF]) {
      appendBeam(railPositions, railIndices, samples, offset, RAIL_WIDTH / 2, RAIL_HEIGHT, railLift + 0.14);
    }
    sleepers.push(...sleeperMatrices(track, railLift + 0.07));

    for (let s = POLE_SPACING / 2; s < track.length; s += POLE_SPACING) {
      const p = track.sample(s);
      const [rx, rz] = right(p.heading);
      poles.push({ x: p.x + rx * POLE_OFFSET, z: p.z + rz * POLE_OFFSET, y: p.y, heading: p.heading });
    }
    for (let s = 0; s + WIRE_STEP <= track.length; s += WIRE_STEP) {
      const a = track.sample(s), b = track.sample(s + WIRE_STEP);
      wire.push(a.x, a.y + WIRE_HEIGHT, a.z, b.x, b.y + WIRE_HEIGHT, b.z);
    }
    if (rail.bridge) {
      for (let s = PIER_SPACING / 2; s < track.length; s += PIER_SPACING) {
        const p = track.sample(s);
        const ground = heightAt(p.x, p.z);
        if (p.y - ground > 1.5) piers.push({ x: p.x, z: p.z, y0: ground - 0.5, y1: p.y - DECK_THICKNESS, heading: p.heading });
      }
    }
  }
  return { grass, ballast, deck, kerb, railPositions, railIndices, sleepers, poles, piers, wire, tracks };
}

function wireGeometry(segments) {
  const positions = [], indices = [];
  const half = WIRE_THICKNESS / 2;
  for (let i = 0; i < segments.length; i += 6) {
    const base = positions.length / 3;
    const [ax, ay, az, bx, by, bz] = segments.slice(i, i + 6);
    positions.push(ax, ay + half, az, bx, by + half, bz, bx, by - half, bz, ax, ay - half, az);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    const length = Math.hypot(bx - ax, bz - az) || 1;
    const sx = -(bz - az) / length * half, sz = (bx - ax) / length * half;
    positions.push(ax - sx, ay, az - sz, bx - sx, by, bz - sz, bx + sx, by, bz + sz, ax + sx, ay, az + sz);
    indices.push(base + 4, base + 5, base + 6, base + 4, base + 6, base + 7);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

function vertexColoredMaterial(roughness) {
  return new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness, metalness: 0 });
}

function buildTrack({ rails, streets, heightAt }) {
  const group = new THREE.Group();
  group.name = 'TramTrack';
  const bed = buildTrackBed(rails, heightAt, streets);

  const meshFor = (mesher, roughness, name) => {
    const mesh = new THREE.Mesh(mesher.geometry(), vertexColoredMaterial(roughness));
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  };
  group.add(meshFor(bed.grass, 0.97, 'TramTrackbed'));
  group.add(meshFor(bed.ballast, 0.95, 'TramBallast'));
  if (bed.kerb.positions.length) group.add(meshFor(bed.kerb, 0.85, 'TramKerb'));
  if (bed.deck.positions.length) {
    const deck = meshFor(bed.deck, 0.9, 'TramViaduct');
    deck.castShadow = true;
    group.add(deck);
  }

  const railGeometry = new THREE.BufferGeometry();
  railGeometry.setAttribute('position', new THREE.Float32BufferAttribute(bed.railPositions, 3));
  railGeometry.setIndex(bed.railIndices);
  railGeometry.computeVertexNormals();
  const rails3d = new THREE.Mesh(railGeometry, new THREE.MeshStandardNodeMaterial({ color: 0x9a9da3, roughness: 0.38, metalness: 0.85 }));
  rails3d.name = 'TramRails';
  rails3d.receiveShadow = true;
  group.add(rails3d);

  group.add(instanced(new THREE.BoxGeometry(2.4, 0.14, 0.26), new THREE.MeshStandardNodeMaterial({ color: 0x8d8982, roughness: 0.9 }), bed.sleepers, 'TramSleepers'));

  const poleGeometry = new THREE.CylinderGeometry(0.075, 0.1, WIRE_HEIGHT + 0.5, 6);
  poleGeometry.translate(0, (WIRE_HEIGHT + 0.5) / 2, 0);
  const armGeometry = new THREE.BoxGeometry(0.07, 0.07, POLE_OFFSET);
  armGeometry.translate(0, WIRE_HEIGHT + 0.1, -POLE_OFFSET / 2);
  const poleMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x4d5258, roughness: 0.55, metalness: 0.6 });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const poleMatrices = bed.poles.map((p) => {
    e.set(0, p.heading, 0);
    return m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromEuler(e), new THREE.Vector3(1, 1, 1)).clone();
  });
  group.add(instanced(poleGeometry, poleMaterial, poleMatrices, 'TramPoles'));
  const armMatrices = bed.poles.map((p) => {
    const [rx, rz] = right(p.heading);
    e.set(0, Math.atan2(-rx, -rz), 0);
    return m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromEuler(e), new THREE.Vector3(1, 1, 1)).clone();
  });
  group.add(instanced(armGeometry, poleMaterial, armMatrices, 'TramArms'));

  const wire = new THREE.Mesh(wireGeometry(bed.wire), new THREE.MeshBasicNodeMaterial({ color: 0x1b1f24, side: THREE.DoubleSide }));
  wire.name = 'TramWire';
  wire.frustumCulled = false;
  group.add(wire);

  const pierMatrices = bed.piers.map((p) => {
    e.set(0, p.heading, 0);
    return m.compose(new THREE.Vector3(p.x, (p.y0 + p.y1) / 2, p.z), q.setFromEuler(e), new THREE.Vector3(1, p.y1 - p.y0, 1)).clone();
  });
  if (pierMatrices.length) {
    group.add(instanced(new THREE.BoxGeometry(2.2, 1, 1.1), new THREE.MeshStandardNodeMaterial({ color: 0xa8a49c, roughness: 0.92 }), pierMatrices, 'TramPiers'));
  }
  group.traverse((o) => { if (o.isMesh || o.isLineSegments) o.userData.tramInfrastructure = true; });
  return group;
}

export { buildTrack };
