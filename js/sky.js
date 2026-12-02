import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  vec3,
  dot,
  mix,
  pow,
  sin,
  fract,
  floor,
  step,
  length,
  cross,
  normalize,
  max,
  smoothstep,
  clamp,
  time
} from 'three/tsl';
import { mx_noise_float } from 'three/tsl';
import { LATITUDE } from './sky-model.js';

// The night sky: a field of stars turning about the celestial pole, and the full moon. Drawn into the sky dome's own
// colour, so the clouds' darkness is the dome's and the weather dims both by the visibilities passed in.

const MOON_ANGULAR_RADIUS = 0.011;
const SIDEREAL_DEGREES_PER_HOUR = 15;

const hash = Fn(([p]) => fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453)));

const starLayer = Fn(([dir, scale, density, size, brightness]) => {
  const p = dir.mul(scale);
  const cell = floor(p);
  const local = fract(p);
  const present = step(float(1).sub(density), hash(cell));
  const jitter = vec3(hash(cell.add(11.3)), hash(cell.add(23.7)), hash(cell.add(5.1))).mul(0.6).add(0.2);
  const magnitude = pow(hash(cell.add(41.0)), 5.0).mul(0.9).add(0.1);
  const radius = size.mul(magnitude.mul(0.7).add(0.5));
  const point = smoothstep(radius, float(0), length(local.sub(jitter)));
  const twinkle = sin(time.mul(hash(cell.add(3.0)).mul(2.0).add(1.5)).add(hash(cell.add(9.0)).mul(40.0))).mul(0.12).add(0.88);
  const tint = mix(vec3(0.78, 0.88, 1.1), vec3(1.1, 0.94, 0.78), hash(cell.add(17.0)));
  return tint.mul(point.mul(present).mul(magnitude).mul(twinkle).mul(brightness));
});

function createNightSky({ moonDir, starRotation, starVisibility, moonVisibility }) {
  return Fn(([viewDir]) => {
    const horizon = smoothstep(0.0, 0.3, viewDir.y);
    const starDir = starRotation.mul(viewDir);
    const stars = starLayer(starDir, float(58), float(0.2), float(0.16), float(2.2))
      .add(starLayer(starDir.mul(0.5).add(7.0), float(46), float(0.1), float(0.12), float(3.4)));
    const band = smoothstep(float(0.32), float(0.0), dot(starDir, normalize(vec3(0.3, 0.8, 0.5))).abs());
    const fieldGlow = vec3(0.010, 0.012, 0.018).mul(band);

    const alongMoon = dot(viewDir, moonDir);
    const angle = alongMoon.clamp(-1, 1).acos();
    const right = normalize(cross(vec3(0, 1, 0), moonDir));
    const up = cross(moonDir, right);
    const offset = viewDir.sub(moonDir.mul(alongMoon));
    const uv = vec3(dot(offset, right), dot(offset, up), 0).div(MOON_ANGULAR_RADIUS);
    const limb = clamp(float(1).sub(dot(uv.xy, uv.xy)), 0, 1).sqrt();
    const maria = smoothstep(-0.15, 0.35, mx_noise_float(vec3(uv.x.mul(1.7), uv.y.mul(1.7), 4.0)));
    const craters = mx_noise_float(vec3(uv.x.mul(7.0), uv.y.mul(7.0), 9.0)).mul(0.05);
    const surface = mix(float(0.62), float(1.0), maria).add(craters).mul(limb.mul(0.25).add(0.75));
    const disc = float(1).sub(smoothstep(float(MOON_ANGULAR_RADIUS * 0.93), float(MOON_ANGULAR_RADIUS), angle));
    const halo = pow(max(alongMoon, 0.0), 900.0).mul(0.05).add(pow(max(alongMoon, 0.0), 80.0).mul(0.012));
    const moon = vec3(1.0, 0.97, 0.88).mul(disc.mul(surface).mul(5.0).add(halo));
    const aboveHorizon = smoothstep(-0.02, 0.04, viewDir.y);

    return stars.add(fieldGlow).mul(starVisibility).mul(horizon).add(moon.mul(moonVisibility).mul(aboveHorizon));
  });
}

const pole = new THREE.Vector3(0, Math.sin(LATITUDE * Math.PI / 180), -Math.cos(LATITUDE * Math.PI / 180));
const rotation4 = new THREE.Matrix4();
const rotation3 = new THREE.Matrix3();

function starRotationAt(hour) {
  rotation4.makeRotationAxis(pole, -hour * SIDEREAL_DEGREES_PER_HOUR * Math.PI / 180);
  return rotation3.setFromMatrix4(rotation4);
}

export { createNightSky, starRotationAt };
