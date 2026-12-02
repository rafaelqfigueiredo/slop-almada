const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const sky = loadModule(readFileSync(join(__dirname, '../js/sky-model.js'), 'utf8'), { filename: 'sky-model.js' });
const parameters = loadModule(readFileSync(join(__dirname, '../js/sky-params.js'), 'utf8'), { filename: 'sky-params.js', globals: { URLSearchParams } });

test('the sun at midsummer over Almada peaks near 75 degrees due south around solar noon', () => {
  const noon = sky.solarPosition(13.6);
  assert.ok(Math.abs(noon.elevation - 74.8) < 0.6);
  assert.ok(Math.abs(noon.bearing - 180) < 2);
});

test('the sun rises in the north-east and sets in the north-west', () => {
  const morning = sky.solarPosition(6.9);
  const evening = sky.solarPosition(20.25);
  assert.ok(morning.elevation > 0 && morning.bearing > 45 && morning.bearing < 90);
  assert.ok(evening.elevation > 0 && evening.bearing > 270 && evening.bearing < 315);
  assert.ok(sky.solarPosition(23).elevation < -15);
});

test('the full moon sits opposite the sun', () => {
  const sun = sky.solarPosition(23);
  const moon = sky.moonPosition(23);
  assert.ok(Math.abs(moon.elevation + sun.elevation) < 1e-9);
  assert.ok(Math.abs(((moon.bearing - sun.bearing + 360) % 360) - 180) < 1e-9);
});

test('a time between keyframes finds its neighbours, wrapping through midnight', () => {
  const keyframes = [{ id: 'night', hour: 3.5 }, { id: 'noon', hour: 13.5 }, { id: 'late', hour: 23 }];
  const midway = sky.timelineSegment(keyframes, 8.5);
  assert.equal(midway.from.id, 'night');
  assert.equal(midway.to.id, 'noon');
  assert.ok(Math.abs(midway.t - 0.5) < 1e-9);
  const wrapped = sky.timelineSegment(keyframes, 1);
  assert.equal(wrapped.from.id, 'late');
  assert.equal(wrapped.to.id, 'night');
  assert.ok(Math.abs(wrapped.t - 2 / 4.5) < 1e-9);
  assert.equal(sky.nearestKeyframe(keyframes, 12).id, 'noon');
});

test('the night factor is 0 in daylight and 1 once the sun is well below the horizon', () => {
  assert.equal(sky.nightFactorForSun(40), 0);
  assert.equal(sky.nightFactorForSun(-20), 1);
  const dusk = sky.nightFactorForSun(-3);
  assert.ok(dusk > 0.2 && dusk < 0.8);
});

test('the sky parameters read a preset or a clock time, a weather, a day length and a place', () => {
  const named = parameters.parseSkyParams('?time=golden&weather=rain');
  assert.equal(named.presetId, 'golden');
  assert.equal(named.weather, 'rain');
  const clock = parameters.parseSkyParams('?time=18:30&cycle=12&at=500,-470,3.14');
  assert.equal(clock.presetId, null);
  assert.equal(clock.hour, 18.5);
  assert.equal(clock.cycleMinutes, 12);
  assert.deepEqual({ ...clock.at }, { x: 500, z: -470, heading: 3.14 });
  const nothing = parameters.parseSkyParams('?time=banana&weather=snow');
  assert.equal(nothing.presetId, null);
  assert.equal(nothing.hour, null);
  assert.equal(nothing.weather, null);
});
