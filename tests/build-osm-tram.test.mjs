import assert from 'node:assert/strict';
import test from 'node:test';
import { clipToWorld, buildGraph, orientDoubleTracks, planRoutes, extractTram } from '../tools/build-osm-tram.mjs';

const rail = (points, extra = {}) => ({ service: '', oneway: false, bridge: false, points, ...extra });

test('a track leaving the world is cut at its edge', () => {
  const [run] = clipToWorld([[0, 0], [100, 0], [5000, 0]]);
  assert.equal(run.length, 3);
  assert.ok(run[2][0] > 1100 && run[2][0] < 1224);
});

test('a track that is wholly outside is dropped', () => {
  assert.deepEqual(clipToWorld([[9000, 0], [9100, 0]]), []);
});

test('two one-way ways in the same direction beside each other are turned into a double track', () => {
  const a = rail([[0, 0], [100, 0]], { oneway: true });
  const b = rail([[0, 4], [100, 4]], { oneway: true });
  orientDoubleTracks([a, b]);
  assert.deepEqual(b.points, [[100, 4], [0, 4]]);
  assert.deepEqual(a.points, [[0, 0], [100, 0]]);
});

test('routes run out along one track and back along the other', () => {
  const out = rail([[0, -20], [0, 100], [-300, 100]], { oneway: true });
  const back = rail([[-300, 110], [10, 110], [10, -20]], { oneway: true });
  const joint = rail([[0, -20], [10, -20]]);
  const { out: outward, back: homeward } = planRoutes(buildGraph([out, back, joint]), [5, -3]);
  assert.deepEqual(outward[0].slice(0, 2), [0, -20]);
  assert.deepEqual(outward[outward.length - 1].slice(0, 2), [-300, 100]);
  assert.deepEqual(homeward[0].slice(0, 2), [-300, 110]);
  assert.deepEqual(homeward[homeward.length - 1].slice(0, 2), outward[0].slice(0, 2));
});

test('the bridge flag follows the route points', () => {
  const out = rail([[0, -20], [0, 100], [-300, 100]], { bridge: true, oneway: true });
  const back = rail([[-300, 110], [10, 110], [10, -20]], { oneway: true });
  const joint = rail([[0, -20], [10, -20]]);
  const { out: outward, back: homeward } = planRoutes(buildGraph([out, back, joint]), [5, -3]);
  assert.deepEqual(outward.map((p) => p[2]), [1, 1, 1]);
  assert.ok(homeward.every((p) => p[2] === 0));
});

test('stops come from named stations inside the world and carry their platforms', () => {
  const frame = { toWorld: (lon, lat) => [lon, lat] };
  const osm = { elements: [
    { type: 'way', id: 1, tags: { railway: 'light_rail', oneway: 'yes' }, geometry: [{ lon: 0, lat: -20 }, { lon: 0, lat: 100 }, { lon: -300, lat: 100 }] },
    { type: 'way', id: 2, tags: { railway: 'light_rail', oneway: 'yes' }, geometry: [{ lon: -300, lat: 110 }, { lon: 10, lat: 110 }, { lon: 10, lat: -20 }] },
    { type: 'way', id: 3, tags: { railway: 'light_rail' }, geometry: [{ lon: 0, lat: -20 }, { lon: 10, lat: -20 }] },
    { type: 'node', id: 4, lon: 5, lat: 0, tags: { railway: 'station', light_rail: 'yes', name: 'Cacilhas' } },
    { type: 'node', id: 5, lon: 50000, lat: 0, tags: { railway: 'station', light_rail: 'yes', name: 'Far away' } },
    { type: 'way', id: 6, tags: { railway: 'platform', light_rail: 'yes', name: 'Cacilhas' }, geometry: [{ lon: 3, lat: 0 }, { lon: 7, lat: 0 }] }
  ] };
  const { stops, rails } = extractTram(osm, frame.toWorld);
  assert.deepEqual(stops.map((s) => s.name), ['Cacilhas']);
  assert.equal(stops[0].platforms.length, 1);
  assert.equal(rails.length, 3);
});
