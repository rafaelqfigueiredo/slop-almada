const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const rails = [{ bridge: false, points: [[0, 5], [100, 5]] }];
const { createTramCorridor } = loadModule(readFileSync(join(__dirname, '../js/tram-corridor.js'), 'utf8'), {
  filename: 'tram-corridor.js',
  imports: { './tram-geodata.js': { TRAM_RAILS: rails } }
});
const { carve } = createTramCorridor(rails);

test('a road without track keeps its full width', () => {
  const [full, none] = carve(50, 200, 1, 0, 0, 1, 4.5);
  assert.equal(JSON.stringify(full), JSON.stringify([-4.5, 4.5]));
  assert.equal(JSON.stringify(none), JSON.stringify([0, 0]));
});

test('a road running along a track loses the lane the rails occupy', () => {
  const [kept] = carve(50, 0, 1, 0, 0, 1, 4.5);
  assert.ok(kept[0] === -4.5 && kept[1] < 3);
  assert.ok(kept[1] > 2.2);
});

test('a road crossing the track at right angles is left whole', () => {
  const [full] = carve(50, 0, 0, 1, -1, 0, 4.5);
  assert.equal(JSON.stringify(full), JSON.stringify([-4.5, 4.5]));
});

test('slivers narrower than a lane are dropped', () => {
  const lanes = carve(50, 5, 1, 0, 0, 1, 3.5);
  assert.equal(JSON.stringify(lanes), JSON.stringify([[0, 0], [0, 0]]));
});
