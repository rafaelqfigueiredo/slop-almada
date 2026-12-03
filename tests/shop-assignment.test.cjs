const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const SHOPS = [
  { x: 6, z: 5, name: 'Pastelaria São João' },
  { x: 33, z: 5, name: 'Ourivesaria Conceição' },
  { x: 20, z: 12, name: 'Farmácia Almeida' },
  { x: 60, z: 5, name: 'Loja de Outro Prédio' }
];

const shopNames = loadModule(readFileSync(join(__dirname, '../js/shop-names.js'), 'utf8'), {
  imports: { './shop-geodata.js': { SHOPS: SHOPS.map((s) => [s.x, s.z, s.name]) } }
});
const collision = loadModule(readFileSync(join(__dirname, '../js/building-collision.js'), 'utf8'));
const foundations = loadModule(readFileSync(join(__dirname, '../js/building-foundations.js'), 'utf8'));
const family = loadModule(readFileSync(join(__dirname, '../js/building-family.js'), 'utf8'), {
  imports: { './random.js': loadModule(readFileSync(join(__dirname, '../js/random.js'), 'utf8')) }
});
const details = loadModule(readFileSync(join(__dirname, '../js/building-details.js'), 'utf8'), {
  imports: { './building-family.js': family, './building-collision.js': collision, './terrain.js': { groundHeight: () => 0 }, './building-foundations.js': foundations, './shop-names.js': shopNames }
});
const { assignShopNames } = loadModule(readFileSync(join(__dirname, '../js/shop-assignment.js'), 'utf8'), {
  imports: { './building-collision.js': collision, './building-details.js': details, './shop-names.js': shopNames, './opening-hours.js': { hoursFor: () => null, setSlotHours() {} } }
});

const ring = (points) => points.map(([x, z]) => ({ x, z }));
const building = (x0, z0, x1, z1) => ({
  cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, minX: x0, maxX: x1, minZ: z0, maxZ: z1, height: 12,
  polygons: [{ outer: ring([[x0, z0], [x1, z0], [x1, z1], [x0, z1]]), holes: [] }]
});
const nameOf = (pick) => shopNames.shopNameAtRow(Math.floor(pick * shopNames.TOTAL_ROWS)).name;

test('real shops inside a building go to its storefronts, one name each, nearest first', () => {
  const picks = assignShopNames(building(0, 0, 40, 14));
  assert.ok(picks);
  const names = [...picks.values()].map(nameOf).sort();
  assert.deepEqual(names, ['Farmácia Almeida', 'Ourivesaria Conceição', 'Pastelaria São João']);
  const near = details.shopAt(4, 0).shop;
  assert.equal(nameOf(picks.get(near)), 'Pastelaria São João');
});

test('shops of another building and buildings without shops stay generic', () => {
  const picks = assignShopNames(building(0, 0, 40, 14));
  assert.ok(![...picks.values()].map(nameOf).includes('Loja de Outro Prédio'));
  assert.equal(assignShopNames(building(200, 200, 230, 214)), null);
});

test('a wall covered by a neighbouring building does not take a name', () => {
  const b = building(0, 0, 40, 14);
  const wall = { height: 12, polygons: [{ outer: ring([[0, -10], [40, -10], [40, 0], [0, 0]]), holes: [] }] };
  const open = assignShopNames(b), blocked = assignShopNames(b, [wall]);
  const southWall = [4, 12, 20, 28, 36].map((x) => details.shopAt(x, 0).shop);
  assert.ok(southWall.some((key) => open.has(key)), 'the open wall takes names');
  assert.ok(southWall.every((key) => !blocked.has(key)), 'the covered wall takes none');
  assert.equal(blocked.size, open.size, 'the names move to the other walls');
});
