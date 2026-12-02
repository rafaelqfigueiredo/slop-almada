import * as THREE from 'three/webgpu';
import { placePigeonFlocks, MIN_PERCH_CLEARANCE } from './pigeon-placement.js';
import { PigeonFlock, scareRadius } from './pigeon-flock.js';
import { createPigeonGeometry, createPigeonMaterial } from './pigeon-model.js';

const ACTIVE_RANGE = 170;
const FADE_START = 130;
const COO_RANGE = 30;
const SCATTER_SOUND_LIFETIME = 0.6;
const LANDING_MIN_DISTANCE = 14;
const LANDING_MAX_DISTANCE = 60;
const LANDING_SPACING = 7;
const LANDING_CHOICES = 8;

function createPigeons(scene, { streets, colliders, groundHeight, isWater, isWalkable }) {
  const placement = placePigeonFlocks({ streets, colliders, isWater, isWalkable });
  const sound = { coo: null, scatters: [] };
  let elapsed = 0;

  const flocks = placement.flocks.map((site) => new PigeonFlock(site, {
    onScatter: (flock) => sound.scatters.push({ x: flock.homeX, y: groundHeight(flock.homeX, flock.homeZ) + 1, z: flock.homeZ, time: elapsed })
  }));

  const claimed = (spot, flock) => flocks.some((other) => {
    if (other === flock) return false;
    const target = other.target && other.phase === 'flying' ? other.target : { x: other.homeX, z: other.homeZ };
    return Math.hypot(target.x - spot.x, target.z - spot.z) < LANDING_SPACING;
  });

  const env = {
    segmentClear: placement.field.segmentClear,
    landingSpots(flock, player) {
      const awayX = flock.homeX - player.x, awayZ = flock.homeZ - player.z;
      const awayLength = Math.hypot(awayX, awayZ) || 1;
      const safeDistance = scareRadius(player.speed) + 6;
      return placement.perchIndex.within(flock.homeX, flock.homeZ, LANDING_MIN_DISTANCE, LANDING_MAX_DISTANCE)
        .filter((spot) => spot.clearance >= MIN_PERCH_CLEARANCE && Math.hypot(spot.x - player.x, spot.z - player.z) >= safeDistance && !claimed(spot, flock))
        .map((spot) => {
          const length = Math.hypot(spot.x - flock.homeX, spot.z - flock.homeZ) || 1;
          const away = ((spot.x - flock.homeX) * awayX + (spot.z - flock.homeZ) * awayZ) / (length * awayLength);
          return { spot, score: away + flock.random() * 0.9 };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, LANDING_CHOICES)
        .map((entry) => entry.spot);
    }
  };

  const capacity = flocks.reduce((sum, flock) => sum + flock.size, 0);
  const geometry = createPigeonGeometry();
  const stateAttribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const fadeAttribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aPigeon', stateAttribute);
  geometry.setAttribute('aPigeonFade', fadeAttribute);
  const mesh = new THREE.InstancedMesh(geometry, createPigeonMaterial(), Math.max(1, capacity));
  mesh.name = 'AlmadaPigeons';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.count = 0;
  scene.add(mesh);

  const player = { x: 0, z: 0, speed: 0 };

  function writeBird(index, bird, fade) {
    const m = mesh.instanceMatrix.array, o = index * 16;
    const c = Math.cos(bird.heading) * fade, s = Math.sin(bird.heading) * fade;
    m[o] = c; m[o + 1] = 0; m[o + 2] = -s; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = fade; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = s; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0;
    m[o + 12] = bird.x; m[o + 13] = groundHeight(bird.x, bird.z) + bird.h; m[o + 14] = bird.z; m[o + 15] = 1;
    const a = index * 4;
    stateAttribute.array[a] = bird.flying;
    stateAttribute.array[a + 1] = bird.pecking;
    stateAttribute.array[a + 2] = bird.phase;
    stateAttribute.array[a + 3] = bird.heading;
    fadeAttribute.array[index] = fade;
  }

  function update(dt, time, camera, playerState) {
    elapsed = time;
    player.x = playerState.position.x;
    player.z = playerState.position.z;
    player.speed = playerState.speed || 0;
    while (sound.scatters.length && time - sound.scatters[0].time > SCATTER_SOUND_LIFETIME) sound.scatters.shift();

    let count = 0, nearest = null, nearestDistance = COO_RANGE;
    const cx = camera.position.x, cz = camera.position.z;
    for (const flock of flocks) {
      const distance = Math.hypot(flock.homeX - cx, flock.homeZ - cz);
      if (distance > ACTIVE_RANGE) { flock.finishFlight(); continue; }
      flock.update(dt, player, env);
      if (flock.idle && distance < nearestDistance) { nearest = flock; nearestDistance = distance; }
      const fade = 1 - THREE.MathUtils.smoothstep(distance, FADE_START, ACTIVE_RANGE);
      if (fade <= 0) continue;
      for (const bird of flock.birds) writeBird(count++, bird, fade);
    }
    if (count === 0 && flocks.length) writeBird(count++, flocks[0].birds[0], 0);
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    stateAttribute.needsUpdate = true;
    fadeAttribute.needsUpdate = true;
    sound.coo = nearest
      ? { x: nearest.homeX, y: groundHeight(nearest.homeX, nearest.homeZ) + 0.3, z: nearest.homeZ, gain: Math.min(1, nearest.size / 9) }
      : null;
  }

  console.info(`[pigeons] ${flocks.length} flocks, ${capacity} birds`);
  return { update, sound, mesh, flocks, placement };
}

export { createPigeons };
