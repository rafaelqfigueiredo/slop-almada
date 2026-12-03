import * as THREE from 'three/webgpu';

// Traffic lights at the junctions OpenStreetMap maps with highway=traffic_signals. Each signalled
// junction runs a fixed cycle between its two directions: the roads arriving roughly parallel to
// the first one (group 0) and the rest (group 1). Green, amber, then a moment of all-red before the
// other group goes. Traffic stops at the line on red, and on amber when it can still stop.
// A signal head on a pole stands at the right kerb of every arriving lane, a few metres back.

const GREEN = 18, AMBER = 3, ALL_RED = 2;
const CYCLE = 2 * (GREEN + AMBER + ALL_RED);
const SIGNAL_REACH = 22; // A mapped signal controls the junction node this close to it.
const STOP_BACK = 4; // The stop line, metres before the junction node.

// 'green' | 'amber' | 'red' for group g at time t (seconds), with the junction's own offset.
function phaseOf(g, t) {
  const local = ((t % CYCLE) + CYCLE) % CYCLE - g * (GREEN + AMBER + ALL_RED);
  const u = ((local % CYCLE) + CYCLE) % CYCLE;
  if (u < GREEN) return 'green';
  if (u < GREEN + AMBER) return 'amber';
  return 'red';
}

// network: buildRoadNetwork() result. signals: [[x, z], ...]. Marks the controlled nodes with
// node.signal = { offset, axis: [dx, dz] } and returns { nodes, groupOf(edge), phase(edge, t) }.
function createSignalPlan(network, signals) {
  const controlled = [];
  const arriving = new Map();
  for (const edge of network.edges) {
    if (edge.escape) continue;
    if (!arriving.has(edge.to)) arriving.set(edge.to, []);
    arriving.get(edge.to).push(edge);
  }
  for (const [x, z] of signals) {
    let best = -1, bestDistance = SIGNAL_REACH;
    network.nodes.forEach((node, id) => {
      if (!node.edges.length || Math.abs(node.x - x) > bestDistance || Math.abs(node.z - z) > bestDistance) return;
      const arrivals = arriving.get(id)?.length ?? 0;
      if (arrivals < 2) return;
      const d = Math.hypot(node.x - x, node.z - z);
      if (d < bestDistance) { bestDistance = d; best = id; }
    });
    if (best < 0 || network.nodes[best].signal) continue;
    const node = network.nodes[best];
    const first = arriving.get(best)[0];
    node.signal = { id: best, offset: (controlled.length * 7.3) % CYCLE, axis: [first.dx, first.dz] };
    controlled.push(node);
  }
  const groupOf = (edge) => {
    const signal = network.nodes[edge.to].signal;
    if (!signal) return -1;
    return Math.abs(edge.dx * signal.axis[0] + edge.dz * signal.axis[1]) > 0.7 ? 0 : 1;
  };
  const phase = (edge, t) => {
    const signal = network.nodes[edge.to].signal;
    return signal ? phaseOf(groupOf(edge), t + signal.offset) : 'green';
  };
  const plan = { nodes: controlled, arriving, groupOf, time: 0, STOP_BACK };
  plan.phase = phase;
  plan.tick = (dt) => { plan.time += dt; };
  // How far a car on `edge`, `toNode` metres from its end at `speed`, may still go before it must
  // stop for the light: Infinity when it may go on.
  plan.stopDistance = (edge, toNode, speed, braking) => {
    if (!network.nodes[edge.to].signal) return Infinity;
    const p = phase(edge, plan.time);
    const toLine = toNode - STOP_BACK;
    if (p === 'green' || toLine < -0.5) return Infinity;
    if (p === 'amber' && toLine < (speed * speed) / (2 * braking)) return Infinity; // Too close to stop: go.
    return Math.max(0, toLine);
  };
  return plan;
}

// The signal heads: a pole and a three-lamp head at the right kerb of each arriving lane.
function buildSignalHeads(scene, plan, network, { groundHeight }) {
  const heads = [];
  for (const node of plan.nodes) {
    const seen = [];
    for (const edge of plan.arriving.get(node.signal.id)) {
      // On the pavement at the right kerb, just before the stop line; one head per spot.
      const back = STOP_BACK + 0.5, kerb = edge.width / 2 + 0.6;
      const x = node.x - edge.dx * back - edge.dz * kerb, z = node.z - edge.dz * back + edge.dx * kerb;
      if (seen.some(([ax, az]) => Math.hypot(ax - x, az - z) < 2)) continue;
      seen.push([x, z]);
      heads.push({ edge, x, z, heading: Math.atan2(-edge.dx, -edge.dz) });
    }
  }
  const count = heads.length;
  const group = new THREE.Group();
  group.name = 'TrafficSignals';
  if (!count) { scene.add(group); return { group, heads, update() {} }; }

  const metal = new THREE.MeshStandardNodeMaterial({ color: 0x2b2e30, roughness: 0.6, metalness: 0.4 });
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.07, 3.2, 8).translate(0, 1.6, 0), metal, count);
  const box = new THREE.InstancedMesh(new THREE.BoxGeometry(0.32, 0.95, 0.24).translate(0, 3.55, 0), metal, count);
  const lens = (y) => new THREE.CylinderGeometry(0.1, 0.1, 0.04, 12).rotateX(Math.PI / 2).translate(0, y, 0.13);
  const lampMaterial = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  const lamps = [lens(3.85), lens(3.55), lens(3.25)].map((geometry, k) => {
    const mesh = new THREE.InstancedMesh(geometry, lampMaterial, count);
    mesh.name = ['SignalRed', 'SignalAmber', 'SignalGreen'][k];
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    return mesh;
  });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  heads.forEach((h, i) => {
    q.setFromAxisAngle(up, h.heading);
    m.compose(v.set(h.x, groundHeight(h.x, h.z), h.z), q, one);
    for (const mesh of [pole, box, ...lamps]) mesh.setMatrixAt(i, m);
  });
  pole.name = 'SignalPoles';
  box.name = 'SignalHeads';
  for (const mesh of [pole, box, ...lamps]) {
    mesh.castShadow = mesh === pole || mesh === box;
    group.add(mesh);
  }
  scene.add(group);
  group.updateMatrixWorld(true);

  const ON = { red: [4, 0.15, 0.1], amber: [4, 2.2, 0.1], green: [0.2, 4, 1.2] };
  const OFF = { red: [0.12, 0.02, 0.02], amber: [0.12, 0.08, 0.02], green: [0.02, 0.1, 0.05] };
  const order = ['red', 'amber', 'green'];
  const shown = new Array(count).fill('');
  function update(t) {
    let changed = false;
    heads.forEach((h, i) => {
      const p = plan.phase(h.edge, t);
      if (p === shown[i]) return;
      shown[i] = p;
      changed = true;
      order.forEach((colour, k) => lamps[k].instanceColor.array.set(colour === p ? ON[colour] : OFF[colour], i * 3));
    });
    if (changed) for (const mesh of lamps) mesh.instanceColor.needsUpdate = true;
  }
  update(0);
  return { group, heads, update };
}

export { createSignalPlan, buildSignalHeads, phaseOf, CYCLE, GREEN, AMBER, ALL_RED };
