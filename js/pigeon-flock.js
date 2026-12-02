import { mulberry32 } from './random.js';

const TAU = Math.PI * 2;
const IDLE = 'idle';
const FLYING = 'flying';
const SETTLING = 'settling';

const BASE_SCARE_RADIUS = 8;
const MAX_SCARE_RADIUS = 16;
const SCARE_PER_SPEED = 1.2;
const UNALARMING_SPEED = 2;
const CLOSE_SCARE_RADIUS = 4;
const SETTLE_TIME = 2.5;
const MAX_TARGET_TRIES = 6;
const LANDING_MARGIN = 1.2;
const PATH_MARGIN = 1.1;
const WALK_SPEED = 0.45;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const wrapAngle = (a) => a - Math.floor(a / TAU) * TAU;

const scareRadius = (speed) =>
  clamp(BASE_SCARE_RADIUS + Math.max(0, Math.abs(speed) - UNALARMING_SPEED) * SCARE_PER_SPEED, BASE_SCARE_RADIUS, MAX_SCARE_RADIUS);

function flightPosition(path, tt, out) {
  const t = tt - path.delay;
  if (t <= 0) { out.x = path.startX; out.z = path.startZ; out.h = 0; return; }
  if (t < path.orbitTime) {
    const u = t / path.orbitTime;
    const angle = path.angle0 + path.direction * path.sweep * u;
    const radius = lerp(path.startRadius, path.radius, smoothstep(u / 0.25));
    out.x = path.homeX + Math.cos(angle) * radius;
    out.z = path.homeZ + Math.sin(angle) * radius;
    out.h = path.cruise * smoothstep(t / 1.4) + Math.sin(t * 2.3 + path.angle0) * 0.25 * smoothstep(t / 1.4);
    return;
  }
  const u = clamp((t - path.orbitTime) / path.transitTime, 0, 1);
  out.x = lerp(path.exitX, path.landX, u);
  out.z = lerp(path.exitZ, path.landZ, u);
  out.h = path.cruise * (1 - smoothstep((u - 0.55) / 0.45));
}

const flightDuration = (path) => path.delay + path.orbitTime + path.transitTime;

const scratch = { x: 0, z: 0, h: 0 };
const scratchAhead = { x: 0, z: 0, h: 0 };

class PigeonFlock {
  constructor(site, { onScatter = () => {} } = {}) {
    this.homeX = site.x;
    this.homeZ = site.z;
    this.clearance = site.clearance;
    this.random = mulberry32(site.seed || 1);
    this.onScatter = onScatter;
    this.phase = IDLE;
    this.timer = 0;
    this.flightTime = 0;
    this.restTime = 0;
    this.radius = this.restRadius(site.size);
    this.birds = Array.from({ length: site.size }, () => this.createBird());
    this.target = null;
  }

  get size() { return this.birds.length; }

  get idle() { return this.phase === IDLE; }

  restRadius(size = this.birds.length) {
    return clamp(1.3 + size * 0.18, 1.5, Math.max(1.5, this.clearance - 1.5));
  }

  randomRestSpot(rng = this.random) {
    const angle = rng() * TAU, distance = Math.sqrt(rng()) * this.radius;
    return { x: this.homeX + Math.cos(angle) * distance, z: this.homeZ + Math.sin(angle) * distance };
  }

  createBird() {
    const rng = this.random;
    const spot = this.randomRestSpot(rng);
    return {
      x: spot.x, z: spot.z, h: 0, heading: rng() * TAU, flying: 0, pecking: 0, phase: rng() * TAU,
      action: 'look', actionTimer: rng() * 2, walkX: spot.x, walkZ: spot.z, path: null
    };
  }

  distanceTo(player) { return Math.hypot(player.x - this.homeX, player.z - this.homeZ); }

  update(dt, player, env) {
    if (this.phase === FLYING) this.updateFlight(dt);
    else {
      for (const bird of this.birds) this.updateGroundBird(bird, dt);
      if (this.phase === SETTLING) {
        this.timer -= dt;
        if (this.timer <= 0) this.phase = IDLE;
      }
      const alarm = this.phase === IDLE ? scareRadius(player.speed) : CLOSE_SCARE_RADIUS;
      if (this.distanceTo(player) < alarm) this.scatter(player, env);
    }
  }

  updateGroundBird(bird, dt) {
    const rng = this.random;
    bird.flying = Math.max(0, bird.flying - dt * 4);
    bird.h = Math.max(0, bird.h - dt * 3);
    bird.actionTimer -= dt;
    if (bird.actionTimer <= 0) {
      const roll = rng();
      if (roll < 0.55) { bird.action = 'peck'; bird.actionTimer = 1.5 + rng() * 2.5; }
      else if (roll < 0.82) {
        bird.action = 'walk'; bird.actionTimer = 0.8 + rng() * 1.6;
        const spot = this.randomRestSpot();
        bird.walkX = spot.x; bird.walkZ = spot.z;
      } else {
        bird.action = 'look'; bird.actionTimer = 0.6 + rng() * 1.4;
        bird.heading += (rng() - 0.5) * 2.4;
      }
    }
    const targetPecking = bird.action === 'peck' ? 1 : 0;
    bird.pecking += (targetPecking - bird.pecking) * Math.min(1, dt * 7);
    if (bird.action === 'walk') {
      const dx = bird.walkX - bird.x, dz = bird.walkZ - bird.z, distance = Math.hypot(dx, dz);
      if (distance > 0.05) {
        const step = Math.min(distance, WALK_SPEED * dt);
        bird.x += dx / distance * step;
        bird.z += dz / distance * step;
        const wanted = Math.atan2(dx, dz);
        const turn = ((wanted - bird.heading + Math.PI) % TAU + TAU) % TAU - Math.PI;
        bird.heading += turn * Math.min(1, dt * 6);
      } else bird.actionTimer = 0;
    }
  }

  planFlight(spot, fallback) {
    const rng = this.random;
    const rmax = clamp(this.clearance - LANDING_MARGIN, 2, 7);
    const toSpot = fallback ? rng() * TAU : Math.atan2(spot.z - this.homeZ, spot.x - this.homeX);
    const landRadius = fallback ? this.radius : clamp(spot.clearance - 1.5, 0.8, 2.5);
    return this.birds.map((bird) => {
      const direction = rng() < 0.5 ? 1 : -1;
      const radius = rmax * (0.55 + 0.45 * rng());
      const startAngle = Math.atan2(bird.z - this.homeZ, bird.x - this.homeX);
      const startRadius = Math.hypot(bird.x - this.homeX, bird.z - this.homeZ);
      const exitAngle = toSpot - direction * Math.PI / 2;
      const quarter = wrapAngle(direction * (exitAngle - startAngle));
      const sweep = quarter < 3 ? quarter + TAU : quarter;
      const orbitSpeed = 5.5 + rng() * 1.5;
      const orbitTime = sweep * radius / orbitSpeed;
      const angle = rng() * TAU, distance = Math.sqrt(rng()) * landRadius;
      const landX = (fallback ? this.homeX : spot.x) + Math.cos(angle) * distance;
      const landZ = (fallback ? this.homeZ : spot.z) + Math.sin(angle) * distance;
      const exitX = this.homeX + Math.cos(exitAngle) * radius, exitZ = this.homeZ + Math.sin(exitAngle) * radius;
      const transitTime = Math.max(1.1, Math.hypot(landX - exitX, landZ - exitZ) / (7.5 + rng() * 2));
      return {
        homeX: this.homeX, homeZ: this.homeZ, startX: bird.x, startZ: bird.z, startRadius, angle0: startAngle,
        direction, sweep, radius, orbitTime, exitX, exitZ, landX, landZ, transitTime,
        cruise: 2.6 + rng() * 2.8, delay: 0.05 + rng() * 0.35
      };
    });
  }

  pathsAreClear(paths, env) {
    return paths.every((p) => env.segmentClear(p.exitX, p.exitZ, p.landX, p.landZ, PATH_MARGIN));
  }

  scatter(player, env) {
    const spots = env.landingSpots(this, player);
    let paths = null, target = null;
    for (let i = 0; i < Math.min(spots.length, MAX_TARGET_TRIES) && !paths; i++) {
      const candidate = this.planFlight(spots[i], false);
      if (this.pathsAreClear(candidate, env)) { paths = candidate; target = spots[i]; }
    }
    if (!paths) {
      paths = this.planFlight(null, true);
      target = { x: this.homeX, z: this.homeZ, clearance: this.clearance };
    }
    this.birds.forEach((bird, i) => {
      bird.path = paths[i];
      bird.action = 'fly';
      bird.phase = this.random() * TAU;
    });
    this.target = target;
    this.flightTime = 0;
    this.phase = FLYING;
    this.onScatter(this);
  }

  updateFlight(dt) {
    this.flightTime += dt;
    let airborne = 0;
    for (const bird of this.birds) {
      const path = bird.path;
      if (!path) { this.updateGroundBird(bird, dt); continue; }
      if (this.flightTime >= flightDuration(path)) { this.land(bird); continue; }
      airborne++;
      flightPosition(path, this.flightTime, scratch);
      flightPosition(path, this.flightTime + 0.05, scratchAhead);
      const dx = scratchAhead.x - scratch.x, dz = scratchAhead.z - scratch.z;
      if (dx * dx + dz * dz > 1e-8) bird.heading = Math.atan2(dx, dz);
      bird.x = scratch.x; bird.z = scratch.z; bird.h = scratch.h;
      bird.flying = clamp((this.flightTime - path.delay) * 6, 0, 1);
      bird.pecking = 0;
    }
    if (!airborne) this.settle();
  }

  land(bird) {
    const path = bird.path;
    if (!path) return;
    bird.x = path.landX; bird.z = path.landZ; bird.h = 0;
    bird.path = null;
    bird.action = 'look';
    bird.actionTimer = 0.3 + this.random() * 1.2;
  }

  settle() {
    this.homeX = this.target.x;
    this.homeZ = this.target.z;
    this.clearance = this.target.clearance;
    this.radius = this.restRadius();
    this.phase = SETTLING;
    this.timer = SETTLE_TIME;
  }

  finishFlight() {
    if (this.phase !== FLYING) return;
    for (const bird of this.birds) this.land(bird);
    this.settle();
  }
}

export { PigeonFlock, scareRadius, flightPosition, flightDuration, IDLE, FLYING, SETTLING };
