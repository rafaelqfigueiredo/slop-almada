import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const OVERPASS = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter', 'https://z.overpass-api.de/api/interpreter'];
const CACHE_DIR = process.env.SLOP_ALMADA_CACHE || path.join(os.homedir(), '.cache', 'slop-almada');
const TILE_KM = 1.5;

export function splitBbox([south, west, north, east], tileKm = TILE_KM) {
  const midLat = (south + north) / 2;
  const rows = Math.max(1, Math.ceil(((north - south) * 111.32) / tileKm));
  const cols = Math.max(1, Math.ceil(((east - west) * 111.32 * Math.cos((midLat * Math.PI) / 180)) / tileKm));
  const tiles = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      tiles.push([
        south + ((north - south) * r) / rows, west + ((east - west) * c) / cols,
        south + ((north - south) * (r + 1)) / rows, west + ((east - west) * (c + 1)) / cols
      ].map((v) => Math.round(v * 1e6) / 1e6));
    }
  }
  return tiles;
}

async function download(query, label) {
  for (let attempt = 1; attempt <= 10; attempt++) {
    for (const endpoint of OVERPASS) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'slop-city-builder/1.0 (three.js city sim)' },
          body: new URLSearchParams({ data: query })
        });
        const text = await res.text();
        if (res.ok) {
          const data = JSON.parse(text);
          if (Array.isArray(data.elements) && !data.remark) return text;
          console.warn(`[osm] ${label} ${endpoint}: ${data.remark || 'unexpected response'}`);
        } else {
          console.warn(`[osm] ${label} ${endpoint}: HTTP ${res.status}`);
        }
      } catch (e) {
        console.warn(`[osm] ${label} ${endpoint}: ${e.message}`);
      }
    }
    await new Promise((r) => setTimeout(r, Math.min(attempt * 5000, 45000)));
  }
  throw new Error('Overpass download failed on every endpoint.');
}

// Fetches `queryFor(tileBbox)` for each ~1.5 km tile of the bbox, caches every raw response under the user cache
// directory so reruns are offline, and returns one Overpass response with elements deduplicated by type and id.
export async function fetchTiled(bbox, queryFor, kind) {
  fs.mkdirSync(path.join(CACHE_DIR, 'overpass'), { recursive: true });
  const seen = new Set();
  const elements = [];
  const tiles = splitBbox(bbox);
  for (const [index, tile] of tiles.entries()) {
    const query = queryFor(tile);
    const key = crypto.createHash('sha256').update(query).digest('hex').slice(0, 16);
    const file = path.join(CACHE_DIR, 'overpass', `${kind}-${key}.json`);
    let text;
    if (fs.existsSync(file)) {
      text = fs.readFileSync(file, 'utf8');
      console.log(`[osm] tile ${index + 1}/${tiles.length} from cache`);
    } else {
      console.log(`[osm] tile ${index + 1}/${tiles.length} ${tile.join(',')} from Overpass...`);
      text = await download(query, kind);
      fs.writeFileSync(file, text);
    }
    for (const element of JSON.parse(text).elements) {
      const id = `${element.type}/${element.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      elements.push(element);
    }
  }
  return JSON.stringify({ elements });
}
