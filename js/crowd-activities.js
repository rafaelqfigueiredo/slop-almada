// Where people stop and stay a while, and when (crowd.js takes these spots): the chairs at the esplanadas while the
// café is open, the benches, the bus shelters, the tram platforms and the ferry terminal (waiting for the next one),
// the playgrounds (children), the pitches (a game in the evening), the school gates at drop-off and pick-up, and the
// shop doors people go in and out of while the shop is open. Every spot is a real place from the city data.

import { parseOpeningHours } from './opening-hours.js';

const between = (h, a, b) => (a <= b ? h >= a && h < b : h >= a || h < b);
// A smooth bump of `peak` over [a, b] hours, falling to `base` outside, zero in the `closed` hours.
const busy = (h, spans, base = 0) => {
  let best = base;
  for (const [a, b, peak] of spans) if (between(h, a, b)) best = Math.max(best, peak);
  return best;
};

// Open by a 24-bit hours mask (opening-hours.js), else by `fallback` [open, close].
const openBy = (mask, fallback) => (h) => (mask !== null && mask !== undefined ? (mask >>> Math.floor(h)) & 1 : between(h, fallback[0], fallback[1]) ? 1 : 0);

function createSpotIndex(points, cell = 40) {
  const cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const p of points) {
    const k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(p);
  }
  return (x, z, r) => {
    const out = [];
    for (let cx = Math.floor((x - r) / cell); cx <= Math.floor((x + r) / cell); cx++) {
      for (let cz = Math.floor((z - r) / cell); cz <= Math.floor((z + r) / cell); cz++) {
        for (const p of cells.get(key(cx, cz)) || []) if (Math.hypot(p.x - x, p.z - z) <= r) out.push(p);
      }
    }
    return out;
  };
}

const yawOf = (q) => 2 * Math.atan2(q.y, q.w);

// options: props (street-props.js runtime props), busStops (bus-stops.js plan), tramStops (tram-geodata.js),
// ferryTerminal { x, z } | null, city (city-geodata.js CITY), shopDoors [{ x, z, yaw, hours }], groundHeight,
// cafeHours(x, z) -> mask | null, weekday.
function buildActivitySpots({ props = [], busStops = [], tramStops = [], ferryTerminal = null, city = {}, shopDoors = [], groundHeight, cafeHours = () => null }) {
  const spots = [];
  const counts = { cafe: 0, bench: 0, bus: 0, tram: 0, ferry: 0, playground: 0, pitch: 0, school: 0 };

  // Esplanada chairs: four round each table, facing it; people come while the café is open, most at lunch and in the
  // evening.
  for (const prop of props) {
    if (prop.kind !== 'cafeTable') continue;
    const open = openBy(cafeHours(prop.x, prop.z), [8, 23]);
    const chance = (h) => (open(h) ? busy(h, [[12, 14.5, 0.75], [18, 22, 0.7], [9, 11, 0.45]], 0.3) : 0);
    const yaw0 = yawOf(prop.quaternion), ground = groundHeight(prop.x, prop.z);
    for (let k = 0; k < 4; k++) {
      const a = yaw0 + k * Math.PI / 2 + Math.PI / 4;
      const x = prop.x + Math.sin(a) * 0.62, z = prop.z + Math.cos(a) * 0.62;
      spots.push({ kind: 'sit', x, z, yaw: a + Math.PI, seatY: ground + 0.47, groundY: ground, pose: { lean: -0.05, hands: 'table', tableY: ground + 0.75 },
        chance, valid: () => !prop.knocked, duration: [60, 400], who: 'adult' });
      counts.cafe++;
    }
  }
  // Benches: two places each, leaning back.
  for (const prop of props) {
    if (prop.kind !== 'bench') continue;
    const yaw = yawOf(prop.quaternion), ground = groundHeight(prop.x, prop.z);
    const chance = (h) => busy(h, [[9, 12, 0.3], [15, 20, 0.45]], between(h, 7, 22) ? 0.15 : 0.02);
    for (const side of [-0.45, 0.45]) {
      const x = prop.x + Math.cos(yaw) * side, z = prop.z - Math.sin(yaw) * side;
      spots.push({ kind: 'sit', x, z, yaw, seatY: ground + 0.46, groundY: ground, pose: { lean: 0.22, hands: 'lap' }, chance, valid: () => !prop.knocked, duration: [40, 300], who: 'adult' });
      counts.bench++;
    }
  }
  // Bus stops: people waiting by the shelter, facing the road, until a bus takes them (tag bus:<index>).
  busStops.forEach((stop, i) => {
    const fx = Math.sin(stop.heading), fz = Math.cos(stop.heading);
    const chance = (h) => busy(h, [[7, 9.5, 0.8], [17, 19.5, 0.8]], between(h, 6, 24) ? 0.4 : 0.04);
    for (const along of [-1.4, 0, 1.4, 2.8]) {
      const x = stop.x + stop.tx * along + fx * 0.5, z = stop.z + stop.tz * along + fz * 0.5;
      spots.push({ kind: 'stand', x, z, yaw: stop.heading, tag: `bus:${i}`, chance, duration: [120, 900], who: 'any' });
      counts.bus++;
    }
  });
  // Tram platforms: people standing along each platform (tag tram:<stop name>).
  for (const stop of tramStops) {
    for (const line of stop.platforms || []) {
      for (let i = 0; i < line.length - 1; i++) {
        const [ax, az] = line[i], [bx, bz] = line[i + 1];
        const l = Math.hypot(bx - ax, bz - az);
        for (let d = 1.5; d < l; d += 3.5) {
          const x = ax + (bx - ax) * d / l, z = az + (bz - az) * d / l;
          spots.push({ kind: 'stand', x, z, yaw: Math.atan2(bx - ax, bz - az) + Math.PI / 2, tag: `tram:${stop.name}`,
            chance: (h) => busy(h, [[7, 9.5, 0.6], [17, 19.5, 0.6]], between(h, 6, 24.9) ? 0.25 : 0), duration: [120, 900], who: 'any' });
          counts.tram++;
        }
      }
    }
  }
  // The ferry terminal: a crowd waiting for the next boat (tag ferry).
  if (ferryTerminal) {
    for (let k = 0; k < 14; k++) {
      const a = k * 2.4, r = 2 + (k % 4) * 1.6;
      spots.push({ kind: 'stand', x: ferryTerminal.x + Math.cos(a) * r, z: ferryTerminal.z + Math.sin(a) * r, yaw: ferryTerminal.yaw ?? 0, tag: 'ferry',
        chance: (h) => busy(h, [[7, 10, 0.8], [17, 20, 0.8]], between(h, 6, 23.5) ? 0.4 : 0), duration: [200, 1200], who: 'any' });
      counts.ferry++;
    }
  }
  // Playgrounds: children running about, after school most of all.
  for (const playground of city.playgrounds || []) {
    const pts = playground.points;
    const x = pts.reduce((s, p) => s + p[0], 0) / pts.length, z = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    for (let k = 0; k < 5; k++) {
      spots.push({ kind: 'wander', x, z, radius: 6, restless: true, run: k % 2 === 0, who: 'child',
        chance: (h) => busy(h, [[16.5, 19.5, 0.85], [10, 12.5, 0.4]], between(h, 9, 20.5) ? 0.25 : 0), duration: [90, 500] });
      counts.playground++;
    }
    // A parent or two on watch.
    spots.push({ kind: 'stand', x: x + 5, z: z + 2, yaw: Math.atan2(-5, -2), who: 'adult', chance: (h) => (between(h, 9, 20.5) ? 0.4 : 0), duration: [90, 500] });
  }
  // Pitches: a game in the late afternoon and evening, players running about the court.
  for (const pitch of city.pitches || []) {
    const pts = pitch.points;
    const x = pts.reduce((s, p) => s + p[0], 0) / pts.length, z = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const size = Math.min(14, Math.sqrt(Math.abs(pts.reduce((s, [px, pz], i) => { const [qx, qz] = pts[(i + 1) % pts.length]; return s + px * qz - qx * pz; }, 0)) / 2) / 2.5);
    for (let k = 0; k < 8; k++) {
      spots.push({ kind: 'wander', x, z, radius: size, restless: true, run: true, tag: `pitch:${x},${z}`, who: 'adult',
        chance: (h) => busy(h, [[17, 21.5, 0.75], [10, 13, 0.3]], between(h, 9, 22) ? 0.12 : 0), duration: [300, 1200] });
      counts.pitch++;
    }
  }
  // School gates: parents gathering at drop-off and pick-up, children milling about.
  for (const [x, z, , kind] of city.institutions || []) {
    if (!/school|kindergarten/.test(kind)) continue;
    const chance = (h) => busy(h, [[8, 9.2, 0.9], [16.5, 18, 0.9], [13, 13.6, 0.4]], 0);
    for (let k = 0; k < 6; k++) {
      const a = k * 1.1;
      spots.push({ kind: k < 3 ? 'stand' : 'wander', x: x + Math.cos(a) * 3, z: z + Math.sin(a) * 3, yaw: a + Math.PI, radius: 4, who: k < 3 ? 'adult' : 'child', chance, duration: [120, 600] });
      counts.school++;
    }
  }

  // Shop doors: open while the shop is (real hours where known, otherwise nine to eight).
  const doors = shopDoors.map((door) => {
    const open = openBy(door.hours ?? null, [9, 20]);
    return { x: door.x, z: door.z, yaw: door.yaw, chance: (h) => (open(h) ? busy(h, [[10, 13, 0.7], [16, 19.5, 0.8]], 0.4) : 0) };
  });

  console.info(`[activities] ${spots.length} spots: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}; ${doors.length} shop doors`);
  return { spots, doors, doorsNear: createSpotIndex(doors, 40) };
}

export { buildActivitySpots, busy, openBy, parseOpeningHours };
