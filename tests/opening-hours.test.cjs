const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { parseOpeningHours, hoursFor, setSlotHours, slotHoursCode } = loadModule(readFileSync(join(__dirname, '../js/opening-hours.js'), 'utf8'), {
  filename: 'opening-hours.js',
  imports: { './city-geodata.js': { CITY: { openingHours: [[10, 10, 'Pastelaria Gomes', 'Mo-Sa 07:00-20:00; Su off']] } } }
});
const hours = (mask) => [...Array(24).keys()].filter((h) => mask & (1 << h));
const MON = 1, SAT = 6, SUN = 0;

test('weekday spans, split days and days off', () => {
  assert.deepEqual(hours(parseOpeningHours('Mo-Fr 09:00-13:00,15:00-19:00', MON)), [9, 10, 11, 12, 15, 16, 17, 18]);
  assert.equal(parseOpeningHours('Mo-Fr 09:00-19:00; Sa 09:00-13:00', SUN), 0, 'a day not mentioned is a day closed');
  assert.deepEqual(hours(parseOpeningHours('Mo-Fr 09:00-19:00; Sa 09:00-13:00', SAT)), [9, 10, 11, 12]);
  assert.equal(parseOpeningHours('Mo-Sa 08:00-20:00; Su off', SUN), 0);
});

test('24/7, spans past midnight, wrapping day ranges, public holidays ignored', () => {
  assert.equal(parseOpeningHours('24/7', MON), 0xffffff);
  assert.deepEqual(hours(parseOpeningHours('Mo-Su 20:00-02:00', MON)), [0, 1, 20, 21, 22, 23]);
  assert.deepEqual(hours(parseOpeningHours('Fr-Mo 10:00-12:00; PH off', SUN)), [10, 11]);
  assert.deepEqual(hours(parseOpeningHours('10:00-12:00', SUN)), [10, 11], 'no days: every day');
});

test('forms it does not understand are unknown, not guessed', () => {
  assert.equal(parseOpeningHours('sunrise-sunset', MON), null);
  assert.equal(parseOpeningHours('Mo-Fr 09:00-19:00 "by appointment"', MON), null);
  assert.equal(parseOpeningHours('', MON), null);
});

test('a shop finds its hours by name and place; slots carry them as a negative code', () => {
  assert.deepEqual(hours(hoursFor('Pastelaria Gomes', 12, 8, MON)), [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(hoursFor('Pastelaria Gomes', 300, 8, MON), null, 'same name, far away');
  assert.equal(hoursFor('Outra', 10, 10, MON), null);
  setSlotHours('1,2', 0);
  assert.equal(slotHoursCode('1,2'), -1);
  assert.equal(slotHoursCode('9,9'), null);
});
