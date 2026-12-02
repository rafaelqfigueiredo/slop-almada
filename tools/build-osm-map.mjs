#!/usr/bin/env node
// Writes js/map-geodata.js from OpenStreetMap: the Tagus shoreline as a water polygon, green areas and a few named places.
//   node tools/build-osm-map.mjs --bbox south,west,north,east --origin lat,lon [--bearing deg] [--input file.json] [--save file.json]
// OpenStreetMap data is (c) OpenStreetMap contributors, ODbL 1.0.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const PLACES = [
  { name: 'Cristo Rei', kind: 'landmark', match: (t) => t.name === 'Cristo Rei' && (t.historic === 'monument' || t.tourism === 'attraction' || t.man_made) },
  { name: 'Cacilhas Ferry Terminal', kind: 'ferry', match: (t) => t.amenity === 'ferry_terminal' && /Cacilhas/.test(t.name || '') },
  { name: 'Almada Velha', kind: 'district', match: (t) => /^Almada Velha$/.test(t.name || '') && !!t.place }
];
const GREEN = (t) => ['park', 'garden'].includes(t.leisure) || ['grass', 'forest', 'recreation_ground', 'cemetery', 'meadow'].includes(t.landuse) || ['wood', 'scrub', 'grassland'].includes(t.natural);

function parse(argv) {
  const opts = { out: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js', 'map-geodata.js'), bearing: 0 };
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

async function download(bbox) {
  const b = bbox.join(',');
  const query = `[out:json][timeout:120];(way["natural"="coastline"](${b});way["leisure"~"^(park|garden)$"](${b});way["landuse"~"^(grass|forest|recreation_ground|cemetery|meadow)$"](${b});way["natural"~"^(wood|scrub|grassland)$"](${b});nw["name"~"Cristo Rei|Cacilhas|Almada Velha"](${b}););out geom;`;
  for (let attempt = 1; attempt <= 6; attempt++) {
    for (const endpoint of OVERPASS) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'slop-city-builder/1.0' },
          body: new URLSearchParams({ data: query })
        });
        const text = await res.text();
        if (res.ok && Array.isArray(JSON.parse(text).elements)) return text;
      } catch { /* try the next endpoint */ }
    }
    await new Promise((r) => setTimeout(r, attempt * 8000));
  }
  throw new Error('Overpass download failed on every endpoint.');
}

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

function joinChains(ways) {
  const chains = ways.map((w) => w.slice());
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < chains.length && !merged; i++) {
      for (let j = 0; j < chains.length && !merged; j++) {
        if (i === j || !same(chains[i][chains[i].length - 1], chains[j][0])) continue;
        chains[i] = chains[i].concat(chains[j].slice(1));
        chains.splice(j, 1);
        merged = true;
      }
    }
  }
  return chains;
}

function segmentExit(a, b, bbox) {
  const [s, w, n, e] = bbox;
  let t = 1;
  const clip = (p, q) => { if (p > 0 && q / p < t) t = Math.max(0, q / p); };
  clip(b[0] - a[0], e - a[0]);
  clip(a[0] - b[0], a[0] - w);
  clip(b[1] - a[1], n - a[1]);
  clip(a[1] - b[1], a[1] - s);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

const inside = (p, [s, w, n, e]) => p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n;

function clipChain(chain, bbox) {
  const runs = [];
  let i = 0;
  while (i < chain.length) {
    if (!inside(chain[i], bbox)) { i++; continue; }
    const start = i;
    while (i + 1 < chain.length && inside(chain[i + 1], bbox)) i++;
    const run = chain.slice(start, i + 1);
    if (start > 0) run.unshift(segmentExit(chain[start], chain[start - 1], bbox));
    if (i + 1 < chain.length) run.push(segmentExit(chain[i], chain[i + 1], bbox));
    if (run.length > 1) runs.push(run);
    i++;
  }
  return runs;
}

function perimeterPosition(p, [s, w, n, e]) {
  const eps = 1e-9;
  if (Math.abs(p[1] - n) < eps) return p[0] - w;
  if (Math.abs(p[0] - e) < eps) return (e - w) + (n - p[1]);
  if (Math.abs(p[1] - s) < eps) return (e - w) + (n - s) + (e - p[0]);
  return 2 * (e - w) + (n - s) + (p[1] - s);
}

// Water lies to the right of an OSM coastline way. From each chain's end, walk the box clockwise to the next chain's
// start; the loops this closes are the water bodies.
function waterLoops(chains, bbox) {
  const [s, w, n, e] = bbox;
  const perimeter = 2 * (e - w) + 2 * (n - s);
  const corners = [[0, [w, n]], [e - w, [e, n]], [(e - w) + (n - s), [e, s]], [2 * (e - w) + (n - s), [w, s]]];
  const startAt = chains.map((c) => perimeterPosition(c[0], bbox));
  const used = new Set();
  const loops = [];
  for (let first = 0; first < chains.length; first++) {
    if (used.has(first)) continue;
    const loop = [];
    let current = first;
    while (!used.has(current)) {
      used.add(current);
      loop.push(...chains[current]);
      const from = perimeterPosition(chains[current][chains[current].length - 1], bbox);
      const ahead = (at) => (at - from + perimeter) % perimeter;
      let next = 0;
      startAt.forEach((at, i) => { if (ahead(at) < ahead(startAt[next])) next = i; });
      const reach = ahead(startAt[next]);
      corners
        .map(([at, corner]) => ({ d: ahead(at), corner }))
        .filter(({ d }) => d > 0 && d < reach)
        .sort((x, y) => x.d - y.d)
        .forEach(({ corner }) => loop.push(corner));
      current = next;
    }
    loops.push(loop);
  }
  return loops;
}

const signedArea = (ring) => ring.reduce((sum, p, i) => {
  const q = ring[(i + 1) % ring.length];
  return sum + (p[0] * q[1] - q[0] * p[1]);
}, 0) / 2;

export function extractMap(osm, bbox, toWorld) {
  const round = (p) => toWorld(p[0], p[1]).map((v) => Math.round(v));
  const coastWays = osm.elements.filter((el) => el.type === 'way' && el.tags?.natural === 'coastline' && el.geometry)
    .map((el) => el.geometry.map((g) => [g.lon, g.lat]));
  const joined = joinChains(coastWays);
  const rings = joined.filter((c) => c.length > 3 && same(c[0], c[c.length - 1]) && c.every((p) => inside(p, bbox)));
  const open = joined.filter((c) => !rings.includes(c)).flatMap((c) => clipChain(c, bbox));
  const water = [...waterLoops(open, bbox), ...rings.filter((r) => signedArea(r) < 0)].map((l) => l.map(round));
  const islands = rings.filter((r) => signedArea(r) > 0).map((l) => l.map(round));

  const green = osm.elements.filter((el) => el.type === 'way' && el.geometry && el.tags && GREEN(el.tags) && !el.tags.natural?.includes('coastline'))
    .map((el) => el.geometry.map((g) => round([g.lon, g.lat])));

  const places = [];
  for (const place of PLACES) {
    const el = osm.elements.find((e) => e.tags && place.match(e.tags));
    if (!el) { console.warn(`[osm] place not found: ${place.name}`); continue; }
    const lon = el.lon ?? el.center?.lon ?? (el.bounds && (el.bounds.minlon + el.bounds.maxlon) / 2);
    const lat = el.lat ?? el.center?.lat ?? (el.bounds && (el.bounds.minlat + el.bounds.maxlat) / 2);
    const [x, z] = round([lon, lat]);
    places.push({ name: place.name, kind: place.kind, x, z });
  }
  return { water, islands, green, places };
}

async function main() {
  const opts = parse(process.argv.slice(2));
  const frame = createFrame({ lat: opts.origin[0], lon: opts.origin[1], bearing: opts.bearing });
  let text;
  if (opts.input) text = fs.readFileSync(opts.input, 'utf8');
  else {
    text = await download(opts.bbox);
    if (opts.save) fs.writeFileSync(opts.save, text);
  }
  const digest = crypto.createHash('sha256').update(text).digest('hex');
  const { water, islands, green, places } = extractMap(JSON.parse(text), opts.bbox, frame.toWorld);
  const lines = [
    '// Generated by tools/build-osm-map.mjs; do not edit.',
    `// (c) OpenStreetMap contributors, ODbL 1.0: bbox ${opts.bbox.join(',')}, snapshot SHA-256 ${digest}`,
    `// ${water.length} water polygons, ${islands.length} islands, ${green.length} green areas, ${places.length} places; [x, z] points in metres.`,
    `export const MAP_WATER = ${JSON.stringify(water)};`,
    `export const MAP_ISLANDS = ${JSON.stringify(islands)};`,
    `export const MAP_GREEN = ${JSON.stringify(green)};`,
    `export const MAP_PLACES = ${JSON.stringify(places, null, 2)};`
  ];
  fs.writeFileSync(opts.out, `${lines.join('\n')}\n`);
  console.log(`[osm] ${water.length} water, ${green.length} green, ${places.length} places written to ${opts.out}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((e) => { console.error(`[osm] ${e.message}`); process.exit(1); });
}
