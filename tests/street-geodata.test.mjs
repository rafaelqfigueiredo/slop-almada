import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { extractStreets, extractPavedAreas, pavingFor, packStreets, streetModule, PAVING } from '../tools/build-osm-streets.mjs';

const toWorld = (lon, lat) => [lon * 1000, lat * 1000];
const way = (tags, coordinates) => ({ type: 'way', id: 1, tags, geometry: coordinates.map(([lon, lat]) => ({ lon, lat })) });
const ring = (tags, size = 0.02) => way(tags, [[0, 0], [size, 0], [size, size], [0, size], [0, 0]]);

test('the bake flags steps, pedestrian streets and calcada streets', () => {
  const streets = extractStreets({ elements: [
    way({ highway: 'steps' }, [[0, 0], [0.01, 0]]),
    way({ highway: 'pedestrian' }, [[0, 0], [0.01, 0]]),
    way({ highway: 'footway' }, [[0, 0], [0.01, 0]]),
    way({ highway: 'residential' }, [[0, 0], [0.01, 0]])
  ] }, toWorld);
  assert.deepEqual(streets.map((s) => [s.pedestrian, s.steps, s.calcada]), [
    [true, true, false], [true, false, true], [true, false, false], [false, false, false]
  ]);
  assert.equal(streets[0].width, 2);
});

test('paving follows the kind of place', () => {
  assert.equal(pavingFor({ man_made: 'pier' }, 100), PAVING.waves);
  assert.equal(pavingFor({ place: 'square' }, 100), PAVING.mosaic);
  assert.equal(pavingFor({ highway: 'pedestrian', area: 'yes' }, 2000), PAVING.mosaic);
  assert.equal(pavingFor({ highway: 'pedestrian', area: 'yes' }, 100), PAVING.setts);
  assert.equal(pavingFor({ highway: 'pedestrian', area: 'yes' }, 2000, true), PAVING.waves);
  assert.equal(pavingFor({ place: 'square' }, 2000, true), PAVING.waves);
  assert.equal(pavingFor({ 'area:highway': 'traffic_island' }, 10), null);
  assert.equal(pavingFor({ highway: 'service', area: 'yes' }, 100, true), null);
});

test('only closed rings become paved areas and ones by the coast become waves', () => {
  const coast = way({ natural: 'coastline' }, [[0.021, 0], [0.021, 0.02]]);
  const areas = extractPavedAreas({ elements: [
    ring({ highway: 'pedestrian', area: 'yes' }),
    way({ highway: 'pedestrian', area: 'yes' }, [[0, 0], [1, 1]]),
    ring({ highway: 'pedestrian', area: 'yes' }, 0.0001),
    coast
  ] }, toWorld);
  assert.equal(areas.length, 2);
  assert.equal(areas[0].paving, PAVING.waves);
  assert.equal(areas[0].points.length, 4);
});

test('packed streets and paved areas read back through the generated module', async () => {
  const streets = [
    { pedestrian: true, steps: true, calcada: false, width: 2, points: [[1, 2], [3.5, -4]] },
    { pedestrian: true, steps: false, calcada: true, width: 5, points: [[0, 0], [10, 10]] },
    { pedestrian: false, steps: false, calcada: false, width: 6, points: [[-5, 5], [7, 7.5]] }
  ];
  const areas = [{ paving: PAVING.waves, points: [[0, 0], [4, 0], [4, 4]] }, { paving: PAVING.mosaic, points: [[9, 9], [12, 9], [12, 12], [9, 12]] }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streets-'));
  fs.writeFileSync(path.join(dir, 'street-geodata.bin.gz'), (await import('node:zlib')).gzipSync(packStreets(streets, areas)));
  const source = streetModule(streets.length, areas.length, 'test').replace('import.meta.url', JSON.stringify('https://example.test/js/street-geodata.js'));
  const loaded = await new vm.Script(`(async () => { ${source.replace('export const STREETS', 'const STREETS').replace('export const PAVED_AREAS', 'const PAVED_AREAS')}\nreturn { STREETS, PAVED_AREAS }; })()`)
    .runInNewContext({ URL, Response, DecompressionStream, fetch: async (url) => new Response(fs.readFileSync(path.join(dir, path.basename(url.pathname)))) });
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.STREETS)), streets);
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.PAVED_AREAS)), areas);
});
