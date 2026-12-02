#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';
import { fetchTiled } from './overpass-tiles.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE_DIR = path.join(process.env.SLOP_ALMADA_CACHE || path.join(os.homedir(), '.cache', 'slop-almada'), 'wikidata');
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const TOP_COUNT = 8;
const MAX_PLACES = 90;
const REQUEST_GAP_MS = 1200;

const LANDMARKS = [
  { name: 'Cristo Rei', match: /^(Cristo Rei|Santuário Nacional de Cristo Rei)$/, kind: 'landmark', wikidata: 'Q805446' },
  { name: 'Elevador da Boca do Vento', match: /Elevador da Boca do Vento/, kind: 'landmark' },
  { name: 'Terminal Fluvial de Cacilhas', match: /Terminal Fluvial de Cacilhas/, kind: 'ferry' },
  { name: 'Casa da Cerca', match: /^Casa da Cerca/, kind: 'museum' },
  { name: 'Fragata D. Fernando II e Glória', match: /Fragata Dom Fernando II/, kind: 'landmark' },
  { name: 'Jardim do Rio', match: /^Jardim do Rio$/, kind: 'park' },
  { name: 'Castelo de Almada', match: /^Castelo de Almada$/, kind: 'heritage' },
  { name: 'Jardim do Castelo', match: /^Jardim do Castelo$/, kind: 'park' },
  { name: 'Jardins da Casa da Cerca', match: /^Jardins da Casa da Cerca$/, kind: 'park' },
  { name: 'Miradouro da Casa da Cerca', match: /^Miradouro da Casa da Cerca$/, kind: 'viewpoint' },
  { name: 'Igreja de Santiago', match: /^Igreja de Santiago$/, kind: 'church' },
  { name: 'Igreja da Misericórdia de Almada', match: /Santa Casa da Misericórdia de Almada/, kind: 'church' },
  { name: 'Igreja Matriz da Cova da Piedade', match: /^Igreja Matriz de Nossa Senhora da Piedade$/, kind: 'church' },
  { name: 'Mercado Municipal de Almada', match: /^Mercado Municipal de Almada$/, kind: 'market' },
  { name: 'Mercado da Romeira', match: /^Mercado da Romeira$/, kind: 'market' },
  { name: 'Museu Naval', match: /^Museu Naval$/, kind: 'museum' },
  { name: 'Submarino Barracuda', match: /^Submarino Barracuda$/, kind: 'landmark' },
  { name: 'Museu da Cidade de Almada', match: /^Museu da Cidade de Almada$/, kind: 'museum' },
  { name: 'Teatro Municipal Joaquim Benite', match: /^Teatro Municipal Joaquim Benite$/, kind: 'theatre' },
  { name: 'Câmara Municipal de Almada', match: /^Câmara Municipal de Almada$/, kind: 'heritage', area: true },
  { name: 'Fonte da Pipa', match: /^Fonte da Pipa$/, kind: 'heritage' },
  { name: 'Chafariz de Cacilhas', match: /^Chafariz de Cacilhas$/, kind: 'heritage' },
  { name: 'Núcleo Medieval Moderno', match: /^Núcleo Medieval Moderno$/, kind: 'museum' },
  { name: 'Miradouro Luís de Queirós', match: /^Miradouro Luís de Queirós$/, kind: 'viewpoint' },
  { name: 'Jardim Botânico', match: /^Jardim Botânico$/, kind: 'park' },
  { name: 'Pórtico da Lisnave', match: /^Pórtico da Lisnave$/, kind: 'landmark' }
];

const PLACE_QUERY = (tile) => {
  const b = tile.join(',');
  return `[out:json][timeout:120];(nwr["tourism"~"^(attraction|museum|viewpoint|gallery)$"](${b});nwr["historic"](${b});nwr["amenity"~"^(ferry_terminal|marketplace|place_of_worship|theatre|arts_centre|townhall|library)$"](${b});nwr["leisure"~"^(park|garden)$"]["name"](${b});nwr["wikidata"]["name"](${b});nwr["wikipedia"]["name"](${b}););out center tags;`;
};

const PLACE_AMENITIES = ['ferry_terminal', 'marketplace', 'place_of_worship', 'theatre', 'arts_centre', 'townhall', 'library'];

function isPlaceLike(tags) {
  if (tags.place || tags.boundary || tags.railway || tags.route || tags.landuse || tags.office || tags.shop) return false;
  return !!(tags.tourism || tags.historic || tags.man_made || tags.building || ['park', 'garden'].includes(tags.leisure) || PLACE_AMENITIES.includes(tags.amenity));
}

function kindOf(tags) {
  if (tags.tourism === 'viewpoint') return 'viewpoint';
  if (tags.tourism === 'museum' || tags.tourism === 'gallery') return 'museum';
  if (tags.amenity === 'ferry_terminal') return 'ferry';
  if (tags.amenity === 'marketplace') return 'market';
  if (tags.amenity === 'place_of_worship') return 'church';
  if (tags.amenity === 'theatre' || tags.amenity === 'arts_centre') return 'theatre';
  if (tags.leisure === 'park' || tags.leisure === 'garden') return 'park';
  if (tags.historic) return 'heritage';
  return 'landmark';
}

export function rankPlaces(places) {
  return places
    .slice()
    .sort((a, b) => b.sitelinks - a.sitelinks || (b.curated ? 1 : 0) - (a.curated ? 1 : 0) || a.name.localeCompare(b.name, 'pt'))
    .map((place, i) => ({ ...place, rank: i + 1 }));
}

async function wikidata(params) {
  const url = `${WIKIDATA_API}?${new URLSearchParams({ format: 'json', origin: '*', ...params })}`;
  const key = crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
  const file = path.join(CACHE_DIR, `${key}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  for (let attempt = 1; attempt <= 8; attempt++) {
    await new Promise((r) => setTimeout(r, REQUEST_GAP_MS));
    const res = await fetch(url, { headers: { 'User-Agent': 'slop-almada-bake/1.0 (game data bake)' } });
    if (res.ok) {
      const text = await res.text();
      fs.writeFileSync(file, text);
      return JSON.parse(text);
    }
    const retryAfter = Number(res.headers.get('retry-after')) || attempt * 3;
    await new Promise((r) => setTimeout(r, retryAfter * 1000));
  }
  throw new Error(`Wikidata request failed: ${url}`);
}

async function entitiesById(ids) {
  const entities = {};
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const data = await wikidata({ action: 'wbgetentities', ids: chunk.join('|'), props: 'sitelinks|claims' });
    Object.assign(entities, data.entities);
  }
  return entities;
}

const wikiSitelinks = (entity) => Object.keys(entity?.sitelinks || {}).filter((k) => /wiki$/.test(k) && !/^(commons|species|meta|wikidata|mediawiki|wikimedia|simple)/.test(k)).length;

const metres = (a, b) => {
  const dLat = (a.lat - b.lat) * 111320, dLon = (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
};

function coordinateOf(entity) {
  const value = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
  return value ? { lat: value.latitude, lon: value.longitude } : null;
}

async function findByTitle(title, center) {
  const found = await wikidata({ action: 'wbsearchentities', search: title, language: 'pt', type: 'item', limit: '5' });
  const candidates = (found.search || []).filter((s) => s.label === title).map((s) => s.id);
  if (!candidates.length) return null;
  const entities = await entitiesById(candidates);
  return candidates.find((id) => { const c = coordinateOf(entities[id]); return c && metres(c, center) < 1500; }) || null;
}

async function idFromWikipediaTag(tag) {
  const [lang, ...rest] = tag.split(':');
  const title = rest.join(':');
  const data = await wikidata({ action: 'wbgetentities', sites: `${lang}wiki`, titles: title, props: 'info' });
  return Object.keys(data.entities || {}).find((k) => /^Q\d+$/.test(k)) || null;
}

function centerOf(el) {
  return { lat: el.lat ?? el.center?.lat, lon: el.lon ?? el.center?.lon };
}

async function collect(osm, bbox) {
  const [south, west, north, east] = bbox;
  const inside = (c) => c.lat >= south && c.lat <= north && c.lon >= west && c.lon <= east;
  const named = osm.elements.filter((el) => el.tags?.name && inside(centerOf(el)));
  const byKey = new Map();
  const add = (el, extra = {}) => {
    const center = centerOf(el);
    const key = extra.wikidata || el.tags.wikidata || `${extra.name || el.tags.name}`;
    const existing = byKey.get(key);
    if (existing && !(extra.curated && !existing.curated)) return;
    byKey.set(key, { name: extra.name || el.tags.name.trim(), kind: extra.kind || kindOf(el.tags), ...center, tags: el.tags, wikidata: extra.wikidata || el.tags.wikidata || null, curated: !!extra.curated });
  };
  for (const el of named) if ((el.tags.wikidata || el.tags.wikipedia) && isPlaceLike(el.tags)) add(el);
  for (const landmark of LANDMARKS) {
    const matches = named.filter((el) => landmark.match.test(el.tags.name));
    const el = matches.find((m) => m.type === 'way' || m.type === 'relation') || matches[0];
    if (!el) { console.warn(`[places] landmark not found: ${landmark.name}`); continue; }
    add(el, { name: landmark.name, kind: landmark.kind, wikidata: landmark.wikidata || el.tags.wikidata, curated: true });
  }
  return [...byKey.values()];
}

export function dedupeByWikidata(candidates) {
  const seen = new Map();
  for (const c of candidates) {
    const key = c.wikidata || `name:${c.name}`;
    const existing = seen.get(key);
    if (!existing || (c.curated && !existing.curated)) seen.set(key, c);
  }
  return [...seen.values()];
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
  const text = await fetchTiled(opts.bbox, PLACE_QUERY, 'places');
  const digest = crypto.createHash('sha256').update(text).digest('hex');
  const gathered = await collect(JSON.parse(text), opts.bbox);

  for (const c of gathered) {
    if (!c.wikidata && c.tags.wikipedia) c.wikidata = await idFromWikipediaTag(c.tags.wikipedia);
    if (!c.wikidata && c.curated) c.wikidata = await findByTitle(c.name, c);
  }
  const candidates = dedupeByWikidata(gathered);
  const ids = [...new Set(candidates.map((c) => c.wikidata).filter(Boolean))];
  const entities = await entitiesById(ids);
  const places = rankPlaces(candidates.map((c) => {
    const [x, z] = frame.toWorld(c.lon, c.lat).map((v) => Math.round(v));
    return { name: c.name, kind: c.kind, x, z, wikidata: c.wikidata, sitelinks: c.wikidata ? wikiSitelinks(entities[c.wikidata]) : 0, curated: c.curated };
  })).slice(0, MAX_PLACES).map((p, i) => ({ name: p.name, kind: p.kind, x: p.x, z: p.z, sitelinks: p.sitelinks, rank: i + 1, top: i < TOP_COUNT, ...(p.wikidata ? { wikidata: p.wikidata } : {}) }));

  const lines = [
    '// Generated by tools/build-places.mjs; do not edit.',
    `// (c) OpenStreetMap contributors, ODbL 1.0: bbox ${opts.bbox.join(',')}, snapshot SHA-256 ${digest}; sitelink counts from Wikidata (CC0).`,
    `// ${places.length} places ranked by Wikipedia language count; [x, z] in metres.`,
    `export const PLACES = [\n${places.map((p) => `  ${JSON.stringify(p)}`).join(',\n')}\n];`
  ];
  fs.writeFileSync(path.join(ROOT, 'js', 'places-geodata.js'), `${lines.join('\n')}\n`);
  console.log(`[places] ${places.length} places written`);
  for (const p of places.slice(0, 40)) console.log(`${String(p.rank).padStart(3)} ${String(p.sitelinks).padStart(3)} ${p.name} ${p.wikidata || ''}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((e) => { console.error(`[places] ${e.message}`); process.exit(1); });
}
