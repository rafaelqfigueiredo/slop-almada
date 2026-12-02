import * as THREE from 'three/webgpu';
import { TRAM_RAILS, TRAM_STOPS, TRAM_ROUTES } from './tram-geodata.js';
import { TramTrack } from './tram-track.js';
import { TramRunner, cycleSeconds } from './tram-schedule.js';
import { buildTrack } from './tram-infrastructure.js';
import { buildStops } from './tram-stops.js';
import { createTramVehicle, createTramMaterials, TRAM_LENGTH, TRAM_WIDTH } from './tram-vehicle.js';

const STOP_DWELL = 14;
const DEPARTURE_DWELL = 3;
const LAYOVER_DWELL = 28;
const END_OF_LINE_DWELL = 22;
const END_OF_LINE_VISIBLE = 3;
const STOP_CLAIM_DISTANCE = 25;
const TRAMS = 4;
const FIRST_TRAM_STOP = 'São João Baptista';
const HAZARD_RANGE = 48;
const HAZARD_HALF_WIDTH = TRAM_WIDTH / 2 + 0.7;
const BODY_HEIGHT = 3.6;
const COLLISION_RANGE = TRAM_LENGTH + 10;
const HUM_RANGE = 90;
const HUM_INTERVAL = 1.25;
const BELL_RANGE = 120;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function scheduleFor(track, reverse) {
  const half = TRAM_LENGTH / 2;
  const stops = TRAM_STOPS
    .map((stop) => ({ name: stop.name, ...track.project(stop.x, stop.z) }))
    .filter((hit) => hit.distance < STOP_CLAIM_DISTANCE)
    .map((hit) => ({ name: hit.name, s: clamp(hit.s, half, track.length - half), dwell: STOP_DWELL }))
    .sort((a, b) => a.s - b.s);
  stops[0].dwell = DEPARTURE_DWELL;
  const first = stops[0], last = stops[stops.length - 1];
  const terminalStart = reverse ? { name: 'end', s: half, dwell: DEPARTURE_DWELL } : { ...first, dwell: DEPARTURE_DWELL };
  const terminalEnd = reverse ? { ...last, dwell: LAYOVER_DWELL } : { name: 'end', s: track.length - half, dwell: END_OF_LINE_DWELL, hidden: true, visibleFor: END_OF_LINE_VISIBLE };
  const inner = stops.filter((stop) => stop.s > terminalStart.s + 40 && stop.s < terminalEnd.s - 40);
  return { stops: [terminalStart, ...inner, terminalEnd] };
}

class TramSystem {
  constructor({ scene, streets, heightAt, audio }) {
    this.heightAt = heightAt;
    this.audio = audio;
    this.front = {};
    this.rear = {};
    this.player = null;
    this.tracks = [TRAM_ROUTES.out, TRAM_ROUTES.back].map((points) => new TramTrack(points, heightAt));
    this.routes = this.tracks.map((track, i) => scheduleFor(track, i === 1));
    this.group = new THREE.Group();
    this.group.name = 'AlmadaTram';
    this.group.add(buildTrack({ rails: TRAM_RAILS, streets, heightAt }));
    this.group.add(buildStops({ stops: TRAM_STOPS, tracks: this.tracks, heightAt }));
    this.vehiclesGroup = new THREE.Group();
    this.vehiclesGroup.name = 'AlmadaTrams';
    this.trams = this.createTrams();
    this.group.add(this.vehiclesGroup);
    scene.add(this.group);
  }

  createTrams() {
    const materials = createTramMaterials();
    const cycle = cycleSeconds(this.routes);
    const probe = new TramRunner(this.routes, { route: 0, departing: true });
    let toFirstStop = 0;
    while (toFirstStop < cycle && !(probe.route === 0 && probe.state === 'dwelling' && probe.stop.name === FIRST_TRAM_STOP)) {
      probe.update(0.25);
      toFirstStop += 0.25;
    }
    return Array.from({ length: TRAMS }, (_, i) => {
      const runner = new TramRunner(this.routes, { route: 0, departing: true });
      runner.advance(toFirstStop + 1 + (cycle * i) / TRAMS);
      const vehicle = createTramVehicle(materials);
      vehicle.root.traverse((o) => { o.frustumCulled = true; });
      this.vehiclesGroup.add(vehicle.root);
      const tram = { runner, vehicle, id: { tram: i }, seed: 11 + i * 7, bellClock: 0, humClock: i * 0.4, wasRunning: runner.state === 'running', obstacles: [] };
      this.pose(tram);
      return tram;
    });
  }

  pose(tram) {
    const { runner, vehicle } = tram;
    const track = this.tracks[runner.route];
    vehicle.root.visible = !runner.hidden;
    tram.obstacles.length = 0;
    if (runner.hidden) return;
    const { front, rear } = this;
    vehicle.modules.forEach((module) => {
      const centre = runner.s + module.centre;
      track.sample(centre + module.halfLength - vehicle.bogieInset, front);
      track.sample(centre - module.halfLength + vehicle.bogieInset, rear);
      const dx = front.x - rear.x, dz = front.z - rear.z, run = Math.hypot(dx, dz) || 1;
      const x = (front.x + rear.x) / 2, z = (front.z + rear.z) / 2, y = (front.y + rear.y) / 2;
      const heading = Math.atan2(dx, dz);
      const group = module.group;
      group.position.set(x, y, z);
      group.rotation.set(-Math.atan2(front.y - rear.y, run), heading, 0, 'YXZ');
      module.pose = { x, y, z, heading, forwardX: Math.sin(heading), forwardZ: Math.cos(heading) };
      tram.obstacles.push(module);
    });
    vehicle.joints.forEach(({ mesh, before, after }) => {
      const a = before.pose, b = after.pose;
      mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      mesh.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0, 'YXZ');
    });
  }

  headPose(tram) {
    const module = tram.vehicle.modules[tram.vehicle.modules.length - 1];
    return module.pose;
  }

  hazardAhead(tram) {
    if (!this.player) return Infinity;
    const head = this.headPose(tram);
    if (!head) return Infinity;
    const lead = tram.vehicle.modules[tram.vehicle.modules.length - 1];
    const dx = this.player.x - head.x, dz = this.player.z - head.z;
    const along = dx * head.forwardX + dz * head.forwardZ - lead.halfLength;
    const across = dx * head.forwardZ - dz * head.forwardX;
    if (along < -lead.halfLength - 1 || along > HAZARD_RANGE || Math.abs(across) > HAZARD_HALF_WIDTH) return Infinity;
    return Math.max(0, along);
  }

  update(dt, camera, playerPosition) {
    this.player = playerPosition;
    for (const tram of this.trams) {
      tram.runner.hazard = this.hazardAhead(tram);
      tram.runner.update(dt);
      this.pose(tram);
      this.sound(tram, dt, camera);
    }
  }

  sound(tram, dt, camera) {
    const audio = this.audio;
    const { runner } = tram;
    const running = runner.state === 'running';
    if (!audio || runner.hidden) { tram.wasRunning = running; return; }
    const head = this.headPose(tram);
    if (!head) return;
    const centre = tram.vehicle.modules[1].pose;
    const near = Math.hypot(centre.x - camera.position.x, centre.z - camera.position.z);
    const speedFraction = clamp(runner.speed / runner.maxSpeed, 0, 1);
    tram.humClock -= dt;
    if (near < HUM_RANGE && speedFraction > 0.05 && tram.humClock <= 0) {
      tram.humClock = HUM_INTERVAL;
      audio.emit('tramHum', { x: centre.x, y: centre.y + 1.2, z: centre.z, seed: tram.seed + runner.arrivals, id: tram.id }, { range: HUM_RANGE, intensity: 0.25 + speedFraction * 0.75, seed: tram.seed + runner.arrivals });
    }
    tram.bellClock -= dt;
    const departed = running && !tram.wasRunning;
    const warning = runner.hazard < HAZARD_RANGE && runner.speed > 0.5 && tram.bellClock <= 0;
    if ((departed || warning) && Math.hypot(head.x - camera.position.x, head.z - camera.position.z) < BELL_RANGE) {
      tram.bellClock = warning ? 1.8 : 0;
      audio.emit('tramBell', { x: head.x, y: head.y + 2, z: head.z, seed: tram.seed, id: tram.id }, { range: BELL_RANGE, intensity: 1, seed: tram.seed + runner.arrivals });
    }
    tram.wasRunning = running;
  }

  resolveCollision(position, radius) {
    let moved = false;
    for (const tram of this.trams) {
      if (tram.runner.hidden) continue;
      const lead = tram.vehicle.modules[1].pose;
      if (Math.hypot(position.x - lead.x, position.z - lead.z) > COLLISION_RANGE) continue;
      for (const module of tram.obstacles) {
        const pose = module.pose;
        if (position.y > pose.y + BODY_HEIGHT || position.y < pose.y - 1.5) continue;
        const dx = position.x - pose.x, dz = position.z - pose.z;
        const along = dx * pose.forwardX + dz * pose.forwardZ, across = dx * pose.forwardZ - dz * pose.forwardX;
        const hl = module.halfLength, hw = TRAM_WIDTH / 2;
        const clampedAlong = clamp(along, -hl, hl), clampedAcross = clamp(across, -hw, hw);
        let da = along - clampedAlong, db = across - clampedAcross;
        let distance = Math.hypot(da, db);
        let push;
        if (distance > 1e-6) {
          if (distance >= radius) continue;
          push = radius - distance;
          da /= distance;
          db /= distance;
        } else {
          const toSide = hw - Math.abs(across), toEnd = hl - Math.abs(along);
          if (toSide < toEnd) { da = 0; db = Math.sign(across) || 1; push = toSide + radius; } else { da = Math.sign(along) || 1; db = 0; push = toEnd + radius; }
        }
        position.x += (pose.forwardX * da + pose.forwardZ * db) * push;
        position.z += (pose.forwardZ * da - pose.forwardX * db) * push;
        moved = true;
      }
    }
    return moved;
  }

  tramPositions() {
    return this.trams.filter((t) => !t.runner.hidden && t.vehicle.modules[1].pose).map((t) => t.vehicle.modules[1].pose);
  }
}

export { TramSystem };
