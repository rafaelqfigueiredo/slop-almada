const DEFAULTS = { maxSpeed: 12, acceleration: 1.0, braking: 1.1, arrivalTolerance: 0.03 };
const EMERGENCY_FACTOR = 2.5;
const HAZARD_CLEARANCE = 2;

class TramRunner {
  constructor(routes, options = {}) {
    const { maxSpeed, acceleration, braking, arrivalTolerance } = { ...DEFAULTS, ...options };
    Object.assign(this, { maxSpeed, acceleration, braking, arrivalTolerance });
    this.routes = routes;
    this.route = options.route ?? 0;
    this.speed = 0;
    this.hazard = Infinity;
    this.arrivals = 0;
    if (options.departing) {
      this.stopIndex = 1;
      this.s = this.stops[0].s;
      this.state = 'running';
      this.timer = 0;
    } else {
      this.stopIndex = options.stopIndex ?? 0;
      this.s = this.stop.s;
      this.state = 'dwelling';
      this.timer = options.timer ?? this.stop.dwell;
    }
  }

  get stops() {
    return this.routes[this.route].stops;
  }

  get stop() {
    return this.stops[this.stopIndex];
  }

  get hidden() {
    return this.state === 'dwelling' && !!this.stop.hidden && this.timer < this.stop.dwell - (this.stop.visibleFor ?? 0);
  }

  get atTerminal() {
    return this.stopIndex === 0 || this.stopIndex === this.stops.length - 1;
  }

  update(dt) {
    if (this.state === 'dwelling') this.dwell(dt);
    else this.run(dt);
  }

  dwell(dt) {
    this.timer -= dt;
    if (this.timer > 0) return;
    if (this.stopIndex < this.stops.length - 1) {
      this.stopIndex++;
      this.state = 'running';
      return;
    }
    this.route = (this.route + 1) % this.routes.length;
    this.stopIndex = 0;
    this.s = this.stops[0].s;
    this.timer = this.stop.dwell;
  }

  run(dt) {
    const remaining = this.stop.s - this.s;
    const allowed = Math.sqrt(2 * this.braking * Math.max(0, remaining));
    const safe = Math.sqrt(2 * this.braking * EMERGENCY_FACTOR * Math.max(0, this.hazard - HAZARD_CLEARANCE));
    const target = Math.min(this.maxSpeed, allowed, safe);
    this.speed = this.speed < target
      ? Math.min(target, this.speed + this.acceleration * dt)
      : Math.max(target, this.speed - this.braking * EMERGENCY_FACTOR * dt);
    this.s = Math.min(this.stop.s, this.s + this.speed * dt);
    if (this.stop.s - this.s <= this.arrivalTolerance) this.arrive();
  }

  arrive() {
    this.s = this.stop.s;
    this.speed = 0;
    this.state = 'dwelling';
    this.timer = this.stop.dwell;
    this.arrivals++;
  }

  advance(seconds, step = 0.25) {
    for (let t = 0; t < seconds; t += step) this.update(Math.min(step, seconds - t));
  }
}

function cycleSeconds(routes, options = {}) {
  const runner = new TramRunner(routes, { ...options, route: 0, departing: true });
  const step = 0.25;
  let seconds = 0;
  let visitedLast = false;
  while (seconds < 24 * 3600) {
    runner.update(step);
    seconds += step;
    if (runner.route === routes.length - 1) visitedLast = true;
    if (visitedLast && runner.route === 0) return seconds + runner.stop.dwell;
  }
  return seconds;
}

export { TramRunner, cycleSeconds };
