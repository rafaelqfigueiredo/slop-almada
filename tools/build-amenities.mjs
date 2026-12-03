#!/usr/bin/env node
// Writes js/amenity-geodata.js from OpenStreetMap, in the same world frame as tools/build-osm.mjs:
// the green areas (parks, gardens, lawns, meadows, woods and scrub), the fountains and the benches,
// and the outlines of the landmarks js/landmarks.js models (the frigate, the submarine, the castle,
// the Lisnave gantry and the 25 de Abril bridge).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';
import { fetchTiled } from './overpass-tiles.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const GREEN_QUERY = (tile) => {
  const b = tile.join(',');
  return `[out:json][timeout:120];(` +
    `nwr["leisure"~"^(park|garden|playground|dog_park)$"](${b});` +
    `nwr["landuse"~"^(grass|meadow|village_green|recreation_ground|forest|orchard|allotments|flowerbed)$"](${b});` +
    `nwr["natural"~"^(grassland|scrub|wood|heath)$"](${b});` +
    `nwr["amenity"="fountain"](${b});node["amenity"="bench"](${b});way["amenity"="bench"](${b});` +
    `);out geom;`;
};

// The landmarks, by Wikidata id or name. The bridge reaches north over the river past the world's
// edge, so its query covers a wider box.
const LANDMARK_QUERY = (tile) => {
  const b = tile.join(',');
  return `[out:json][timeout:120];(` +
    `nwr["wikidata"~"^(Q721152|Q805446|Q5289729|Q1292515|Q10271772|Q8342165|Q3334564)$"](${b});` +
    `nwr["name"~"Pórtico|Lisnave|Barracuda|D. Fernando II|Boca do Vento|Cristo Rei|Castelo de Almada"](${b});` +
    `way["man_made"="bridge"]["name"~"25 de Abril"](${b});` +
    `way["bridge"]["name"~"Ponte 25 de Abril"](${b});` +
    `way["bridge:support"](${b});relation["bridge:support"](${b});` +
    `);out geom;`;
};

const GREEN_KIND = (tags) => {
  if (tags.natural === 'wood' || tags.landuse === 'forest') return 'wood';
  if (tags.natural === 'scrub' || tags.natural === 'heath') return 'scrub';
  if (tags.natural === 'grassland' || tags.landuse === 'meadow') return 'meadow';
  if (tags.leisure === 'playground') return 'playground';
  if (tags.landuse === 'flowerbed') return 'flowerbed';
  if (tags.leisure === 'garden' || tags.landuse === 'allotments' || tags.landuse === 'orchard') return 'garden';
  if (tags.leisure === 'park' || tags.leisure === 'dog_park') return 'park';
  return 'lawn';
};

const round = (v) => Math.round(v * 2) / 2;

// The closed rings of a way or a multipolygon relation (outer members joined end to end).
function ringsOf(element) {
  const toRing = (geometry) => geometry.map((p) => [p.lon, p.lat]);
  if (element.type === 'way' && element.geometry) {
    const ring = toRing(element.geometry);
    const [a, b] = [ring[0], ring[ring.length - 1]];
    return ring.length >= 4 && a[0] === b[0] && a[1] === b[1] ? [ring] : [];
  }
  if (element.type !== 'relation') return [];
  const pieces = (element.members || []).filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => toRing(m.geometry));
  const rings = [];
  const same = (p, q) => p[0] === q[0] && p[1] === q[1];
  while (pieces.length) {
    let ring = pieces.shift();
    let grown = true;
    while (!same(ring[0], ring[ring.length - 1]) && grown) {
      grown = false;
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const end = ring[ring.length - 1];
        if (same(p[0], end)) ring = ring.concat(p.slice(1));
        else if (same(p[p.length - 1], end)) ring = ring.concat(p.slice(0, -1).reverse());
        else continue;
        pieces.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (ring.length >= 4 && same(ring[0], ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}

function centreOf(element) {
  if (element.lat != null) return [element.lon, element.lat];
  if (element.center) return [element.center.lon, element.center.lat];
  const pts = element.geometry || element.members?.flatMap((m) => m.geometry || []) || [];
  if (!pts.length) return null;
  return [pts.reduce((s, p) => s + p.lon, 0) / pts.length, pts.reduce((s, p) => s + p.lat, 0) / pts.length];
}

export function extractAmenities(osm, toWorld, [south, west, north, east]) {
  const inside = ([lon, lat]) => lat >= south && lat <= north && lon >= west && lon <= east;
  const green = [], fountains = [], benches = [];
  for (const el of osm.elements) {
    const tags = el.tags || {};
    if (tags.amenity === 'fountain') {
      const c = centreOf(el);
      if (!c || !inside(c)) continue;
      const [x, z] = toWorld(...c).map(round);
      let radius = 1.2;
      const ring = ringsOf(el)[0];
      if (ring) {
        const pts = ring.map((p) => toWorld(...p));
        radius = Math.max(0.8, Math.min(12, pts.reduce((m, [px, pz]) => Math.max(m, Math.hypot(px - x, pz - z)), 0)));
      }
      fountains.push([x, z, Math.round(radius * 10) / 10, tags.name || '']);
      continue;
    }
    if (tags.amenity === 'bench') {
      const c = centreOf(el);
      if (!c || !inside(c)) continue;
      const [x, z] = toWorld(...c).map(round);
      // A bench drawn as a way faces across it; a node may say where it faces (direction, degrees from north).
      let heading = null;
      if (el.geometry?.length >= 2) {
        const [ax, az] = toWorld(el.geometry[0].lon, el.geometry[0].lat), [bx, bz] = toWorld(el.geometry[el.geometry.length - 1].lon, el.geometry[el.geometry.length - 1].lat);
        heading = Math.atan2(bx - ax, bz - az) + Math.PI / 2;
      } else if (tags.direction && Number.isFinite(+tags.direction)) {
        heading = Math.PI - (+tags.direction * Math.PI) / 180;
      }
      benches.push([x, z, heading === null ? null : Math.round(heading * 100) / 100]);
      continue;
    }
    const kind = GREEN_KIND(tags);
    for (const ring of ringsOf(el)) {
      if (!ring.some(inside)) continue;
      const points = ring.slice(0, -1).map((p) => toWorld(...p).map(round));
      green.push({ kind, points });
    }
  }
  // Big areas first: smaller gardens drawn later sit on top of the park they lie in.
  const area = (pts) => Math.abs(pts.reduce((s, [x, z], i) => { const [x2, z2] = pts[(i + 1) % pts.length]; return s + x * z2 - x2 * z; }, 0)) / 2;
  green.sort((a, b) => area(b.points) - area(a.points));
  return { green: green.filter((g) => area(g.points) > 4), fountains, benches };
}

const LANDMARK_IDS = new Set(['Q721152', 'Q805446', 'Q5289729', 'Q1292515', 'Q10271772', 'Q8342165', 'Q3334564']);
const wanted = (tags) => LANDMARK_IDS.has(tags.wikidata) || LANDMARK_IDS.has(tags['bridge:wikidata']) || tags.man_made === 'crane' ||
  tags.building === 'ship' || (tags['bridge:support'] && /^(pylon|pier|abutment)$/.test(tags['bridge:support'])) ||
  /Ponte 25 de Abril|Elevador da Boca do Vento|Santuário Nacional de Cristo Rei|^Cristo Rei$/.test(tags.name || tags['bridge:name'] || '');

export function extractLandmarks(osm, toWorld) {
  const found = [];
  for (const el of osm.elements) {
    const tags = el.tags || {};
    if (!wanted(tags) || /bus_stop|platform/.test(tags.highway || '') || tags.public_transport) continue;
    const rings = ringsOf(el).map((r) => r.slice(0, -1).map((p) => toWorld(...p).map(round)));
    const line = el.type === 'way' && !rings.length && el.geometry ? el.geometry.map((p) => toWorld(p.lon, p.lat).map(round)) : null;
    const centre = centreOf(el);
    if (!centre) continue;
    found.push({
      name: tags.name || '', wikidata: tags.wikidata || '', tags: Object.fromEntries(Object.entries(tags).filter(([k]) => /^(man_made|building|historic|bridge|bridge:support|highway|layer|height|ele|ship:type|crane:type|seamark:type)$/.test(k))),
      centre: toWorld(...centre).map(round), rings, line
    });
  }
  return found;
}

async function main() {
  const args = process.argv.slice(2);
  const opts = { bearing: 0 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--bbox') opts.bbox = args[++i].split(',').map(Number);
    else if (args[i] === '--origin') opts.origin = args[++i].split(',').map(Number);
    else if (args[i] === '--bearing') opts.bearing = +args[++i];
    else throw new Error(`Unknown option ${args[i]}`);
  }
  if (!opts.bbox || !opts.origin) throw new Error('--bbox and --origin are required');
  const frame = createFrame({ lat: opts.origin[0], lon: opts.origin[1], bearing: opts.bearing });
  const text = await fetchTiled(opts.bbox, GREEN_QUERY, 'amenities');
  const [s, w, n, e] = opts.bbox;
  const landmarkText = await fetchTiled([s, w - 0.01, n + 0.02, e], LANDMARK_QUERY, 'landmarks');
  const digest = crypto.createHash('sha256').update(text).update(landmarkText).digest('hex');
  const { green, fountains, benches } = extractAmenities(JSON.parse(text), frame.toWorld, opts.bbox);
  const landmarks = extractLandmarks(JSON.parse(landmarkText), frame.toWorld);
  const lines = [
    '// Generated by tools/build-amenities.mjs; do not edit.',
    `// (c) OpenStreetMap contributors, ODbL 1.0: bbox ${opts.bbox.join(',')}, snapshot SHA-256 ${digest}`,
    `// ${green.length} green areas, ${fountains.length} fountains, ${benches.length} benches, ${landmarks.length} landmark features; x, z in metres.`,
    '// GREEN_AREAS: { kind: park | garden | lawn | meadow | wood | scrub | playground | flowerbed, points }, largest first.',
    `export const GREEN_AREAS = ${JSON.stringify(green)};`,
    '// FOUNTAINS: [x, z, radius, name].',
    `export const FOUNTAINS = ${JSON.stringify(fountains)};`,
    '// BENCHES: [x, z, heading or null] (the way the sitter faces, radians from +z).',
    `export const BENCHES = ${JSON.stringify(benches)};`,
    '// LANDMARK_FEATURES: the OSM features of the modelled landmarks: { name, wikidata, tags, centre, rings, line }.',
    `export const LANDMARK_FEATURES = ${JSON.stringify(landmarks)};`,
    ''
  ];
  fs.writeFileSync(path.join(ROOT, 'js', 'amenity-geodata.js'), lines.join('\n'));
  console.log(`[amenities] ${green.length} green areas, ${fountains.length} fountains, ${benches.length} benches, ${landmarks.length} landmark features`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
