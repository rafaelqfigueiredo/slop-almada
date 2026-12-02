const NODE_SNAP = 1.5;
const CELL = 40;
const MIN_EDGE = 0.5;

const cellKey = (cx, cz) => cx * 100003 + cz;

function buildWalkNetwork(streets) {
  const nodes = [];
  const nodeIds = new Map();
  const edges = [];

  const nodeAt = (x, z) => {
    const key = cellKey(Math.round(x / NODE_SNAP), Math.round(z / NODE_SNAP));
    let id = nodeIds.get(key);
    if (id === undefined) {
      id = nodes.length;
      nodeIds.set(key, id);
      nodes.push({ x, z, edges: [], poi: null });
    }
    return id;
  };

  for (const street of streets) {
    if (street.steps) continue;
    const pts = street.points;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = nodeAt(pts[i][0], pts[i][1]);
      const b = nodeAt(pts[i + 1][0], pts[i + 1][1]);
      if (a === b) continue;
      const dx = nodes[b].x - nodes[a].x, dz = nodes[b].z - nodes[a].z;
      const length = Math.hypot(dx, dz);
      if (length < MIN_EDGE) continue;
      const base = { length, width: street.width, pedestrian: street.pedestrian };
      const forward = { ...base, from: a, to: b, dx: dx / length, dz: dz / length };
      const backward = { ...base, from: b, to: a, dx: -dx / length, dz: -dz / length };
      nodes[a].edges.push(forward);
      nodes[b].edges.push(backward);
      edges.push(forward);
    }
  }

  const grid = new Map();
  for (const edge of edges) {
    const a = nodes[edge.from], b = nodes[edge.to];
    const steps = Math.max(1, Math.ceil(edge.length / (CELL / 2)));
    for (let s = 0; s <= steps; s++) {
      const k = cellKey(Math.floor((a.x + (b.x - a.x) * s / steps) / CELL), Math.floor((a.z + (b.z - a.z) * s / steps) / CELL));
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      if (list[list.length - 1] !== edge) list.push(edge);
    }
  }

  function nearestEdge(x, z, maxDistance) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null, bestDistance = maxDistance, bestT = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const edge of grid.get(cellKey(cx + i, cz + j)) || []) {
          const a = nodes[edge.from];
          const t = Math.max(0, Math.min(edge.length, (x - a.x) * edge.dx + (z - a.z) * edge.dz));
          const d = Math.hypot(x - a.x - edge.dx * t, z - a.z - edge.dz * t);
          if (d < bestDistance) { best = edge; bestDistance = d; bestT = t; }
        }
      }
    }
    return best && { edge: best, s: bestT };
  }

  return { nodes, edges, nearestEdge };
}

export { buildWalkNetwork };
