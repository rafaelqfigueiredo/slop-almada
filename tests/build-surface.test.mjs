import assert from 'node:assert/strict';
import test from 'node:test';
import { surfaceGrid, lidarBuildingHeight, extractTreeCrowns } from '../tools/build-surface.mjs';
import { resolveHeight } from '../tools/build-osm.mjs';

// A flat 2 m grid of `cols` x `rows` cells at ground 10 m, with surface heights painted per cell
function gridOf(cols, rows, paint = () => 0, groundAt = () => 10) {
  const ground = new Float32Array(cols * rows), surface = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ground[r * cols + c] = groundAt(c, r);
      surface[r * cols + c] = ground[r * cols + c] + paint(c, r);
    }
  }
  return surfaceGrid({ minX: 0, minZ: 0, step: 2, cols, rows, ground, surface });
}

const square = (x0, z0, size) => [[[[x0, z0], [x0 + size, z0], [x0 + size, z0 + size], [x0, z0 + size]]]];

test('the building height is the eroded percentile above the lowest ground under the outline', () => {
  // A 20 x 20 m roof at 12 m, its eaves reaching a cell past the footprint: erosion keeps the interior cells
  const grid = gridOf(20, 20, (c, r) => (c >= 1 && c < 13 && r >= 1 && r < 13 ? 12 : 0));
  const flat = lidarBuildingHeight(grid, square(4, 4, 20));
  assert.equal(flat.height, 12);
  assert.equal(flat.cells, 100, '10 x 10 cell centres lie at least 1 m inside the 20 x 20 m outline');

  // On a slope the base is the lowest outline vertex, so the downhill facade stays buried, never floating
  const sloped = gridOf(20, 20, (c, r) => (c >= 2 && c < 12 && r >= 2 && r < 12 ? 22 - c : 0), (c) => c);
  const hill = lidarBuildingHeight(sloped, square(4, 4, 20));
  assert.ok(Math.abs(hill.height - 20.5) < 0.76, `roof plateau above the downhill corner: ${hill.height}`);
});

test('fewer than five clean cells yields no height', () => {
  const grid = gridOf(8, 8, () => 9);
  assert.equal(lidarBuildingHeight(grid, square(2, 2, 4)).height, null, 'a 4 x 4 m hut erodes to one cell');
  const hole = [[...square(2, 2, 10)[0], [[4, 4], [4, 10], [10, 10], [10, 4]]]];
  assert.ok(lidarBuildingHeight(grid, hole).cells < lidarBuildingHeight(grid, square(2, 2, 10)).cells, 'courtyards erode too');
});

test('vegetation spikes over the roof are masked out of the percentile', () => {
  // A 9 m roof with one 25 m canopy cell poking over it: the spike has 8 far lower neighbours
  const grid = gridOf(20, 20, (c, r) => (c >= 2 && c < 14 && r >= 2 && r < 14 ? (c === 7 && r === 7 ? 25 : 9) : 0));
  const { height } = lidarBuildingHeight(grid, square(4, 4, 24));
  assert.equal(height, 9);
});

test('the resolve rule prefers plausible LiDAR, keeps confirmed tags word for word and falls back to OSM', () => {
  assert.equal(resolveHeight(9.6, null, { cells: 40, height: 14.2 }), 14.2, 'LiDAR replaces the storey guess');
  assert.equal(resolveHeight(12, 12, { cells: 40, height: 13.1 }), 12, 'a tag within 3 m is the mapped truth');
  assert.equal(resolveHeight(103, 103, { cells: 40, height: 74.9 }), 74.9, 'a tag far from LiDAR loses');
  assert.equal(resolveHeight(190.5, 190.5, { cells: 40, height: 0.3 }), 190.5, 'under 2.5 m reads as new or demolished');
  assert.equal(resolveHeight(9.6, null, { cells: 3, height: 14.2 }), 9.6, 'too few clean cells');
  assert.equal(resolveHeight(9.6, null, { cells: 40, height: 150 }), 9.6, 'implausibly tall is noise');
  assert.equal(resolveHeight(9.6, null, { cells: 0, height: null }), 9.6);
});

test('crowns are local canopy maxima with the radius of the half-height contour', () => {
  // One round 8 m crown centred on cell (10, 10): height falls off with distance, gone past 4 m
  const crownPaint = (c, r) => Math.max(0, 8 - Math.hypot(c - 10, r - 10) * 2 * 1.8);
  const { crowns } = extractTreeCrowns(gridOf(21, 21, crownPaint));
  assert.equal(crowns.length, 1);
  const [crown] = crowns;
  assert.deepEqual([crown.x, crown.z], [21, 21]);
  assert.ok(crown.height > 6 && crown.height <= 8, `smoothing keeps most of the peak: ${crown.height}`);
  assert.ok(crown.radius > 1 && crown.radius < 4, `half-height within a couple of metres: ${crown.radius}`);
});

test('low canopy, excluded spots and the flat lawn yield no crowns', () => {
  assert.equal(extractTreeCrowns(gridOf(15, 15, () => 0)).crowns.length, 0, 'a lawn has no maxima');
  assert.equal(extractTreeCrowns(gridOf(15, 15, (c, r) => (c === 7 && r === 7 ? 2 : 0))).crowns.length, 0, 'a bush under 2.5 m is no tree');
  assert.equal(extractTreeCrowns(gridOf(15, 15, (c, r) => (c === 7 && r === 7 ? 9 : 0))).crowns.length, 0, 'smoothing suppresses a one-cell pole');
  const paint = (c, r) => Math.max(0, 9 - 3 * Math.hypot(c - 7, r - 7));
  assert.equal(extractTreeCrowns(gridOf(15, 15, paint)).crowns.length, 1);
  assert.equal(extractTreeCrowns(gridOf(15, 15, paint), { exclude: () => true }).crowns.length, 0, 'excluded spots are skipped');
});

test('touching crowns of one canopy blob separate at their two maxima', () => {
  const paint = (c, r) => Math.max(0, 10 - Math.hypot(c - 6, r - 8) * 2, 7 - Math.hypot(c - 12, r - 8) * 2);
  const { crowns, canopyAt } = extractTreeCrowns(gridOf(19, 17, paint));
  assert.equal(crowns.length, 2);
  assert.ok(crowns[0].height > crowns[1].height || crowns[0].x !== crowns[1].x);
  assert.ok(canopyAt(13, 17) > 2.5, 'the canopy field reads back under either crown');
  assert.equal(canopyAt(-5, -5), 0, 'outside the grid there is no canopy');
});
