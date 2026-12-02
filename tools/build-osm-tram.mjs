#!/usr/bin/env node
// Writes js/tram-geodata.js from OpenStreetMap: the Metro Transportes do Sul light rail tracks, its stops and the two service routes.
//   node tools/build-osm-tram.mjs --bbox south,west,north,east --origin lat,lon [--bearing deg] [--input file.json] [--save file.json]
// OpenStreetMap data is (c) OpenStreetMap contributors, ODbL 1.0.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';
import { fetchTiled } from './overpass-tiles.mjs';

const WORLD_BOUNDS = { minX: -2176, maxX: 1224, minZ: -1216, maxZ: 1792 };
const BOUNDS_MARGIN = 6;
const TERMINAL_NAME = 'Cacilhas';
const SERVICE_PENALTY = 4;
const PARALLEL_DISTANCE = 30;
const SNAP_DISTANCE = 4;

function parse(argv) {
  const opts = { out: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js', 'tram-geodata.js'), bearing: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bbox') opts.bbox = argv[++i].split(',').map(Number);
    else if (a === '--origin') opts.origin = argv[++i].split(',').map(Number);
    else if (a === '--bearing') opts.bearing = +argv[++i];
    else if (a === '--input') opts.input = argv[++i];
    else if (a === '--save') opts.save = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else throw new Error(`Unknown option ${a}`);
  }
  if (!opts.bbox || opts.bbox.length !== 4 || !opts.origin) throw new Error('--bbox and --origin are required');
  return opts;
}

export const tramQuery = (t) => {
  const b = t.join(',');
  return `[out:json][timeout:120];(way["railway"~"^(light_rail|tram)$"](${b});node["railway"="station"]["light_rail"="yes"](${b});way["railway"="platform"]["light_rail"="yes"](${b}););out geom;`;
};

const inside = ([x, z]) => x >= WORLD_BOUNDS.minX + BOUNDS_MARGIN && x <= WORLD_BOUNDS.maxX - BOUNDS_MARGIN
  && z >= WORLD_BOUNDS.minZ + BOUNDS_MARGIN && z <= WORLD_BOUNDS.maxZ - BOUNDS_MARGIN;

function edgePoint(a, b) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inside([a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid])) lo = mid; else hi = mid;
  }
  return [a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo];
}

export function clipToWorld(points) {
  const runs = [];
  let run = [];
  points.forEach((p, i) => {
    if (inside(p)) {
      if (!run.length && i > 0) run.push(edgePoint(p, points[i - 1]));
      run.push(p);
    } else {
      if (run.length) run.push(edgePoint(points[i - 1], p));
      if (run.length > 1) runs.push(run);
      run = [];
    }
  });
  if (run.length > 1) runs.push(run);
  return runs;
}

const round1 = (v) => Math.round(v * 10) / 10;
const key = (p) => `${round1(p[0])},${round1(p[1])}`;

export function buildGraph(rails) {
  const nodes = new Map();
  const edges = [];
  const node = (p) => {
    for (const existing of nodes.values()) {
      if (Math.hypot(existing.point[0] - p[0], existing.point[1] - p[1]) < SNAP_DISTANCE) return existing;
    }
    const created = { key: key(p), point: [round1(p[0]), round1(p[1])], out: [] };
    nodes.set(created.key, created);
    return created;
  };
  for (const rail of rails) {
    if (rail.service === 'siding') continue;
    for (let i = 0; i < rail.points.length - 1; i++) {
      const a = node(rail.points[i]), b = node(rail.points[i + 1]);
      if (a === b) continue;
      const length = Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]);
      const forward = { from: a, to: b, length, rail };
      a.out.push(forward);
      edges.push(forward);
      if (!rail.oneway) {
        const backward = { from: b, to: a, length, rail };
        b.out.push(backward);
        edges.push(backward);
      }
    }
  }
  return { nodes, edges };
}

function shortestPaths(graph, sources, cost) {
  const dist = new Map(sources.map((n) => [n, 0]));
  const via = new Map();
  const queue = sources.map((n) => [0, n]);
  while (queue.length) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, n] = queue.shift();
    if (d > dist.get(n)) continue;
    for (const e of n.out) {
      const next = d + cost(e);
      if (next < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, next);
        via.set(e.to, e);
        queue.push([next, e.to]);
      }
    }
  }
  return { dist, via };
}

const pathTo = (via, target) => {
  const edges = [];
  for (let e = via.get(target); e; e = via.get(e.from)) edges.unshift(e);
  return edges;
};

const polyline = (edges) => [edges[0].from.point, ...edges.map((e) => e.to.point)]
  .map((point, i) => [...point, edges[i - 1]?.rail.bridge || edges[i]?.rail.bridge ? 1 : 0]);

const closeTo = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < PARALLEL_DISTANCE;

export function orientDoubleTracks(rails) {
  const oneways = rails.filter((r) => r.oneway && !r.service);
  oneways.forEach((rail, i) => {
    const [start, end] = [rail.points[0], rail.points[rail.points.length - 1]];
    const twin = oneways.slice(0, i).find((other) => closeTo(other.points[0], start) && closeTo(other.points[other.points.length - 1], end));
    if (twin) rail.points.reverse();
  });
  return rails;
}

const reverseGraph = (graph) => {
  const nodes = new Map([...graph.nodes].map(([k, n]) => [k, { ...n, out: [] }]));
  for (const e of graph.edges) nodes.get(e.to.key).out.push({ ...e, from: nodes.get(e.to.key), to: nodes.get(e.from.key), original: e });
  return { nodes, edges: [] };
};

export function planRoutes(graph, terminalPoint) {
  const near = [...graph.nodes.values()].filter((n) => Math.hypot(n.point[0] - terminalPoint[0], n.point[1] - terminalPoint[1]) < 30 && n.point[1] < terminalPoint[1] - 12);
  if (!near.length) throw new Error('No track end near the terminal.');
  const terminus = near.reduce((best, n) => (n.point[1] < best.point[1] ? n : best));
  const westmost = (distances) => [...distances.keys()].reduce((best, n) => (n.point[0] < best.point[0] ? n : best));
  const forward = shortestPaths(graph, [terminus], (e) => e.length);
  const out = pathTo(forward.via, westmost(forward.dist));
  const used = new Set(out.map((e) => e.rail));
  const reverse = reverseGraph(graph);
  const start = reverse.nodes.get(terminus.key);
  const plan = shortestPaths(reverse, [start], (e) => e.length * (used.has(e.rail) ? SERVICE_PENALTY : 1));
  const back = pathTo(plan.via, westmost(plan.dist)).map((e) => e.original).reverse();
  return { out: polyline(out), back: polyline(back) };
}

export function extractTram(osm, toWorld) {
  const project = (g) => toWorld(g.lon, g.lat);
  const rails = [];
  for (const el of osm.elements.filter((e) => e.type === 'way' && /^(light_rail|tram)$/.test(e.tags?.railway) && e.geometry)) {
    for (const points of clipToWorld(el.geometry.map(project))) {
      rails.push({ service: el.tags.service || '', oneway: el.tags.oneway === 'yes', bridge: el.tags.bridge === 'yes', points: points.map((p) => [round1(p[0]), round1(p[1])]) });
    }
  }
  const platforms = osm.elements.filter((e) => e.type === 'way' && e.tags?.railway === 'platform' && e.geometry)
    .map((e) => ({ name: e.tags.name, points: e.geometry.map(project).map((p) => [round1(p[0]), round1(p[1])]) }))
    .filter((p) => p.points.every(inside));
  const stops = osm.elements.filter((e) => e.type === 'node' && e.tags?.railway === 'station' && e.tags.name)
    .map((e) => ({ name: e.tags.name, point: project(e) }))
    .filter((s) => inside(s.point))
    .map((s) => ({ name: s.name, x: round1(s.point[0]), z: round1(s.point[1]), platforms: platforms.filter((p) => p.name === s.name).map((p) => p.points) }));
  const terminal = stops.find((s) => s.name === TERMINAL_NAME);
  if (!terminal) throw new Error(`Terminal stop ${TERMINAL_NAME} not found.`);
  const graph = buildGraph(orientDoubleTracks(rails));
  const routes = planRoutes(graph, [terminal.x, terminal.z]);
  return { rails, stops, routes };
}

async function main() {
  const opts = parse(process.argv.slice(2));
  const frame = createFrame({ lat: opts.origin[0], lon: opts.origin[1], bearing: opts.bearing });
  const text = opts.input ? fs.readFileSync(opts.input, 'utf8') : await fetchTiled(opts.bbox, tramQuery, 'tram');
  if (opts.save) fs.writeFileSync(opts.save, text);
  const digest = crypto.createHash('sha256').update(text).digest('hex');
  const { rails, stops, routes } = extractTram(JSON.parse(text), frame.toWorld);
  const lines = [
    '// Generated by tools/build-osm-tram.mjs; do not edit.',
    `// (c) OpenStreetMap contributors, ODbL 1.0: bbox ${opts.bbox.join(',')}, snapshot SHA-256 ${digest}`,
    `// ${rails.length} track segments, ${stops.length} stops, 2 service routes; [x, z] points in metres.`,
    `export const TRAM_RAILS = ${JSON.stringify(rails)};`,
    `export const TRAM_STOPS = ${JSON.stringify(stops)};`,
    `export const TRAM_ROUTES = ${JSON.stringify(routes)};`
  ];
  fs.writeFileSync(opts.out, `${lines.join('\n')}\n`);
  console.log(`[osm] ${rails.length} segments, ${stops.length} stops, routes of ${routes.out.length} and ${routes.back.length} points written to ${opts.out}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((e) => { console.error(`[osm] ${e.message}`); process.exit(1); });
}
