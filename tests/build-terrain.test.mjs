import assert from 'node:assert/strict';
import test from 'node:test';
import { toPortugalTm, readTile, packHeights } from '../tools/build-terrain.mjs';

function tiffOf(width, height, west, north, valueAt) {
  const rowsPerStrip = 4, strips = Math.ceil(height / rowsPerStrip);
  const entries = [[256, 3, 1, width], [257, 3, 1, height], [258, 3, 1, 32], [259, 3, 1, 1], [273, 4, strips, 0], [278, 3, 1, rowsPerStrip], [339, 3, 1, 3], [33550, 12, 3, 0], [33922, 12, 6, 0]];
  const ifdSize = 2 + entries.length * 12 + 4;
  const stripTable = 8 + ifdSize, scaleAt = stripTable + strips * 4, tieAt = scaleAt + 24, dataAt = tieAt + 48;
  const buffer = Buffer.alloc(dataAt + width * height * 4);
  buffer.write('II', 0, 'latin1'); buffer.writeUInt16LE(42, 2); buffer.writeUInt32LE(8, 4); buffer.writeUInt16LE(entries.length, 8);
  entries.forEach(([tag, type, count, value], i) => {
    const o = 10 + i * 12;
    buffer.writeUInt16LE(tag, o); buffer.writeUInt16LE(type, o + 2); buffer.writeUInt32LE(count, o + 4);
    if (tag === 273) buffer.writeUInt32LE(stripTable, o + 8);
    else if (tag === 33550) buffer.writeUInt32LE(scaleAt, o + 8);
    else if (tag === 33922) buffer.writeUInt32LE(tieAt, o + 8);
    else if (type === 3) buffer.writeUInt16LE(value, o + 8);
    else buffer.writeUInt32LE(value, o + 8);
  });
  for (let s = 0; s < strips; s++) buffer.writeUInt32LE(dataAt + s * rowsPerStrip * width * 4, stripTable + s * 4);
  [2, 2, 0].forEach((v, i) => buffer.writeDoubleLE(v, scaleAt + i * 8));
  [0, 0, 0, west, north, 0].forEach((v, i) => buffer.writeDoubleLE(v, tieAt + i * 8));
  for (let i = 0; i < width * height; i++) buffer.writeFloatLE(valueAt(i % width, Math.floor(i / width)), dataAt + i * 4);
  return buffer;
}

test('the PT-TM06 projection puts Almada Velha where the tile grid says it is', () => {
  const [east, north] = toPortugalTm(-9.1535, 38.6836);
  assert.ok(Math.abs(east - -88786.2) < 0.5, east);
  assert.ok(Math.abs(north - -108821.5) < 0.5, north);
});

test('the tile reader returns pixels north row first with the corner of the tile', () => {
  const tile = readTile(tiffOf(500, 500, -89000, -108000, (x, y) => y * 1000 + x));
  assert.equal(tile.west, -89000);
  assert.equal(tile.north, -108000);
  assert.equal(tile.pixel, 2);
  assert.equal(tile.pixels[0], 0);
  assert.equal(tile.pixels[499], 499);
  assert.equal(tile.pixels[499 * 500 + 3], 499003);
});

test('the tile reader refuses compressed or oddly sized tiles', () => {
  assert.throws(() => readTile(tiffOf(10, 10, 0, 0, () => 0)), /pixels/);
});

test('packed heights are a varint stream of prediction errors', () => {
  const packed = packHeights(Int32Array.from([5, 5, 5, 5]), 2, 2);
  assert.deepEqual([...packed], [10, 0, 0, 0]);
});
