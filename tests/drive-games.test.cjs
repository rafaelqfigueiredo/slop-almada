const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

// The driving games: drift score, taxi jobs and time trials, fed a scripted car.

const { createDriveGames, taxiFare, formatTime } = loadModule(readFileSync(join(__dirname, '../js/drive-games.js'), 'utf8'));

const PLACES = [
  { name: 'Terminal Fluvial de Cacilhas', x: 0, z: 0 },
  { name: 'Castelo de Almada', x: 600, z: 0 },
  { name: 'Cristo Rei', x: 0, z: 900 },
  { name: 'Mercado Municipal de Almada', x: 300, z: 300 },
  { name: 'In the river', x: 5000, z: 5000 }
];

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), data };
}

function games({ storage = memoryStorage(), random = () => 0.5 } = {}) {
  const snap = (x, z) => (x > 4000 ? null : { x, z, heading: 0 });
  return { storage, g: createDriveGames({ places: PLACES, snap, storage, random }) };
}

const parked = (x, z) => ({ driving: true, x, z, speed: 0, slip: 0, grounded: true });

function driveTo(g, x, z) {
  g.update(0.1, { driving: true, x, z, speed: 0, slip: 0, grounded: true });
}

test('a held slide builds a drift combo that banks after a moment of grip and keeps the best', () => {
  const { g, storage } = games();
  for (let i = 0; i < 30; i++) g.update(1 / 30, { driving: true, x: 0, z: 0, speed: 12, slip: 3, grounded: true });
  const live = g.hud({ speed: 12 });
  assert.ok(live.drift.combo > 100 && !live.drift.banked, `one second of drifting scores ${live.drift.combo}`);
  for (let i = 0; i < 30; i++) g.update(1 / 30, { driving: true, x: 0, z: 0, speed: 12, slip: 0.2, grounded: true });
  const banked = g.hud({ speed: 12 });
  assert.equal(banked.drift.banked, true);
  assert.equal(banked.driftBest, banked.drift.combo);
  assert.ok(JSON.parse(storage.data.get('almada.drive.v1')).driftBest > 100, 'the best drift is saved');
});

test('a crash throws the drift combo away', () => {
  const { g } = games();
  for (let i = 0; i < 30; i++) g.update(1 / 30, { driving: true, x: 0, z: 0, speed: 12, slip: 3, grounded: true });
  g.crash(5);
  for (let i = 0; i < 30; i++) g.update(1 / 30, { driving: true, x: 0, z: 0, speed: 12, slip: 0, grounded: true });
  assert.equal(g.hud({ speed: 12 }).driftBest, 0);
});

test('places no lane reaches are left out of jobs and trials', () => {
  const { g } = games({ random: () => 0.999 });
  for (let i = 0; i < 5; i++) {
    g.startTaxi(0, 0);
    assert.notEqual(g.mission.pickup.name, 'In the river');
    assert.notEqual(g.mission.dropoff.name, 'In the river');
  }
  assert.deepEqual(JSON.parse(JSON.stringify(g.trials.map((t) => t.id))), ['ferry-castle', 'market-cristo']);
});

test('a taxi job: stop at the passenger, drive them to the drop-off in time and earn the fare', () => {
  const { g, storage } = games();
  assert.equal(g.startTaxi(0, 0), true);
  const { pickup, dropoff } = g.mission;
  assert.ok(Math.hypot(pickup.x, pickup.z) > 120, 'the passenger waits a drive away');
  assert.equal(g.hud(parked(0, 0)).mission.title, 'Pick up the passenger');

  // Rolling past does not pick them up; stopping beside the beacon does.
  g.update(0.1, { driving: true, x: pickup.x + 3, z: pickup.z, speed: 9, slip: 0, grounded: true });
  assert.equal(g.mission.stage, 'pickup');
  driveTo(g, pickup.x + 3, pickup.z);
  assert.equal(g.mission.stage, 'dropoff');
  const hud = g.hud(parked(pickup.x, pickup.z));
  assert.equal(hud.mission.target, dropoff);
  assert.match(hud.mission.clock, /^\d:\d\d\.\d$/);

  driveTo(g, dropoff.x, dropoff.z - 4);
  assert.equal(g.mission, null);
  const result = g.hud(parked(0, 0)).result;
  assert.match(result.title, /^Fare €\d+\.\d\d$/);
  const saved = JSON.parse(storage.data.get('almada.drive.v1'));
  assert.equal(saved.trips, 1);
  assert.ok(saved.earnings > 3);
});

test('the meter running out or leaving the car loses the job', () => {
  const { g } = games();
  g.startTaxi(0, 0);
  driveTo(g, g.mission.pickup.x, g.mission.pickup.z);
  for (let i = 0; i < 400 && g.mission; i++) g.update(1, parked(-50, -50));
  assert.equal(g.mission, null);
  assert.equal(g.hud(parked(0, 0)).result.title, 'Too slow!');

  g.startTaxi(0, 0);
  g.update(0.1, { driving: false, x: 0, z: 0, speed: 0, slip: 0, grounded: true });
  assert.equal(g.mission, null);
  assert.equal(g.hud(parked(0, 0)).result.title, 'Job lost');
});

test('crashes with a passenger aboard cut the tip, never the base fare', () => {
  const clean = taxiFare(800, 60, 120, 0);
  const bumped = taxiFare(800, 60, 120, 1);
  const wrecked = taxiFare(800, 60, 120, 20);
  assert.ok(bumped < clean);
  assert.equal(wrecked, Math.round((3.25 + 800 * 0.004) * 100) / 100);
});

test('a time trial starts its clock on the first move, finishes at the beacon and keeps the record', () => {
  const { g } = games();
  const start = g.startTrial('ferry-castle');
  assert.deepEqual([start.x, start.z], [0, 0]);
  for (let i = 0; i < 20; i++) g.update(0.1, parked(0, 0));
  assert.equal(g.hud(parked(0, 0)).mission.clock, '0:00.0', 'waiting on the line costs nothing');
  for (let i = 1; i <= 300; i++) {
    g.update(0.1, { driving: true, x: i * 2, z: 0, speed: 20, slip: 0, grounded: true });
    if (!g.mission) break;
  }
  assert.equal(g.mission, null);
  assert.match(g.hud(parked(0, 0)).result.title, /^New record! 0:29\.\d$/);
  assert.ok(Math.abs(g.trials[0].best - 29.5) < 0.2, `best ${g.trials[0].best}`);

  // A slower run keeps the record.
  g.startTrial('ferry-castle');
  for (let i = 1; i <= 600 && g.mission; i++) g.update(0.1, { driving: true, x: i, z: 0, speed: 10, slip: 0, grounded: true });
  assert.match(g.hud(parked(0, 0)).result.title, /^Finished in/);
  assert.ok(g.trials[0].best < 30);
});

test('scores survive a reload through storage', () => {
  const storage = memoryStorage();
  const first = games({ storage }).g;
  first.startTrial('ferry-castle');
  for (let i = 1; i <= 300 && first.mission; i++) first.update(0.1, { driving: true, x: i * 3, z: 0, speed: 30, slip: 0, grounded: true });
  const second = games({ storage }).g;
  assert.ok(second.trials[0].best > 0);
});

test('formatTime reads minutes, seconds and tenths', () => {
  assert.equal(formatTime(0), '0:00.0');
  assert.equal(formatTime(65.43), '1:05.4');
});

test('a time trial lines the car up along its lane, facing the finish', () => {
  const snap = (x, z) => ({ x, z, heading: Math.PI / 2 }); // lanes run toward +x
  const g = createDriveGames({ places: [{ name: 'Castelo de Almada', x: 0, z: 0 }, { name: 'Terminal Fluvial de Cacilhas', x: 600, z: 0 }], snap });
  const start = g.startTrial('ferry-castle'); // from the terminal (x 600) west to the castle (x 0)
  assert.ok(Math.abs(start.heading - Math.PI * 1.5) < 1e-9, `heading ${start.heading}`);
});
