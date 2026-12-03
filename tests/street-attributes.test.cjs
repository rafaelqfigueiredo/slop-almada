const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const { annotateStreets } = loadModule(readFileSync(join(__dirname, '../js/street-attributes.js'), 'utf8'), { filename: 'street-attributes.js' });

const street = (points) => ({ width: 7, points });

test('a street takes the name, one-way, limit and surface of the OSM way along it', () => {
  const streets = [street([[0, 0], [100, 0]]), street([[0, 50], [100, 50]])];
  const counts = annotateStreets(streets, {
    streetNames: [{ name: 'Rua Capitão Leitão', points: [[-5, 0.8], [120, 0.8]] }],
    oneways: [{ dir: 1, points: [[120, 0], [-5, 0]] }],
    maxspeeds: [{ kmh: 30, points: [[0, 1], [100, 1]] }],
    setts: [{ surface: 'sett', points: [[0, 0], [100, 0]] }]
  });
  assert.equal(streets[0].name, 'Rua Capitão Leitão');
  assert.equal(streets[0].oneway, -1, 'the OSM way runs against the street points');
  assert.equal(streets[0].maxspeed, 30);
  assert.equal(streets[0].sett, true);
  assert.equal(streets[1].name, undefined, 'a street 50 m away gets nothing');
  assert.equal(counts.name, 1);
});

test('a crossing way does not lend its attributes', () => {
  const streets = [street([[0, 0], [100, 0]])];
  annotateStreets(streets, { streetNames: [{ name: 'Travessa', points: [[50, -40], [50, 40]] }] });
  assert.equal(streets[0].name, undefined);
});
