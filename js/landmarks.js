import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LANDMARK_FEATURES, FOUNTAINS } from './amenity-geodata.js';

// Almada's landmarks, modelled from their OpenStreetMap outlines (amenity-geodata.js) in the game's
// box-built style: the Ponte 25 de Abril with its two 190.5 m towers and cables over the river, the
// Cristo Rei sanctuary on its portal pedestal, the frigate D. Fernando II e Glória and the submarine
// Barracuda at Cacilhas, the red cast-iron Farol de Cacilhas, the Boca do Vento lift and its
// footbridge, the walls of the Castelo de Almada and the red Lisnave gantry crane, plus the
// fountains. Sizes come from the outlines and OSM height tags where they exist; the rest (the
// statue's proportions, the gantry's height, the ships' rigging) is approximate.
//
// The plain building boxes OpenStreetMap draws for some of them are left out of the city
// (landmarkHides, used by buildings.js), and the models bring their own colliders.

const RED_BRIDGE = 0xb0402f;
const CABLE = 0x7d3a2f;
const CONCRETE = 0xbcb6aa;
const ROADWAY = 0x4a4c4f;
const STONE = 0xd9d3c4;
const CASTLE_STONE = 0xcbb68f;
const LISNAVE_RED = 0xb3302a;
const BRIDGE_DECK = 70; // m above the river (OSM ele).
const PYLON_HEIGHT = 190.5; // OSM height of Pilar Sul and Pilar Norte.
const LISNAVE_HEIGHT = 65; // Approximate.

const feature = (test) => LANDMARK_FEATURES.find(test);
const features = (test) => LANDMARK_FEATURES.filter(test);
const ringOf = (f) => f?.rings?.[0] ?? null;

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Footprint axes: centre of the extents, unit long axis u, across axis v, length and width.
function axesOf(ring) {
  const n = ring.length;
  const mx = ring.reduce((s, p) => s + p[0], 0) / n, mz = ring.reduce((s, p) => s + p[1], 0) / n;
  let xx = 0, xz = 0, zz = 0;
  for (const [x, z] of ring) { xx += (x - mx) ** 2; xz += (x - mx) * (z - mz); zz += (z - mz) ** 2; }
  const angle = 0.5 * Math.atan2(2 * xz, xx - zz);
  const u = [Math.cos(angle), Math.sin(angle)], v = [-u[1], u[0]];
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const [x, z] of ring) {
    const a = (x - mx) * u[0] + (z - mz) * u[1], b = (x - mx) * v[0] + (z - mz) * v[1];
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
  return { x: mx + u[0] * ca + v[0] * cb, z: mz + u[1] * ca + v[1] * cb, u, v, length: a1 - a0, width: b1 - b0 };
}

// Width of a footprint across its axis, near one end (t from -0.5 to 0.5 along it).
function widthNear(ring, axes, t0, t1) {
  let b0 = Infinity, b1 = -Infinity;
  for (const [x, z] of ring) {
    const a = ((x - axes.x) * axes.u[0] + (z - axes.z) * axes.u[1]) / axes.length;
    if (a < t0 || a > t1) continue;
    const b = (x - axes.x) * axes.v[0] + (z - axes.z) * axes.v[1];
    b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  return b1 > b0 ? b1 - b0 : 0;
}

// The building outlines the models replace, and whether the building's collider stays.
const HIDDEN = [
  ...features((f) => f.tags.building && /Cristo Rei|Elevador|Fragata|Barracuda/.test(f.name)).map((f) => ({ ring: ringOf(f), collider: true })),
  ...features((f) => f.tags.man_made === 'crane').map((f) => ({ ring: ringOf(f), collider: false })),
  ...features((f) => f.tags['bridge:support']).map((f) => ({ ring: ringOf(f), collider: true }))
].filter((h) => h.ring);

function landmarkHides(building) {
  for (const hidden of HIDDEN) {
    if (pointInRing(building.cx, building.cz, hidden.ring)) return hidden;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------
// Geometry helpers: coloured, non-indexed parts, merged per material at the end.

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

function coloured(geometry, hex) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (g.attributes.uv1) g.deleteAttribute('uv1');
  if (!g.attributes.normal) g.computeVertexNormals();
  const c = new THREE.Color(hex);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function box(list, hex, w, h, d, x, y, z, yaw = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (yaw) g.rotateY(yaw);
  list.push(coloured(g.translate(x, y, z), hex));
}

// A beam of rectangular section (t across, t2 in the other direction) from point a to point b.
function beam(list, hex, a, b, t, t2 = t) {
  _a.set(...a); _b.set(...b);
  const length = _a.distanceTo(_b);
  if (length < 1e-4) return;
  const g = new THREE.BoxGeometry(t, length, t2);
  _q.setFromUnitVectors(UP, _b.clone().sub(_a).divideScalar(length));
  _m.compose(_a.clone().add(_b).multiplyScalar(0.5), _q, _s.set(1, 1, 1));
  list.push(coloured(g.applyMatrix4(_m), hex));
}

// A round post or frustum from y to y + h.
function cyl(list, hex, rTop, rBottom, h, x, y, z, segments = 12, open = false) {
  list.push(coloured(new THREE.CylinderGeometry(rTop, rBottom, h, segments, 1, open).translate(x, y + h / 2, z), hex));
}

// A prism of a footprint ring between two heights (heights may be functions of x, z).
function prism(list, hex, ring, bottom, top) {
  const lo = typeof bottom === 'function' ? bottom : () => bottom;
  const hi = typeof top === 'function' ? top : () => top;
  const positions = [];
  const ccw = ring.reduce((s, [x, z], i) => { const [x2, z2] = ring[(i + 1) % ring.length]; return s + (x * z2 - x2 * z); }, 0) > 0;
  const pts = ccw ? ring : ring.slice().reverse();
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
    const a0 = [ax, lo(ax, az), az], a1 = [ax, hi(ax, az), az], b0 = [bx, lo(bx, bz), bz], b1 = [bx, hi(bx, bz), bz];
    positions.push(...a0, ...b1, ...b0, ...a0, ...a1, ...b1);
  }
  const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
    for (const idx of [i, k, j]) { const [x, z] = pts[idx]; positions.push(x, hi(x, z), z); }
    for (const idx of [i, j, k]) { const [x, z] = pts[idx]; positions.push(x, lo(x, z), z); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  list.push(coloured(g, hex));
}

// Parts built in a local frame (x across, z along the footprint's axis, y up from `y`), placed.
function placeLocal(parts, target, axes, y) {
  const yaw = Math.atan2(axes.u[0], axes.u[1]);
  _m.makeRotationY(yaw).setPosition(axes.x, y, axes.z);
  for (const g of parts) target.push(g.applyMatrix4(_m));
}

const boxCollider = (x, z, hx, hz, minY, maxY, yaw = 0) => {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const outer = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([a, b]) => ({ x: x + a * c + b * s, z: z - a * s + b * c }));
  return {
    minX: Math.min(...outer.map((p) => p.x)), maxX: Math.max(...outer.map((p) => p.x)),
    minZ: Math.min(...outer.map((p) => p.z)), maxZ: Math.max(...outer.map((p) => p.z)),
    minY, maxY, polygon: { outer, holes: [] }
  };
};

// ------------------------------------------------------------------------------------------------
// The models.

function cristoRei(solid, heightAt) {
  const f = feature((g) => g.tags.building && /Cristo Rei/.test(g.name) && g.tags.height);
  const ring = ringOf(f);
  if (!ring) return;
  const { x, z } = axesOf(ring);
  const y = heightAt(x, z);
  const height = +f.tags.height || 103;
  const pedestal = height - 28; // The statue stands 28 m tall on the portal pedestal.
  const P = [];
  // Four legs make the portal at the foot, under a lintel; the shaft tapers to the viewing deck.
  const legTop = pedestal * 0.33;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(P, STONE, 6, legTop, 6, sx * 7.5, legTop / 2, sz * 7.5);
  box(P, STONE, 21, 5, 21, 0, legTop + 2.5, 0);
  const shaft = new THREE.CylinderGeometry(6.5 * Math.SQRT2, 10 * Math.SQRT2, pedestal - legTop - 7, 4).rotateY(Math.PI / 4);
  P.push(coloured(shaft.translate(0, legTop + 5 + (pedestal - legTop - 7) / 2, 0), STONE));
  box(P, STONE, 17, 1.6, 17, 0, pedestal - 1.2, 0);
  for (const s of [-1, 1]) {
    box(P, 0xc9c2b2, 17, 1, 0.3, 0, pedestal + 0.1, s * 8.35);
    box(P, 0xc9c2b2, 0.3, 1, 17, s * 8.35, pedestal + 0.1, 0);
  }
  // Christ, arms open, facing north over the river to Lisbon (-z).
  const s = 0xd2cbba, b = pedestal;
  box(P, s, 6, 3, 6, 0, b + 1.5, 0);
  cyl(P, s, 2.3, 3.2, 15, 0, b + 3, 0, 16);
  cyl(P, s, 2.7, 2.3, 4.5, 0, b + 18, 0, 16);
  box(P, s, 23, 1.5, 1.8, 0, b + 21.6, 0);
  for (const side of [-1, 1]) beam(P, s, [side * 2.4, b + 21.2, 0], [side * 6, b + 19.5, 0.2], 1.6, 2.2);
  cyl(P, s, 0.7, 0.8, 1.2, 0, b + 22.4, 0, 12);
  P.push(coloured(new THREE.SphereGeometry(1.3, 14, 10).scale(1, 1.15, 1).translate(0, b + 24.6, -0.1), s));
  placeLocal(P, solid, { x, z, u: [0, 1] }, y);
}

function bridge(solid, heightAt, colliders) {
  const south = feature((f) => f.name === 'Pilar Sul'), north = feature((f) => f.name === 'Pilar Norte');
  const anchorS = feature((f) => f.name === 'Pilar 2'), anchorN = feature((f) => f.name === 'Pilar 5');
  const deck = feature((f) => f.tags.man_made === 'bridge' && /25 de Abril/.test(f.name));
  if (!south || !north || !anchorS || !anchorN) return;
  const S = axesOf(ringOf(south)), N = axesOf(ringOf(north));
  const ux = (N.x - S.x), uz = (N.z - S.z), span = Math.hypot(ux, uz);
  const u = [ux / span, uz / span], v = [-u[1], u[0]];
  const AS = axesOf(ringOf(anchorS)), AN = axesOf(ringOf(anchorN));
  const dS = (AS.x - S.x) * u[0] + (AS.z - S.z) * u[1], dN = (AN.x - S.x) * u[0] + (AN.z - S.z) * u[1];
  const at = (d, side = 0) => [S.x + u[0] * d + v[0] * side, S.z + u[1] * d + v[1] * side];
  const deckY = (x, z) => Math.max(BRIDGE_DECK, heightAt(x, z) + 1.2);
  const LEG = 13.5;

  // The deck: the bridge outline, a road slab on red girders.
  if (deck?.rings[0]) {
    prism(solid, ROADWAY, deck.rings[0], (x, z) => deckY(x, z) - 0.6, (x, z) => deckY(x, z));
    prism(solid, RED_BRIDGE, deck.rings[0], (x, z) => deckY(x, z) - 2.2, (x, z) => deckY(x, z) - 0.6);
  }
  // The stiffening truss under the suspended spans: chords and diagonals each side.
  const trussTop = BRIDGE_DECK - 2.2, trussBottom = BRIDGE_DECK - 12;
  for (const side of [-LEG + 1.5, LEG - 1.5]) {
    const [x0, z0] = at(dS, side), [x1, z1] = at(dN, side);
    beam(solid, RED_BRIDGE, [x0, trussBottom, z0], [x1, trussBottom, z1], 1.2, 1.2);
    beam(solid, RED_BRIDGE, [x0, trussTop, z0], [x1, trussTop, z1], 1.0, 1.0);
    const step = 14;
    for (let d = dS, k = 0; d < dN - step; d += step, k++) {
      const [ax, az] = at(d, side), [bx, bz] = at(d + step, side);
      beam(solid, RED_BRIDGE, [ax, k % 2 ? trussTop : trussBottom, az], [bx, k % 2 ? trussBottom : trussTop, bz], 0.6, 0.6);
      beam(solid, RED_BRIDGE, [ax, trussBottom, az], [ax, trussTop, az], 0.5, 0.5);
    }
  }
  // The two towers: legs either side of the deck, struts and X bracing.
  for (const P of [S, N]) {
    const foot = Math.max(0, heightAt(P.x, P.z));
    const c = [P.x, P.z];
    const legAt = (side, y) => { const t = y / PYLON_HEIGHT; const s = side * (LEG + 1.5 - t * 1.5); return [c[0] + v[0] * s, y, c[1] + v[1] * s]; };
    prism(solid, CONCRETE, ringOf(P === S ? south : north), Math.min(foot, 0) - 2, foot + 8);
    for (const side of [-1, 1]) {
      const [bx, , bz] = legAt(side, 0), [tx, , tz] = legAt(side, PYLON_HEIGHT);
      beam(solid, RED_BRIDGE, [bx, foot, bz], [tx, PYLON_HEIGHT, tz], 5, 7);
      // The cable saddle on top.
      box(solid, RED_BRIDGE, 3, 3, 8, tx, PYLON_HEIGHT + 1.5, tz, Math.atan2(u[0], u[1]));
    }
    const struts = [BRIDGE_DECK - 14, 110, 150, PYLON_HEIGHT - 3];
    for (const y of struts) {
      const a = legAt(-1, y), b = legAt(1, y);
      beam(solid, RED_BRIDGE, a, b, y > 180 ? 5 : 3, 4);
    }
    for (let i = 0; i < struts.length - 1; i++) {
      const a0 = legAt(-1, struts[i]), b0 = legAt(1, struts[i]), a1 = legAt(-1, struts[i + 1]), b1 = legAt(1, struts[i + 1]);
      beam(solid, RED_BRIDGE, a0, b1, 1.6, 2.4);
      beam(solid, RED_BRIDGE, b0, a1, 1.6, 2.4);
    }
    colliders.push(...[-1, 1].map((side) => {
      const [lx, , lz] = legAt(side, 0);
      return boxCollider(lx, lz, 3, 4, foot, PYLON_HEIGHT, Math.atan2(u[0], u[1]));
    }));
  }
  // Main cables: from the south anchorage over both towers to the north anchorage, sagging between
  // them, with suspenders down to the deck every 15 m.
  const top = PYLON_HEIGHT + 2.5, sag = BRIDGE_DECK + 6, anchorY = BRIDGE_DECK + 2;
  const cableY = (d) => {
    if (d <= 0) { const t = (d - dS) / (0 - dS); return anchorY + (top - anchorY) * t - 10 * Math.sin(Math.PI * t); }
    if (d >= span) { const t = (d - span) / (dN - span); return top + (anchorY - top) * t - 10 * Math.sin(Math.PI * t); }
    const t = d / span;
    return sag + (top - sag) * (2 * t - 1) ** 2;
  };
  for (const side of [-LEG, LEG]) {
    const step = 15;
    let prev = null;
    for (let d = dS; d <= dN + 1e-6; d += step) {
      const [x, z] = at(d, side);
      const p = [x, cableY(d), z];
      if (prev) beam(solid, CABLE, prev, p, 0.9, 0.9);
      if (d > dS + 1 && d < dN - 1 && Math.abs(d) > 4 && Math.abs(d - span) > 4) beam(solid, CABLE, p, [x, BRIDGE_DECK, z], 0.18, 0.18);
      prev = p;
    }
  }
  // Piers of the approach viaducts and the anchorages, from the ground or river bed to the deck.
  for (const pier of features((f) => /pier|abutment/.test(f.tags['bridge:support'] || ''))) {
    for (const ring of pier.rings) {
      const { x, z } = axesOf(ring);
      const g = heightAt(x, z);
      const top = deckY(x, z) - 2.2;
      if (top - g < 1) continue;
      prism(solid, CONCRETE, ring, Math.min(g, 0) - 2, top);
    }
  }
}

function frigate(solid, heightAt) {
  const f = feature((g) => g.tags['ship:type'] === 'frigate');
  const ring = ringOf(f);
  if (!ring) return;
  const axes = axesOf(ring);
  // The bow is the narrower end of the outline.
  if (widthNear(ring, axes, 0.3, 0.5) > widthNear(ring, axes, -0.5, -0.3)) axes.u = [-axes.u[0], -axes.u[1]];
  const L = axes.length, W = Math.min(axes.width, L * 0.2), H = 7.5;
  const P = [];
  const halfAt = (t) => {
    const stern = t < 0.12 ? 0.82 + 0.18 * Math.sin((Math.PI / 2) * (t / 0.12)) : 1;
    const bow = t > 0.7 ? Math.pow(Math.max(0, Math.cos(((t - 0.7) / 0.3) * (Math.PI / 2))), 0.7) : 1;
    return Math.max(0.12, (W / 2) * stern * bow);
  };
  const section = [[-1, 1], [-0.97, 0.55], [-0.72, 0.2], [-0.25, 0], [0.25, 0], [0.72, 0.2], [0.97, 0.55], [1, 1]];
  const N = 28;
  const stations = Array.from({ length: N + 1 }, (_, i) => i / N);
  const hull = [], band = [], deck = [];
  const zOf = (t) => -L / 2 + t * L;
  for (let i = 0; i < N; i++) {
    const t0 = stations[i], t1 = stations[i + 1];
    const h0 = halfAt(t0), h1 = halfAt(t1), z0 = zOf(t0), z1 = zOf(t1);
    for (let k = 0; k < section.length - 1; k++) {
      const [s0, y0] = section[k], [s1, y1] = section[k + 1];
      const a = [s0 * h0, y0 * H, z0], b = [s1 * h0, y1 * H, z0], c = [s0 * h1, y0 * H, z1], d = [s1 * h1, y1 * H, z1];
      hull.push(...a, ...c, ...b, ...b, ...c, ...d);
    }
    // The white band along the gun deck, just proud of the black hull.
    for (const side of [-1, 1]) {
      const yLo = H * 0.62, yHi = H * 0.76;
      const a = [side * (h0 * 0.99 + 0.04), yLo, z0], b = [side * (h0 + 0.04), yHi, z0], c = [side * (h1 * 0.99 + 0.04), yLo, z1], d = [side * (h1 + 0.04), yHi, z1];
      if (side > 0) band.push(...a, ...c, ...b, ...b, ...c, ...d); else band.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
    deck.push(-h0, H, z0, h0, H, z0, -h1, H, z1, h0, H, z0, h1, H, z1, -h1, H, z1);
  }
  const mesh = (positions, hex) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    P.push(coloured(g, hex));
  };
  mesh(hull, 0x1b1b1d);
  mesh(band, 0xe6e1d3);
  mesh(deck, 0x8a6a45);
  // Transom and gunports.
  box(P, 0x1b1b1d, halfAt(0) * 2, H * 0.55, 0.3, 0, H * 0.72, zOf(0) + 0.1);
  for (let z = zOf(0.1); z < zOf(0.72); z += 2.6) {
    const t = (z + L / 2) / L;
    for (const side of [-1, 1]) box(P, 0x111112, 0.12, 0.6, 0.7, side * (halfAt(t) + 0.08), H * 0.69, z);
  }
  // Three masts with yards, a bowsprit and the main stays and shrouds.
  const scale = L / 70;
  const masts = [[0.24, 30], [0.5, 40], [0.73, 36]].map(([t, h]) => ({ z: zOf(t), h: h * scale, t }));
  for (const m of masts) {
    cyl(P, 0x6b4a2e, 0.22, 0.45, m.h, 0, H, m.z, 8);
    [0.36, 0.6, 0.8, 0.94].forEach((frac, k) => {
      const length = W * (1.45 - 0.28 * k) * (m.h / (40 * scale));
      beam(P, 0x3b2b1e, [-length / 2, H + m.h * frac, m.z], [length / 2, H + m.h * frac, m.z], 0.3);
    });
    box(P, 0x5a4029, W * 0.35, 0.25, 2.2, 0, H + m.h * 0.34, m.z);
    for (const side of [-1, 1]) {
      const deckHalf = halfAt(m.t);
      for (const dz of [-1.5, 1.5]) beam(P, 0x2a2420, [side * deckHalf, H + 0.5, m.z + dz], [side * 0.3, H + m.h * 0.92, m.z], 0.08);
    }
  }
  const bowZ = zOf(1), sprit = [0, H + 6.5 * scale, bowZ + 0.22 * L];
  beam(P, 0x6b4a2e, [0, H, bowZ - 2], sprit, 0.5);
  beam(P, 0x2a2420, [0, H + masts[2].h * 0.95, masts[2].z], sprit, 0.08);
  beam(P, 0x2a2420, [0, H + masts[1].h * 0.95, masts[1].z], [0, H + masts[2].h * 0.8, masts[2].z], 0.08);
  beam(P, 0x2a2420, [0, H + masts[0].h * 0.95, masts[0].z], [0, H + masts[1].h * 0.75, masts[1].z], 0.08);
  placeLocal(P, solid, axes, Math.max(heightAt(axes.x, axes.z), -0.5));
}

function submarine(solid, heightAt) {
  const f = feature((g) => g.tags['ship:type'] === 'submarine');
  const ring = ringOf(f);
  if (!ring) return;
  const axes = axesOf(ring);
  // The stern tapers to the propeller: the narrower end.
  if (widthNear(ring, axes, 0.3, 0.5) < widthNear(ring, axes, -0.5, -0.3)) axes.u = [-axes.u[0], -axes.u[1]];
  const L = axes.length, R = Math.min(3.0, Math.max(2.2, axes.width / 2));
  const P = [];
  const radius = (t) => {
    if (t > 0.86) return R * Math.sqrt(Math.max(0.02, 1 - ((t - 0.86) / 0.14) ** 2));
    if (t < 0.28) return R * (0.12 + 0.88 * Math.pow(t / 0.28, 0.75));
    return R;
  };
  const cy = R + 0.9, N = 26;
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    const r0 = radius(t0), r1 = radius(t1), z0 = -L / 2 + t0 * L, z1 = -L / 2 + t1 * L;
    const length = z1 - z0;
    for (const [start, hex] of [[Math.PI / 2, 0x2b2e31], [-Math.PI / 2, 0x4e2a25]]) {
      const g = new THREE.CylinderGeometry(r1, r0, length, 18, 1, true, start, Math.PI).rotateX(Math.PI / 2);
      P.push(coloured(g.translate(0, cy, (z0 + z1) / 2), hex));
    }
  }
  // The sail with its diving planes, the rudders and the keel blocks it rests on.
  const sailZ = -L / 2 + 0.62 * L;
  box(P, 0x2b2e31, 1.8, 4.4, 7, 0, cy + R + 1.6, sailZ);
  cyl(P, 0x2b2e31, 0.9, 0.9, 4.4, 0, cy + R - 0.6, sailZ + 3.5, 12);
  box(P, 0x2b2e31, 6, 0.2, 1.4, 0, cy + R + 2.2, sailZ + 1);
  box(P, 0x2b2e31, 0.25, 4.6, 2.4, 0, cy, -L / 2 + 1.4);
  box(P, 0x2b2e31, 4.6, 0.25, 2.4, 0, cy, -L / 2 + 1.4);
  for (const t of [0.2, 0.4, 0.6, 0.8]) box(P, CONCRETE, 2.2, 1.2, 2, 0, 0.6, -L / 2 + t * L);
  placeLocal(P, solid, axes, heightAt(axes.x, axes.z));
}

function farol(solid, glass, heightAt, colliders) {
  const f = feature((g) => g.tags.man_made === 'lighthouse');
  if (!f) return;
  const [x, z] = f.centre, y = heightAt(x, z);
  const red = 0xb52a24;
  box(solid, 0xcfc8b8, 2.8, 0.8, 2.8, x, y + 0.4, z);
  cyl(solid, red, 0.85, 1.05, 9.4, x, y + 0.8, z, 16);
  box(solid, 0x2a1a17, 0.7, 1.8, 0.2, x, y + 1.7, z + 1.0);
  cyl(solid, red, 1.55, 1.2, 0.35, x, y + 10.2, z, 16);
  for (const h of [10.85, 11.35]) solid.push(coloured(new THREE.TorusGeometry(1.5, 0.04, 4, 24).rotateX(Math.PI / 2).translate(x, y + h, z), 0x2a2a2a));
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    cyl(solid, 0x2a2a2a, 0.03, 0.03, 0.85, x + Math.cos(a) * 1.5, y + 10.55, z + Math.sin(a) * 1.5, 4);
  }
  cyl(glass, 0xd8ecf2, 0.75, 0.75, 1.5, x, y + 10.55, z, 16);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    cyl(solid, red, 0.04, 0.04, 1.5, x + Math.cos(a) * 0.76, y + 10.55, z + Math.sin(a) * 0.76, 4);
  }
  cyl(solid, red, 0.15, 1.0, 0.9, x, y + 12.05, z, 16);
  solid.push(coloured(new THREE.SphereGeometry(0.18, 8, 6).translate(x, y + 13.05, z), red));
  colliders.push(boxCollider(x, z, 1.4, 1.4, y, y + 13));
}

function elevador(solid, glass, heightAt) {
  const tower = feature((g) => g.tags.building === 'elevator');
  const walk = feature((g) => g.tags.bridge === 'boardwalk' && /Elevador/.test(g.name));
  const ring = ringOf(tower);
  if (!ring || !walk?.line) return;
  const t = axesOf(ring);
  const [p0, p1] = [walk.line[0], walk.line[walk.line.length - 1]];
  const far = Math.hypot(p0[0] - t.x, p0[1] - t.z) > Math.hypot(p1[0] - t.x, p1[1] - t.z) ? p0 : p1;
  const y0 = heightAt(t.x, t.z), deck = heightAt(far[0], far[1]);
  const H = Math.max(12, deck - y0 + 3.4);
  const ux = far[0] - t.x, uz = far[1] - t.z, reach = Math.hypot(ux, uz);
  const axes = { x: t.x, z: t.z, u: [ux / reach, uz / reach] };
  const hw = Math.max(1.6, t.width / 2), hd = Math.max(2.0, t.length / 2);
  const P = [], G = [];
  const white = 0xeceae4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(P, white, 0.45, H, 0.45, sx * hw, H / 2, sz * hd);
  for (let y = 4; y < H; y += 6) {
    for (const s of [-1, 1]) {
      box(P, white, hw * 2, 0.25, 0.3, 0, y, s * hd);
      box(P, white, 0.3, 0.25, hd * 2, s * hw, y, 0);
    }
  }
  box(P, white, hw * 2 + 0.6, 0.5, hd * 2 + 0.6, 0, H, 0);
  box(P, 0xc9c6bf, hw * 1.2, 2.2, hd * 1.2, 0, H + 1.35, 0);
  box(G, 0xbcd8e2, hw * 2 - 0.1, H - 0.6, hd * 2 - 0.1, 0, H / 2, 0);
  box(P, 0xd9b44a, 1.8, 2.5, 1.8, 0, H * 0.42, 0);
  // The footbridge from the top of the tower to the clifftop.
  const deckY = deck - y0;
  const length = reach - hd;
  box(P, white, 2.4, 0.45, length, 0, deckY - 0.22, hd + length / 2);
  for (const s of [-1, 1]) {
    box(P, 0x8a8f93, 0.08, 0.08, length, s * 1.15, deckY + 1.05, hd + length / 2);
    box(G, 0xbcd8e2, 0.04, 1.0, length, s * 1.15, deckY + 0.5, hd + length / 2);
  }
  placeLocal(P, solid, axes, y0);
  placeLocal(G, glass, axes, y0);
}

function castle(solid, heightAt, colliders, crossesStreet) {
  const f = feature((g) => g.tags.historic === 'citywalls' && /Castelo/.test(g.name));
  const ring = ringOf(f);
  if (!ring) return;
  const T = 2.4, WALL = 8, MERLON = 1.1;
  const towers = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[(i - 1 + ring.length) % ring.length], c = ring[i], n = ring[(i + 1) % ring.length];
    const a1 = Math.atan2(c[1] - p[1], c[0] - p[0]), a2 = Math.atan2(n[1] - c[1], n[0] - c[0]);
    const turn = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)));
    if (turn > 0.5 && towers.every(([x, z]) => Math.hypot(x - c[0], z - c[1]) > 22)) towers.push(c);
  }
  // Walls between the vertices, open where a street or path runs through (the gates).
  const wall = (ax, az, bx, bz) => {
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 0.5) return;
    const ga = heightAt(ax, az), gb = heightAt(bx, bz);
    const nx = -(bz - az) / length * T / 2, nz = (bx - ax) / length * T / 2;
    const quad = [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
    const ground = (x, z) => { const t = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (length * length); return ga + (gb - ga) * Math.max(0, Math.min(1, t)); };
    prism(solid, CASTLE_STONE, quad, (x, z) => ground(x, z) - 1.5, (x, z) => ground(x, z) + WALL);
    for (let d = 0.8; d < length - 0.5; d += 2.2) {
      const t = d / length, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      box(solid, CASTLE_STONE, MERLON, 1.2, T, x, ground(x, z) + WALL + 0.6, z, Math.atan2(bx - ax, bz - az) + Math.PI / 2);
    }
    const outer = quad.map(([x, z]) => ({ x, z }));
    colliders.push({
      minX: Math.min(...outer.map((p) => p.x)), maxX: Math.max(...outer.map((p) => p.x)),
      minZ: Math.min(...outer.map((p) => p.z)), maxZ: Math.max(...outer.map((p) => p.z)),
      minY: Math.min(ga, gb) - 1.5, maxY: Math.max(ga, gb) + WALL + 1.2, polygon: { outer, holes: [] }
    });
  };
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    const gates = crossesStreet(ax, az, bx, bz);
    const length = Math.hypot(bx - ax, bz - az);
    let from = 0;
    for (const t of gates.sort((p, q) => p - q)) {
      const gap = 2.5 / length;
      if (t - gap > from) wall(ax + (bx - ax) * from, az + (bz - az) * from, ax + (bx - ax) * (t - gap), az + (bz - az) * (t - gap));
      from = Math.max(from, t + gap);
    }
    if (from < 1) wall(ax + (bx - ax) * from, az + (bz - az) * from, bx, bz);
  }
  for (const [x, z] of towers) {
    const g = heightAt(x, z);
    box(solid, CASTLE_STONE, 5.5, WALL + 5.5, 5.5, x, g - 1.5 + (WALL + 5.5) / 2, z);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
      box(solid, CASTLE_STONE, 1.1, 1.2, 1.1, x + dx * 2.2, g + WALL + 4.6, z + dz * 2.2);
    }
    colliders.push(boxCollider(x, z, 2.75, 2.75, g - 1.5, g + WALL + 5));
  }
}

function lisnave(solid, heightAt, colliders) {
  const f = feature((g) => g.tags.man_made === 'crane');
  const ring = ringOf(f);
  if (!ring) return null;
  const axes = axesOf(ring);
  const L = axes.length, spread = Math.max(16, Math.min(axes.width, 34));
  const feet = [];
  for (const a of [-L / 2, L / 2]) for (const b of [-spread / 2, spread / 2]) feet.push([a, b]);
  const world = ([a, b]) => [axes.x + axes.u[0] * a + axes.v[0] * b, axes.z + axes.u[1] * a + axes.v[1] * b];
  const ground = Math.max(...feet.map((p) => heightAt(...world(p))));
  const H = LISNAVE_HEIGHT;
  const P = [];
  // In the local frame, z runs along the span, x across it.
  for (const [a, b] of feet) {
    beam(P, LISNAVE_RED, [b, 0, a], [Math.sign(b) * 5, H - 7, a * 0.97], 3.2, 3.6);
    box(P, 0x3a3a3a, 4.5, 2, 9, b, 1, a);
  }
  for (const a of [-L / 2, L / 2]) {
    beam(P, LISNAVE_RED, [-spread / 2, 2.5, a], [spread / 2, 2.5, a], 2.2, 2.6);
    beam(P, LISNAVE_RED, [-spread / 2 * 0.6, H * 0.45, a * 0.985], [spread / 2 * 0.6, H * 0.45, a * 0.985], 1.6, 2);
  }
  for (const s of [-5, 5]) box(P, LISNAVE_RED, 4, 7, L + 14, s, H - 3.5, 0);
  box(P, 0x8e2621, 16, 1, L + 14, 0, H + 0.5, 0);
  box(P, 0xd8d4c8, 12, 6, 14, 0, H + 4, L * 0.2);
  box(P, 0x2c2c2c, 8, 2.5, 6, 0, H + 8.2, L * 0.2);
  placeLocal(P, solid, { x: axes.x, z: axes.z, u: axes.u }, ground);
  for (const p of feet) {
    const [x, z] = world(p);
    colliders.push(boxCollider(x, z, 2.5, 2.5, heightAt(x, z), ground + H, Math.atan2(axes.u[0], axes.u[1])));
  }
  return { axes, ground, L, H };
}

// The LISNAVE name on both sides of the gantry's girders.
function lisnaveSigns(group, crane) {
  if (!crane) return;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b3302a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 104px "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('L I S N A V E', canvas.width / 2, canvas.height / 2 + 6);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new THREE.MeshStandardNodeMaterial({ map: texture, roughness: 0.6 });
  const { axes, ground, L, H } = crane;
  const yaw = Math.atan2(axes.u[0], axes.u[1]);
  for (const side of [-1, 1]) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(L * 0.6, L * 0.6 / 8), material);
    const off = side * 7.05;
    plane.position.set(axes.x + axes.v[0] * off * -1, ground + H - 3.5, axes.z + axes.v[1] * off * -1);
    plane.rotation.y = yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
    plane.updateMatrix();
    group.add(plane);
  }
}

// The fountains: a stone basin with water and a jet, or, for the small ones, a wall-fountain
// pillar with its trough. Kept clear of the tram (avoid(x, z, r)).
function fountains(solid, water, spray, heightAt, colliders, avoid) {
  for (let [x, z, r] of FOUNTAINS) {
    while (r > 1.5 && avoid(x, z, r)) r -= 0.5;
    if (avoid(x, z, 0.5)) continue;
    const y = heightAt(x, z);
    if (r < 2.5) {
      box(solid, STONE, 0.9, 2.0, 0.6, x, y + 1.0, z);
      box(solid, 0xc8c0ae, 1.3, 0.5, 0.9, x, y + 0.25, z + 0.7);
      box(water, 0x4c7f93, 1.1, 0.04, 0.7, x, y + 0.46, z + 0.7);
      cyl(solid, 0x8a7a55, 0.04, 0.05, 0.3, x, y + 1.2, z + 0.4, 6);
      colliders.push(boxCollider(x, z + 0.3, 0.7, 0.9, y, y + 2));
      continue;
    }
    const segments = Math.max(16, Math.round(r * 6));
    cyl(solid, STONE, r, r + 0.05, 0.6, x, y, z, segments, true);
    cyl(solid, STONE, r - 0.3, r - 0.3, 0.6, x, y, z, segments, true);
    solid.push(coloured(new THREE.RingGeometry(r - 0.3, r, segments).rotateX(-Math.PI / 2).translate(x, y + 0.6, z), STONE));
    water.push(coloured(new THREE.CircleGeometry(r - 0.3, segments).rotateX(-Math.PI / 2).translate(x, y + 0.45, z), 0x3f6f85));
    const jets = r > 6 ? Array.from({ length: 6 }, (_, k) => [Math.cos(k * Math.PI / 3) * r * 0.5, Math.sin(k * Math.PI / 3) * r * 0.5]) : [[0, 0]];
    for (const [jx, jz] of jets) {
      cyl(solid, STONE, 0.35, 0.5, 1.0, x + jx, y, z + jz, 10);
      cyl(solid, STONE, 1.0, 0.35, 0.35, x + jx, y + 1.0, z + jz, 14);
      cyl(spray, 0xf2f7fa, 0.05, 0.16, 2.4, x + jx, y + 1.3, z + jz, 8);
    }
    const n = 8, outer = [];
    for (let k = 0; k < n; k++) outer.push({ x: x + Math.cos((k / n) * Math.PI * 2) * r, z: z + Math.sin((k / n) * Math.PI * 2) * r });
    colliders.push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, minY: y, maxY: y + 0.6, polygon: { outer, holes: [] } });
  }
}

// heightAt: the ground (terrain.js groundHeight); streets: for the castle gates; avoid(x, z, r): the
// tram's path, kept clear of fountains.
function buildLandmarks(scene, { heightAt, streets = [], avoid = () => false }) {
  const group = new THREE.Group();
  group.name = 'Landmarks';
  const solid = [], glass = [], water = [], spray = [];
  const colliders = [];
  const crossesStreet = (ax, az, bx, bz) => {
    const hits = [];
    for (const street of streets) {
      const pts = street.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [cx, cz] = pts[i], [dx, dz] = pts[i + 1];
        const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
        const s = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
        if (t > 0 && t < 1 && s >= 0 && s <= 1) hits.push(t);
      }
    }
    return hits;
  };

  const build = (name, fn) => {
    try { return fn(); } catch (error) { console.warn(`[landmarks] ${name}: ${error.message}`); return null; }
  };
  build('bridge', () => bridge(solid, heightAt, colliders));
  build('cristo rei', () => cristoRei(solid, heightAt));
  build('frigate', () => frigate(solid, heightAt));
  build('submarine', () => submarine(solid, heightAt));
  build('farol', () => farol(solid, glass, heightAt, colliders));
  build('elevador', () => elevador(solid, glass, heightAt));
  build('castle', () => castle(solid, heightAt, colliders, crossesStreet));
  const crane = build('lisnave', () => lisnave(solid, heightAt, colliders));
  build('lisnave signs', () => lisnaveSigns(group, crane));
  build('fountains', () => fountains(solid, water, spray, heightAt, colliders, avoid));

  const materials = {
    solid: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08, side: THREE.DoubleSide }),
    glass: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.3, transparent: true, opacity: 0.32, side: THREE.DoubleSide }),
    water: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.88 }),
    spray: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.3, transparent: true, opacity: 0.45, depthWrite: false })
  };
  for (const [name, list] of Object.entries({ solid, glass, water, spray })) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(list, false), materials[name]);
    mesh.name = `Landmarks-${name}`;
    mesh.castShadow = name === 'solid';
    mesh.receiveShadow = name !== 'spray';
    mesh.frustumCulled = true;
    group.add(mesh);
  }
  group.traverse((o) => { o.updateMatrix(); });
  scene.add(group);
  group.updateMatrixWorld(true);
  console.info(`[landmarks] ${solid.length} parts, ${colliders.length} colliders, ${FOUNTAINS.length} fountains`);
  return { group, colliders };
}

export { buildLandmarks, landmarkHides, axesOf };
