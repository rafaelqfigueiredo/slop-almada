// Things to do behind the wheel: a drift score, taxi jobs and time trials between Almada's
// popular places. Pure state with no scene or DOM: main.js feeds it the driven car every frame,
// draws what hud() returns and places the beacon at hud().mission.target.
//
// - Drift: sliding sideways (the car's slip) at speed builds a combo; it banks into the score
//   after a moment of grip, and a crash throws it away.
// - Taxi: drive to a waiting passenger and stop beside the beacon, then take them to their
//   destination before the meter runs out. Crashes cut the tip.
// - Time trial: a fixed route from one place to another. The clock starts when the car first
//   moves and stops when it reaches the finish; the best time per route is kept.

const DRIFT_MIN_SLIP = 1.6;
const DRIFT_MIN_SPEED = 6;
const DRIFT_GRACE = 0.7; // Seconds of grip before a combo banks.
const DRIFT_RATE = 4; // Points per (m/s of slip x m/s of speed) per second.

const ARRIVE_RADIUS = 9;
const STOP_SPEED = 2.5;
const FINISH_RADIUS = 11;
const TAXI_MIN_PICKUP = 120;
const TAXI_MIN_TRIP = 300;
const TAXI_MAX_TRIP = 1300;
const TAXI_PACE = 6; // m/s over the straight-line distance: the time a fair trip allows.
const TAXI_SLACK = 25; // Extra seconds on every trip for corners and hills.
const CRASH_PENALTY = 4; // Fare lost per crash, in euros.
const RESULT_SECONDS = 6;

const TRIALS = [
  { id: 'ferry-castle', name: 'Ferry to the castle', from: 'Terminal Fluvial de Cacilhas', to: 'Castelo de Almada' },
  { id: 'market-cristo', name: 'Run to Cristo Rei', from: 'Mercado Municipal de Almada', to: 'Cristo Rei' },
  { id: 'town-hall-romeira', name: 'Down to Cova da Piedade', from: 'Câmara Municipal de Almada', to: 'Mercado da Romeira' },
  { id: 'lisnave-lighthouse', name: 'Shipyard to the lighthouse', from: 'Pórtico da Lisnave', to: 'Farol de Cacilhas' }
];

const STORAGE_KEY = 'almada.drive.v1';

function createDriveGames({ places, snap, storage = null, random = Math.random }) {
  // Every place a car can reach, moved onto the nearest drivable lane.
  const stops = [];
  for (const place of places) {
    const at = snap(place.x, place.z);
    if (at) stops.push({ name: place.name, x: at.x, z: at.z, heading: at.heading ?? 0 });
  }
  const stopByName = new Map(stops.map((stop) => [stop.name, stop]));
  const trials = TRIALS.filter((t) => stopByName.has(t.from) && stopByName.has(t.to)).map((t) => ({
    ...t, start: stopByName.get(t.from), finish: stopByName.get(t.to)
  }));

  const saved = load();
  const drift = { combo: 0, grace: 0, last: 0, lastTimer: 0 };
  let mission = null; // { kind: 'taxi' | 'trial', ... }
  let result = null; // { title, detail, timer }

  function load() {
    try {
      const data = JSON.parse(storage?.getItem(STORAGE_KEY) || '{}');
      return { driftBest: data.driftBest || 0, earnings: data.earnings || 0, trips: data.trips || 0, bests: data.bests || {} };
    } catch {
      return { driftBest: 0, earnings: 0, trips: 0, bests: {} };
    }
  }

  function save() {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // Private browsing or a full quota: scores just do not persist.
    }
  }

  function finish(title, detail) {
    mission = null;
    result = { title, detail, timer: RESULT_SECONDS };
  }

  function pick(filter) {
    const options = stops.filter(filter);
    return options.length ? options[Math.floor(random() * options.length)] : null;
  }

  function startTaxi(x, z) {
    const pickup = pick((s) => Math.hypot(s.x - x, s.z - z) > TAXI_MIN_PICKUP) || pick(() => true);
    if (!pickup) return false;
    const dropoff = pick((s) => {
      const d = Math.hypot(s.x - pickup.x, s.z - pickup.z);
      return s !== pickup && d > TAXI_MIN_TRIP && d < TAXI_MAX_TRIP;
    }) || pick((s) => s !== pickup);
    if (!dropoff) return false;
    mission = { kind: 'taxi', stage: 'pickup', pickup, dropoff, timeLeft: 0, allowed: 0, crashes: 0 };
    result = null;
    return true;
  }

  function startTrial(id) {
    const trial = trials.find((t) => t.id === id);
    if (!trial) return null;
    mission = { kind: 'trial', trial, started: false, time: 0 };
    result = null;
    // Line up along the lane, facing whichever way is nearer the finish.
    const { start, finish: end } = trial;
    const toFinish = Math.atan2(end.x - start.x, end.z - start.z);
    const along = Math.cos(toFinish - start.heading) >= 0;
    return { x: start.x, z: start.z, heading: along ? start.heading : start.heading + Math.PI };
  }

  function cancel() {
    if (!mission) return;
    finish(mission.kind === 'taxi' ? 'Job cancelled' : 'Trial abandoned', '');
  }

  // A crash ends the drift combo and costs the taxi tip.
  function crash(severity) {
    if (severity < 1.5) return;
    drift.combo = 0;
    drift.grace = 0;
    if (mission?.kind === 'taxi' && mission.stage === 'dropoff') mission.crashes++;
  }

  // car: { driving, x, z, speed, slip, grounded } once per frame.
  function update(dt, car) {
    if (result && (result.timer -= dt) <= 0) result = null;
    if (drift.lastTimer > 0) drift.lastTimer -= dt;

    if (!car.driving) {
      drift.combo = 0;
      if (mission) finish(mission.kind === 'taxi' ? 'Job lost' : 'Trial abandoned', 'You left the car');
      return;
    }

    const speed = Math.abs(car.speed);
    if (car.grounded && car.slip > DRIFT_MIN_SLIP && speed > DRIFT_MIN_SPEED) {
      drift.combo += car.slip * speed * DRIFT_RATE * dt;
      drift.grace = DRIFT_GRACE;
    } else if (drift.combo > 0 && (drift.grace -= dt) <= 0) {
      drift.last = Math.round(drift.combo);
      drift.lastTimer = 2.5;
      if (drift.last > saved.driftBest) {
        saved.driftBest = drift.last;
        save();
      }
      drift.combo = 0;
    }

    if (mission?.kind === 'taxi') updateTaxi(dt, car, speed);
    else if (mission?.kind === 'trial') updateTrial(dt, car, speed);
  }

  function updateTaxi(dt, car, speed) {
    const m = mission;
    if (m.stage === 'pickup') {
      if (Math.hypot(car.x - m.pickup.x, car.z - m.pickup.z) < ARRIVE_RADIUS && speed < STOP_SPEED) {
        m.stage = 'dropoff';
        m.allowed = Math.round(Math.hypot(m.dropoff.x - m.pickup.x, m.dropoff.z - m.pickup.z) / TAXI_PACE + TAXI_SLACK);
        m.timeLeft = m.allowed;
      }
      return;
    }
    m.timeLeft -= dt;
    if (m.timeLeft <= 0) {
      finish('Too slow!', 'Your passenger got out and walked');
      return;
    }
    if (Math.hypot(car.x - m.dropoff.x, car.z - m.dropoff.z) < ARRIVE_RADIUS && speed < STOP_SPEED) {
      const fare = taxiFare(Math.hypot(m.dropoff.x - m.pickup.x, m.dropoff.z - m.pickup.z), m.timeLeft, m.allowed, m.crashes);
      saved.earnings += fare;
      saved.trips++;
      save();
      const bumps = m.crashes ? `, ${m.crashes} bump${m.crashes > 1 ? 's' : ''}` : '';
      finish(`Fare €${fare.toFixed(2)}`, `${m.dropoff.name}${bumps} · €${saved.earnings.toFixed(2)} earned in ${saved.trips} trip${saved.trips > 1 ? 's' : ''}`);
    }
  }

  function updateTrial(dt, car, speed) {
    const m = mission;
    if (!m.started) {
      if (speed < 0.5) return;
      m.started = true;
    }
    m.time += dt;
    if (Math.hypot(car.x - m.trial.finish.x, car.z - m.trial.finish.z) < FINISH_RADIUS) {
      const best = saved.bests[m.trial.id];
      const record = !best || m.time < best;
      if (record) {
        saved.bests[m.trial.id] = m.time;
        save();
      }
      finish(record ? `New record! ${formatTime(m.time)}` : `Finished in ${formatTime(m.time)}`,
        record ? (best ? `${(best - m.time).toFixed(2)} s faster than before` : m.trial.name) : `Best ${formatTime(best)}`);
    }
  }

  // What the HUD shows; target is where the beacon stands.
  function hud(car) {
    const out = {
      speedKmh: Math.round(Math.abs(car.speed) * 3.6),
      drift: drift.combo > 0 ? { combo: Math.round(drift.combo), banked: false }
        : drift.lastTimer > 0 ? { combo: drift.last, banked: true } : null,
      driftBest: saved.driftBest,
      mission: null,
      result
    };
    if (mission?.kind === 'taxi') {
      const target = mission.stage === 'pickup' ? mission.pickup : mission.dropoff;
      out.mission = {
        kind: 'taxi',
        title: mission.stage === 'pickup' ? 'Pick up the passenger' : `Take them to ${target.name}`,
        detail: mission.stage === 'pickup' ? `Waiting at ${target.name}` : 'Stop at the beacon',
        clock: mission.stage === 'dropoff' ? formatTime(Math.max(0, mission.timeLeft)) : null,
        urgent: mission.stage === 'dropoff' && mission.timeLeft < 15,
        target,
        distance: Math.round(Math.hypot(target.x - car.x, target.z - car.z))
      };
    } else if (mission?.kind === 'trial') {
      const { trial } = mission;
      const best = saved.bests[trial.id];
      out.mission = {
        kind: 'trial',
        title: trial.name,
        detail: mission.started ? `To ${trial.to}` : 'Go! The clock starts when you move',
        clock: formatTime(mission.time),
        best: best ? formatTime(best) : null,
        urgent: false,
        target: trial.finish,
        distance: Math.round(Math.hypot(trial.finish.x - car.x, trial.finish.z - car.z))
      };
    }
    return out;
  }

  return {
    update, hud, crash, startTaxi, startTrial, cancel,
    get mission() { return mission; },
    get trials() { return trials.map((t) => ({ id: t.id, name: t.name, from: t.from, to: t.to, best: saved.bests[t.id] ?? null })); },
    get stats() { return { ...saved, bests: { ...saved.bests } }; }
  };
}

function taxiFare(distance, timeLeft, allowed, crashes) {
  const base = 3.25 + distance * 0.004;
  const tip = Math.max(0, base * 0.6 * (timeLeft / allowed) - crashes * CRASH_PENALTY);
  return Math.round((base + tip) * 100) / 100;
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

export { createDriveGames, taxiFare, formatTime, TRIALS };
