#!/usr/bin/env node
// Writes js/terrain-geodata.js and js/terrain-geodata.bin.gz: a height grid in the world frame of tools/build-osm.mjs,
// resampled from the DGT LiDAR terrain model (MDT, 2 m, EPSG:3763 GeoTIFF tiles of 1 km, uncompressed Float32).
//   node tools/build-terrain.mjs --bbox south,west,north,east --origin lat,lon [--bearing deg] [--step metres] [--tiles dir]
// Elevation from the LiDAR terrain model (MDT) of mainland Portugal 2024-2025, (c) Direcao-Geral do Territorio, CC BY 4.0.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createFrame } from './build-osm.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_TILES = path.join(process.env.SLOP_ALMADA_CACHE || path.join(os.homedir(), '.cache', 'slop-almada'), 'dgt-mdt-2m');
const HEIGHT_UNIT = 0.1;
const WATER_HEIGHT = -1;
const WATER_MAX = 0.05;
const NODATA = -999;
const EXTENT_ALIGN = 8;
const TILE_SIZE = 1000;
const PIXEL = 2;
const TILE_PIXELS = TILE_SIZE / PIXEL;

function parse(argv) {
  const opts = { bearing: 0, step: 4, tilesDir: DEFAULT_TILES, outDir: path.join(ROOT, 'js') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bbox') opts.bbox = argv[++i].split(',').map(Number);
    else if (a === '--origin') opts.origin = argv[++i].split(',').map(Number);
    else if (a === '--bearing') opts.bearing = +argv[++i];
    else if (a === '--step') opts.step = +argv[++i];
    else if (a === '--tiles') opts.tilesDir = path.resolve(argv[++i]);
    else if (a === '--out-dir') opts.outDir = path.resolve(argv[++i]);
    else throw new Error(`Unknown option ${a}`);
  }
  if (!opts.bbox || opts.bbox.length !== 4 || !opts.origin) throw new Error('--bbox and --origin are required');
  return opts;
}

// ETRS89 / PT-TM06 (EPSG:3763): transverse Mercator on GRS80, Kruger series, no false origin
const GRS80_F = 1 / 298.257222101;
const TM06 = { lat0: 39.66825833333333, lon0: -8.133108333333333 };

export function toPortugalTm(lon, lat) {
  const n = GRS80_F / (2 - GRS80_F), e = Math.sqrt(GRS80_F * (2 - GRS80_F));
  const rectifying = (6378137 / (1 + n)) * (1 + n * n / 4 + n ** 4 / 64);
  const alpha = [n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16, 13 * n * n / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240];
  const eastNorth = (latDeg, lonDeg) => {
    const phi = (latDeg * Math.PI) / 180, dl = ((lonDeg - TM06.lon0) * Math.PI) / 180;
    const chi = Math.atan(Math.sinh(Math.asinh(Math.tan(phi)) - e * Math.atanh(e * Math.sin(phi))));
    const xi = Math.atan2(Math.sin(chi), Math.cos(chi) * Math.cos(dl));
    const eta = Math.atanh(Math.cos(chi) * Math.sin(dl));
    let xiSum = xi, etaSum = eta;
    alpha.forEach((a, j) => {
      const m = 2 * (j + 1);
      xiSum += a * Math.sin(m * xi) * Math.cosh(m * eta);
      etaSum += a * Math.cos(m * xi) * Math.sinh(m * eta);
    });
    return [rectifying * etaSum, rectifying * xiSum];
  };
  const [east, north] = eastNorth(lat, lon);
  return [east, north - eastNorth(TM06.lat0, TM06.lon0)[1]];
}

// Tile MDT-2m-XXXYYY-...: lower-left corner at E = (XXX - 200) km, N = (YYY - 301) km
function tileOrigin(name) {
  const [, xxx, yyy] = name.match(/MDT-2m-(\d{3})(\d{3})/);
  return { west: (+xxx - 200) * TILE_SIZE, south: (+yyy - 301) * TILE_SIZE };
}

// Strips of Float32 in a little-endian classic TIFF, no compression; returns rows of pixels, north row first
export function readTile(buffer) {
  if (buffer.toString('latin1', 0, 2) !== 'II' || buffer.readUInt16LE(2) !== 42) throw new Error('Not a little-endian TIFF');
  const ifd = buffer.readUInt32LE(4), count = buffer.readUInt16LE(ifd);
  const tags = new Map();
  for (let i = 0; i < count; i++) {
    const o = ifd + 2 + i * 12, type = buffer.readUInt16LE(o + 2), length = buffer.readUInt32LE(o + 4);
    const size = { 3: 2, 4: 4, 12: 8 }[type] ?? 1;
    const at = length * size > 4 ? buffer.readUInt32LE(o + 8) : o + 8;
    const read = (k) => (size === 2 ? buffer.readUInt16LE(at + k * 2) : size === 4 ? buffer.readUInt32LE(at + k * 4) : buffer.readDoubleLE(at + k * 8));
    tags.set(buffer.readUInt16LE(o), Array.from({ length }, (_, k) => read(k)));
  }
  const width = tags.get(256)[0], height = tags.get(257)[0];
  if (tags.get(259)[0] !== 1 || tags.get(258)[0] !== 32 || tags.get(339)[0] !== 3) throw new Error('Expected uncompressed Float32 pixels');
  if (width !== TILE_PIXELS || height !== TILE_PIXELS) throw new Error(`Expected ${TILE_PIXELS} x ${TILE_PIXELS} pixels, got ${width} x ${height}`);
  const pixels = new Float32Array(width * height);
  const rowsPerStrip = tags.get(278)[0];
  tags.get(273).forEach((offset, strip) => {
    const rows = Math.min(rowsPerStrip, height - strip * rowsPerStrip);
    for (let i = 0; i < rows * width; i++) pixels[strip * rowsPerStrip * width + i] = buffer.readFloatLE(offset + i * 4);
  });
  const [, , , tieX, tieY] = tags.get(33922), scale = tags.get(33550);
  return { pixels, west: tieX, north: tieY, pixel: scale[0] };
}

function loadMosaic(dir) {
  const names = fs.readdirSync(dir).filter((f) => /^MDT-2m-\d{6}-.*\.tif$/.test(f));
  if (!names.length) throw new Error(`No MDT-2m tiles in ${dir}`);
  const tiles = names.map((name) => ({ name, ...tileOrigin(name) }));
  const west = Math.min(...tiles.map((t) => t.west)), south = Math.min(...tiles.map((t) => t.south));
  const east = Math.max(...tiles.map((t) => t.west)) + TILE_SIZE, north = Math.max(...tiles.map((t) => t.south)) + TILE_SIZE;
  const width = (east - west) / PIXEL, height = (north - south) / PIXEL;
  const heights = new Float32Array(width * height).fill(NaN);
  for (const tile of tiles) {
    const data = readTile(fs.readFileSync(path.join(dir, tile.name)));
    if (data.west !== tile.west || data.north !== tile.south + TILE_SIZE || data.pixel !== PIXEL) throw new Error(`${tile.name} is not where its name says`);
    const col0 = (tile.west - west) / PIXEL, row0 = (north - data.north) / PIXEL;
    for (let r = 0; r < TILE_PIXELS; r++) {
      for (let c = 0; c < TILE_PIXELS; c++) {
        const v = data.pixels[r * TILE_PIXELS + c];
        heights[(row0 + r) * width + col0 + c] = v === NODATA ? NaN : v;
      }
    }
  }
  return { west, north, width, height, heights, tiles: tiles.length };
}

// Mean of the pixels under one grid cell; ground at or below the river level (and any missing tile) counts as Tagus
function sampleCell(mosaic, east, northing, step) {
  const half = step / 2;
  const c0 = Math.ceil((east - half - mosaic.west) / PIXEL - 0.5), c1 = Math.ceil((east + half - mosaic.west) / PIXEL - 0.5) - 1;
  const r0 = Math.ceil((mosaic.north - northing - half) / PIXEL - 0.5), r1 = Math.ceil((mosaic.north - northing + half) / PIXEL - 0.5) - 1;
  let land = 0, water = 0, sum = 0;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const v = r < 0 || c < 0 || r >= mosaic.height || c >= mosaic.width ? NaN : mosaic.heights[r * mosaic.width + c];
      if (Number.isNaN(v) || v <= WATER_MAX) water++;
      else { land++; sum += v; }
    }
  }
  return land > water ? sum / land : WATER_HEIGHT;
}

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
// Elevation from the LiDAR terrain model (MDT) of mainland Portugal 2024-2025, (c) Direcao-Geral do Territorio, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); resampled and quantised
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
  const minX = Math.floor(Math.min(...corners.map((c) => c[0])) / EXTENT_ALIGN) * EXTENT_ALIGN;
  const maxX = Math.ceil(Math.max(...corners.map((c) => c[0])) / EXTENT_ALIGN) * EXTENT_ALIGN;
  const minZ = Math.floor(Math.min(...corners.map((c) => c[1])) / EXTENT_ALIGN) * EXTENT_ALIGN;
  const maxZ = Math.ceil(Math.max(...corners.map((c) => c[1])) / EXTENT_ALIGN) * EXTENT_ALIGN;
  const cols = (maxX - minX) / opts.step + 1, rows = (maxZ - minZ) / opts.step + 1;

  const mosaic = loadMosaic(opts.tilesDir);
  console.log(`[terrain] ${mosaic.tiles} tiles, ${cols} x ${rows} heights every ${opts.step} m`);
  const heights = new Int32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [lon, lat] = frame.toLonLat(minX + c * opts.step, minZ + r * opts.step);
      const [e, n] = toPortugalTm(lon, lat);
      heights[r * cols + c] = Math.round(sampleCell(mosaic, e, n, opts.step) / HEIGHT_UNIT);
    }
  }

  const asset = zlib.gzipSync(packHeights(heights, cols, rows), { level: 9 });
  fs.mkdirSync(opts.outDir, { recursive: true });
  fs.writeFileSync(path.join(opts.outDir, 'terrain-geodata.bin.gz'), asset);
  const min = heights.reduce((a, b) => Math.min(a, b)) * HEIGHT_UNIT, max = heights.reduce((a, b) => Math.max(a, b)) * HEIGHT_UNIT;
  const source = { digest: crypto.createHash('sha256').update(Buffer.from(heights.buffer)).digest('hex') };
  fs.writeFileSync(path.join(opts.outDir, 'terrain-geodata.js'),
    terrainModule({ cols, rows, step: opts.step, minX, minZ, min: min.toFixed(1), max: max.toFixed(1), source }));
  console.log(`[terrain] ${min.toFixed(1)} to ${max.toFixed(1)} m, ${asset.length} bytes gzip; world x ${minX}..${maxX}, z ${minZ}..${maxZ}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((e) => { console.error(`[terrain] ${e.message}`); process.exit(1); });
}
