#!/usr/bin/env node
// Writes js/city-geodata.js from OpenStreetMap, in the same world frame as tools/build-osm.mjs: the
// details that put real facts on the streets. Addresses, street names, one-way streets and speed
// limits, bus stops, ferry routes, traffic signals and crossings, opening hours, building levels and
// names, schools and hospitals, recycling points, paved and cobbled streets, car parks, artworks,
// memorials and historic markers, sports pitches, playgrounds, drinking fountains and esplanadas
// (cafes, restaurants and bars with outdoor seating).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';
import { fetchTiled } from './overpass-tiles.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const QUERY = (tile) => {
  const b = tile.join(',');
  return `[out:json][timeout:180];(` +
    `nwr["addr:housenumber"](${b});` +
    `way["highway"]["name"](${b});way["highway"]["oneway"](${b});way["highway"]["maxspeed"](${b});` +
    `way["highway"]["surface"~"^(sett|cobblestone|paving_stones|unhewn_cobblestone)$"](${b});` +
    `node["highway"~"^(bus_stop|traffic_signals|crossing)$"](${b});node["public_transport"="platform"]["bus"="yes"](${b});` +
    `way["route"="ferry"](${b});` +
    `nwr["opening_hours"]["name"](${b});` +
    `way["building"]["building:levels"](${b});way["building"]["name"](${b});` +
    `nwr["amenity"~"^(school|university|college|kindergarten|hospital|clinic|recycling|parking|drinking_water)$"](${b});` +
    `nwr["tourism"="artwork"](${b});nwr["historic"~"^(memorial|monument|statue|wayside_cross|milestone|boundary_stone)$"](${b});` +
    `nwr["leisure"~"^(pitch|playground)$"](${b});` +
    `nwr["outdoor_seating"="yes"](${b});` +
    `);out geom;`;
};

const round = (v) => Math.round(v * 2) / 2;
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

function centreOf(el) {
  if (el.lat != null) return [el.lon, el.lat];
  const pts = el.geometry || el.members?.flatMap((m) => m.geometry || []) || [];
  if (!pts.length) return el.center ? [el.center.lon, el.center.lat] : null;
  return [pts.reduce((s, p) => s + p.lon, 0) / pts.length, pts.reduce((s, p) => s + p.lat, 0) / pts.length];
}

export function extractCityData(osm, toWorld, [south, west, north, east]) {
  const inside = ([lon, lat]) => lat >= south && lat <= north && lon >= west && lon <= east;
  const xz = (lonlat) => toWorld(...lonlat).map(round);
  const line = (el) => (el.geometry || []).map((p) => xz([p.lon, p.lat]));
  const ring = (el) => {
    const pts = line(el);
    if (pts.length >= 4 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) return pts.slice(0, -1);
    return null;
  };
  const out = {
    addresses: [], streetNames: [], oneways: [], maxspeeds: [], setts: [], busStops: [], ferries: [], signals: [], crossings: [],
    openingHours: [], esplanadas: [], levels: [], namedBuildings: [], institutions: [], recycling: [], parking: [], artworks: [], pitches: [], playgrounds: [], drinkingWater: []
  };
  const seen = new Set();
  for (const el of osm.elements) {
    const t = el.tags || {};
    const c = centreOf(el);
    if (!c || !inside(c)) continue;
    const [x, z] = xz(c);
    const once = (kind) => { const k = `${kind}|${el.type}|${el.id}`; if (seen.has(k)) return false; seen.add(k); return true; };
    if (t['addr:housenumber'] && once('addr')) out.addresses.push([x, z, clean(t['addr:housenumber']).slice(0, 8), clean(t['addr:street'])]);
    if (t.highway && el.type === 'way') {
      const pts = line(el);
      if (t.name && once('name')) out.streetNames.push({ name: clean(t.name), points: pts });
      if ((t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1') && once('oneway')) out.oneways.push({ dir: t.oneway === '-1' ? -1 : 1, points: pts });
      const speed = parseInt(t.maxspeed, 10);
      if (Number.isFinite(speed) && once('speed')) out.maxspeeds.push({ kmh: speed, points: pts });
      if (/^(sett|cobblestone|paving_stones|unhewn_cobblestone)$/.test(t.surface || '') && once('sett')) out.setts.push({ surface: t.surface, points: pts });
    }
    if (el.type === 'node' && (t.highway === 'bus_stop' || (t.public_transport === 'platform' && t.bus === 'yes')) && once('bus')) out.busStops.push([x, z, clean(t.name)]);
    if (el.type === 'node' && t.highway === 'traffic_signals' && once('signal')) out.signals.push([x, z]);
    if (el.type === 'node' && t.highway === 'crossing' && once('crossing')) out.crossings.push([x, z, t.crossing || '']);
    if (t.route === 'ferry' && el.type === 'way' && once('ferry')) out.ferries.push({ name: clean(t.name), points: line(el) });
    if (t.outdoor_seating === 'yes' && once('esplanada')) out.esplanadas.push([x, z, clean(t.name), t.amenity || '']);
    if (t.opening_hours && t.name && once('hours')) out.openingHours.push([x, z, clean(t.name), clean(t.opening_hours).slice(0, 120)]);
    if (t.building && el.type === 'way') {
      const levels = parseInt(t['building:levels'], 10);
      if (Number.isFinite(levels) && levels > 0 && levels < 40 && once('levels')) out.levels.push([x, z, levels]);
      if (t.name && once('bname')) out.namedBuildings.push([x, z, clean(t.name), t.amenity || t.building || '']);
    }
    const amenity = t.amenity || '';
    if (/^(school|university|college|kindergarten|hospital|clinic)$/.test(amenity) && t.name && once('inst')) out.institutions.push([x, z, clean(t.name), amenity]);
    if (amenity === 'recycling' && once('recycling')) out.recycling.push([x, z, t.recycling_type || '']);
    if (amenity === 'parking' && once('parking')) {
      const r = ring(el);
      if (r && (!t.parking || t.parking === 'surface')) out.parking.push({ name: clean(t.name), points: r });
    }
    if (amenity === 'drinking_water' && el.type === 'node' && once('water')) out.drinkingWater.push([x, z]);
    if ((t.tourism === 'artwork' || /^(memorial|monument|statue|wayside_cross|milestone|boundary_stone)$/.test(t.historic || '')) && once('art')) {
      out.artworks.push([x, z, clean(t.name), t.artwork_type || t.memorial || t.historic || 'artwork']);
    }
    if (t.leisure === 'pitch' && once('pitch')) { const r = ring(el); if (r) out.pitches.push({ sport: t.sport || '', surface: t.surface || '', points: r }); }
    if (t.leisure === 'playground' && once('play')) { const r = ring(el); out.playgrounds.push(r ? { points: r } : { points: [[x, z]] }); }
  }
  return out;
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
  // The ferries run north over the river past the world's edge: fetch a taller box.
  const [s, w, n, e] = opts.bbox;
  const text = await fetchTiled([s, w, n + 0.02, e], QUERY, 'city');
  const digest = crypto.createHash('sha256').update(text).digest('hex');
  const data = extractCityData(JSON.parse(text), frame.toWorld, [s, w, n + 0.02, e]);
  // Only the ferries may reach past the playable box.
  const inBox = ([x, z]) => { const [lon, lat] = frame.toLonLat(x, z); return lat >= s && lat <= n && lon >= w && lon <= e; };
  for (const [key, list] of Object.entries(data)) {
    if (key === 'ferries') continue;
    data[key] = list.filter((item) => inBox(Array.isArray(item) ? item : item.points[0]));
  }
  const summary = Object.entries(data).map(([k, v]) => `${v.length} ${k}`).join(', ');
  const lines = [
    '// Generated by tools/build-city-data.mjs; do not edit.',
    `// (c) OpenStreetMap contributors, ODbL 1.0: bbox ${opts.bbox.join(',')}, snapshot SHA-256 ${digest}`,
    `// ${summary}; x, z in metres.`,
    `export const CITY = ${JSON.stringify(data)};`,
    ''
  ];
  fs.writeFileSync(path.join(ROOT, 'js', 'city-geodata.js'), lines.join('\n'));
  console.log(`[city] ${summary}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
