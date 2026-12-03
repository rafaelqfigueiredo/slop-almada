const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { lisbonHour, weatherFromIpma, windFromClass, fetchLiveWeather } = loadModule(readFileSync(join(__dirname, '../js/live-sky.js'), 'utf8'), { filename: 'live-sky.js' });

test('the Lisbon clock keeps summer time', () => {
  assert.equal(lisbonHour(new Date('2026-01-15T12:30:00Z')), 12.5);
  assert.equal(lisbonHour(new Date('2026-07-15T12:30:00Z')), 13.5);
});

test('IPMA weather types map onto the four skies', () => {
  assert.equal(weatherFromIpma(1), 'clear');
  assert.equal(weatherFromIpma(3), 'partly');
  assert.equal(weatherFromIpma(17), 'overcast');
  assert.equal(weatherFromIpma(10), 'rain');
  assert.equal(weatherFromIpma(19), 'rain');
  assert.equal(weatherFromIpma(0), null);
  assert.ok(windFromClass(4) > windFromClass(1));
});

test("today's forecast, picked by the Lisbon date; nothing when the service fails", async () => {
  const body = { data: [
    { forecastDate: '2026-12-03', idWeatherType: 2, classWindSpeed: 1, tMin: '7.1', tMax: '15.3' },
    { forecastDate: '2026-12-04', idWeatherType: 9, classWindSpeed: 3, tMin: '9', tMax: '14' }
  ] };
  const ok = async () => ({ ok: true, json: async () => body });
  const live = await fetchLiveWeather(ok, new Date('2026-12-04T10:00:00Z'));
  assert.equal(live.weather, 'rain');
  assert.equal(live.wind, 0.8);
  assert.equal(await fetchLiveWeather(async () => ({ ok: false })), null);
  assert.equal(await fetchLiveWeather(async () => { throw new Error('offline'); }), null);
});
