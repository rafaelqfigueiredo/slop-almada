// Reader for the DGT LiDAR GeoTIFF tiles (EPSG:3763, 1 km, 2 m, uncompressed Float32) shared by the terrain and
// surface bakes. Data (c) Direcao-Geral do Territorio, CC BY 4.0.
import fs from 'node:fs';
import path from 'node:path';

export const NODATA = -999;
export const TILE_SIZE = 1000;
export const PIXEL = 2;
export const TILE_PIXELS = TILE_SIZE / PIXEL;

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

// Tile <prefix>-XXXYYY-...: lower-left corner at E = (XXX - 200) km, N = (YYY - 301) km
function tileOrigin(name, prefix) {
  const [, xxx, yyy] = name.match(new RegExp(`${prefix}-(\\d{3})(\\d{3})`));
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

// Every <prefix>-2m tile in `dir` as one grid; missing pixels and NODATA are NaN
export function loadMosaic(dir, prefix) {
  const names = fs.readdirSync(dir).filter((f) => new RegExp(`^${prefix}-\\d{6}-.*\\.tif$`).test(f)).sort();
  if (!names.length) throw new Error(`No ${prefix} tiles in ${dir}`);
  const tiles = names.map((name) => ({ name, ...tileOrigin(name, prefix) }));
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
  return { west, north, width, height, heights, tiles: tiles.length, names };
}

// The pixel whose 2 m cell covers (east, north), or NaN outside the mosaic
export function valueAt(mosaic, east, north) {
  const c = Math.floor((east - mosaic.west) / PIXEL), r = Math.floor((mosaic.north - north) / PIXEL);
  return r < 0 || c < 0 || r >= mosaic.height || c >= mosaic.width ? NaN : mosaic.heights[r * mosaic.width + c];
}
