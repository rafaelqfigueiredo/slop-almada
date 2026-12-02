#!/usr/bin/env node
// Writes js/terrain-geodata.js and js/terrain-geodata.bin.gz: a height grid in the world frame of tools/build-osm.mjs,
// sampled from AWS Terrain Tiles (Terrarium encoding, zoom 15).
//   node tools/build-terrain.mjs --bbox south,west,north,east --origin lat,lon [--bearing deg] [--step metres] [--zoom 15]
// Elevation: Mapzen Terrain Tiles on AWS (https://registry.opendata.aws/terrain-tiles/), built from SRTM, NASADEM, national
// datasets and others, see https://github.com/tilezen/joerd/blob/master/docs/attribution.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE_DIR = path.join(process.env.SLOP_ALMADA_CACHE || path.join(os.homedir(), '.cache', 'slop-almada'), 'terrarium');
const TILE_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const HEIGHT_UNIT = 0.1;

function parse(argv) {
  const opts = { bearing: 0, step: 8, zoom: 15, outDir: path.join(ROOT, 'js') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bbox') opts.bbox = argv[++i].split(',').map(Number);
    else if (a === '--origin') opts.origin = argv[++i].split(',').map(Number);
    else if (a === '--bearing') opts.bearing = +argv[++i];
    else if (a === '--step') opts.step = +argv[++i];
    else if (a === '--zoom') opts.zoom = +argv[++i];
    else if (a === '--out-dir') opts.outDir = path.resolve(argv[++i]);
    else throw new Error(`Unknown option ${a}`);
  }
  if (!opts.bbox || opts.bbox.length !== 4 || !opts.origin) throw new Error('--bbox and --origin are required');
  return opts;
}

export function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG');
  let width = 0, height = 0, channels = 0;
  const idat = [];
  for (let offset = 8; offset < buffer.length;) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      const depth = body[8], colour = body[9], interlace = body[12];
      if (depth !== 8 || interlace !== 0 || (colour !== 2 && colour !== 6)) throw new Error('Unsupported PNG layout');
      channels = colour === 2 ? 3 : 4;
    } else if (type === 'IDAT') idat.push(body);
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? pixels[dst + i - channels] : 0;
      const up = y ? pixels[dst - stride + i] : 0;
      const upLeft = y && i >= channels ? pixels[dst - stride + i - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      pixels[dst + i] = (raw[src + i] + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}

async function loadTile(z, x, y) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, `${z}-${x}-${y}.png`);
  if (!fs.existsSync(file)) {
    const res = await fetch(TILE_URL(z, x, y));
    if (!res.ok) throw new Error(`Terrain tile ${z}/${x}/${y}: HTTP ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const { width, height, channels, pixels } = decodePng(fs.readFileSync(file));
  const metres = new Float32Array(width * height);
  for (let i = 0; i < metres.length; i++) {
    metres[i] = pixels[i * channels] * 256 + pixels[i * channels + 1] + pixels[i * channels + 2] / 256 - 32768;
  }
  return { size: width, metres };
}

const mercator = (lon, lat, z) => {
  const n = 2 ** z * 256, s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};

// Heights are stored as integers (HEIGHT_UNIT metres), each predicted from its west, north and north-west neighbours
export function packHeights(heights, cols, rows) {
  const out = [];
  const uint = (v) => { while (v > 127) { out.push((v & 127) | 128); v >>>= 7; } out.push(v); };
  const at = (r, c) => (r < 0 || c < 0 ? 0 : heights[r * cols + c]);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const predicted = r && c ? at(r - 1, c) + at(r, c - 1) - at(r - 1, c - 1) : r ? at(r - 1, c) : at(r, c - 1);
      const delta = heights[r * cols + c] - predicted;
      uint(delta >= 0 ? delta * 2 : -delta * 2 - 1);
    }
  }
  return Buffer.from(out);
}

function terrainModule({ cols, rows, step, minX, minZ, min, max, source }) {
  return `// Generated by tools/build-terrain.mjs; do not edit.
// Elevation: Mapzen Terrain Tiles on AWS (Terrarium, zoom ${source.zoom}), built from SRTM, NASADEM and national datasets; ${source.attribution}
// ${cols} x ${rows} heights every ${step} m from x ${minX}, z ${minZ}; ${min} to ${max} m; heights in ${HEIGHT_UNIT} m units, SHA-256 ${source.digest}
const response = await fetch(new URL('./terrain-geodata.bin.gz', import.meta.url));
if (!response.ok) throw new Error(\`Terrain data request failed: \${response.status}\`);
// Servers that send .gz files as Content-Encoding: gzip hand over bytes the browser has already inflated
const body = new Uint8Array(await response.arrayBuffer());
const data = body[0] === 0x1f && body[1] === 0x8b
  ? new Uint8Array(await new Response(new Response(body).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  : body;

const COLS = ${cols}, ROWS = ${rows};
const invalidData = () => new Error('Invalid terrain data.');
const heights = new Float32Array(COLS * ROWS);
const units = new Int32Array(COLS * ROWS);
let cursor = 0;
const at = (r, c) => (r < 0 || c < 0 ? 0 : units[r * COLS + c]);
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    let value = 0, shift = 0, byte;
    do {
      if (cursor >= data.length || shift >= 28) throw invalidData();
      byte = data[cursor++];
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    const predicted = r && c ? at(r - 1, c) + at(r, c - 1) - at(r - 1, c - 1) : r ? at(r - 1, c) : at(r, c - 1);
    units[r * COLS + c] = predicted + ((value >>> 1) ^ -(value & 1));
    heights[r * COLS + c] = units[r * COLS + c] * ${HEIGHT_UNIT};
  }
}
if (cursor !== data.length) throw invalidData();

export const TERRAIN_GRID = { cols: COLS, rows: ROWS, step: ${step}, minX: ${minX}, minZ: ${minZ}, heights };
`;
}

async function main() {
  const opts = parse(process.argv.slice(2));
  const frame = createFrame({ lat: opts.origin[0], lon: opts.origin[1], bearing: opts.bearing });
  const [south, west, north, east] = opts.bbox;
  const corners = [[west, south], [west, north], [east, south], [east, north]].map(([lon, lat]) => frame.toWorld(lon, lat));
  const minX = Math.floor(Math.min(...corners.map((c) => c[0])) / opts.step) * opts.step;
  const maxX = Math.ceil(Math.max(...corners.map((c) => c[0])) / opts.step) * opts.step;
  const minZ = Math.floor(Math.min(...corners.map((c) => c[1])) / opts.step) * opts.step;
  const maxZ = Math.ceil(Math.max(...corners.map((c) => c[1])) / opts.step) * opts.step;
  const cols = (maxX - minX) / opts.step + 1, rows = (maxZ - minZ) / opts.step + 1;

  const positions = [];
  const needed = new Set();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [lon, lat] = frame.toLonLat(minX + c * opts.step, minZ + r * opts.step);
      const [px, py] = mercator(lon, lat, opts.zoom);
      const x0 = Math.floor(px - 0.5), y0 = Math.floor(py - 0.5);
      positions.push([x0, y0, px - 0.5 - x0, py - 0.5 - y0]);
      for (const dx of [0, 1]) for (const dy of [0, 1]) needed.add(`${Math.floor((x0 + dx) / 256)}/${Math.floor((y0 + dy) / 256)}`);
    }
  }
  console.log(`[terrain] ${cols} x ${rows} heights every ${opts.step} m from ${needed.size} tiles`);
  const tiles = new Map();
  for (const key of needed) {
    const [tx, ty] = key.split('/').map(Number);
    tiles.set(key, await loadTile(opts.zoom, tx, ty));
  }
  const texel = (x, y) => {
    const tx = Math.floor(x / 256), ty = Math.floor(y / 256);
    return tiles.get(`${tx}/${ty}`).metres[(y - ty * 256) * 256 + (x - tx * 256)];
  };

  const heights = new Int32Array(cols * rows);
  positions.forEach(([x0, y0, fx, fy], i) => {
    const value = texel(x0, y0) * (1 - fx) * (1 - fy) + texel(x0 + 1, y0) * fx * (1 - fy)
      + texel(x0, y0 + 1) * (1 - fx) * fy + texel(x0 + 1, y0 + 1) * fx * fy;
    heights[i] = Math.round(value / HEIGHT_UNIT);
  });

  const asset = zlib.gzipSync(packHeights(heights, cols, rows), { level: 9 });
  fs.mkdirSync(opts.outDir, { recursive: true });
  fs.writeFileSync(path.join(opts.outDir, 'terrain-geodata.bin.gz'), asset);
  const min = heights.reduce((a, b) => Math.min(a, b)) * HEIGHT_UNIT, max = heights.reduce((a, b) => Math.max(a, b)) * HEIGHT_UNIT;
  const source = {
    zoom: opts.zoom, digest: crypto.createHash('sha256').update(Buffer.from(heights.buffer)).digest('hex'),
    attribution: 'see https://github.com/tilezen/joerd/blob/master/docs/attribution.md'
  };
  fs.writeFileSync(path.join(opts.outDir, 'terrain-geodata.js'),
    terrainModule({ cols, rows, step: opts.step, minX, minZ, min: min.toFixed(1), max: max.toFixed(1), source }));
  console.log(`[terrain] ${min.toFixed(1)} to ${max.toFixed(1)} m, ${asset.length} bytes gzip; world x ${minX}..${maxX}, z ${minZ}..${maxZ}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((e) => { console.error(`[terrain] ${e.message}`); process.exit(1); });
}
