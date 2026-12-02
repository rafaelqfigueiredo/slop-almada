import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  dot,
  floor,
  fract,
  sin,
  step,
  abs,
  time,
  mix,
  min,
  max,
  pow,
  smoothstep,
  length,
  screenUV,
  screenSize
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

// Scene-linear color grading and lens bloom, composed in the existing final render pass.

// Exposure and white balance belong to the camera, independently of the physical lighting presets.
// Keep exposure restrained for ACES; stronger bloom stays selective so midtones retain their contrast.
// Midday is exposed as a camera meters a sunny day ("sunny 16"): an 18% grey card in the sun comes out middle grey
// (sRGB ~130), so that the materials' physical albedos read true (weathered asphalt a dark grey, concrete a light one).
const LOOKS = {
  sunrise:  { exposure: 1.04, contrast: 1.10, saturation: 1.06, balance: [1.03, 1.00, 0.97], bloom: 0.22, threshold: 1.20 },
  dawn:     { exposure: 1.06, contrast: 1.10, saturation: 1.08, balance: [1.02, 0.995, 1.02], bloom: 0.28, threshold: 1.05 },
  golden:   { exposure: 1.04, contrast: 1.12, saturation: 1.08, balance: [1.045, 1.00, 0.955], bloom: 0.24, threshold: 1.20 },
  midday:   { exposure: 0.5, contrast: 1.10, saturation: 1.06, balance: [1.015, 1.00, 0.985], bloom: 0.18, threshold: 1.35 },
  twilight: { exposure: 1.06, contrast: 1.10, saturation: 1.08, balance: [1.025, 0.995, 1.015], bloom: 0.28, threshold: 1.05 },
  midnight: { exposure: 1.04, contrast: 1.08, saturation: 1.06, balance: [0.985, 1.00, 1.035], bloom: 0.30, threshold: 1.00 }
};

const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453)));

const rainLayer = Fn(([uv, columns, rows, speed, seed]) => {
  const slanted = vec2(uv.x.add(uv.y.mul(0.08)), uv.y);
  const column = floor(slanted.x.mul(columns));
  const across = fract(slanted.x.mul(columns));
  const randomness = hash2(vec2(column, seed));
  const scroll = slanted.y.mul(rows).sub(time.mul(speed).mul(randomness.mul(0.5).add(0.75))).add(randomness.mul(31.0));
  const drop = floor(scroll);
  const along = fract(scroll);
  const present = step(0.62, hash2(vec2(column.add(drop.mul(17.0)), seed.add(5.0))));
  const line = smoothstep(0.08, 0.0, abs(across.sub(randomness.mul(0.5).add(0.25))));
  const streak = smoothstep(0.0, 0.85, along).mul(smoothstep(1.0, 0.9, along));
  return line.mul(streak).mul(present);
});

function createPostProcessing(renderer, sceneColor, reflections, occlusion) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // Exposure is applied before bloom so its threshold follows the image's exposed brightness.
  // RenderPipeline performs ACES and the output color-space conversion exactly once, after this graph.
  renderer.toneMappingExposure = 1.0;

  const exposure = uniform(1.0);
  const contrast = uniform(1.0);
  const saturation = uniform(1.0);
  const balance = uniform(new THREE.Vector3(1, 1, 1));
  const weatherExposure = uniform(1.0);
  const weatherSaturation = uniform(1.0);
  const rain = uniform(0.0);
  const exposed = max(sceneColor.rgb.mul(occlusion).add(reflections.rgb), vec3(0)).mul(exposure).mul(weatherExposure).mul(balance);

  // Limit only bloom's peak radiance, scaling RGB together to retain neon and lamp colors.
  // The original HDR image keeps its full range for the tone mapper's highlight shoulder.
  const peak = max(max(exposed.r, exposed.g), exposed.b);
  const bloomInput = vec4(exposed.mul(float(8.0).div(max(peak, 8.0))), 1.0);
  const bloomPass = bloom(bloomInput, 0.24, 0.40, 1.20);
  bloomPass.smoothWidth.value = 0.30;
  bloomPass.setResolutionScale(0.35);

  const outputNode = Fn(() => {
    const color = exposed.add(bloomPass.rgb).toVar();
    const luma = dot(color, vec3(0.2126, 0.7152, 0.0722)).toVar();

    // Gentle cool shadow / warm highlight separation; multiply rather than lifting the black level.
    const shadows = mix(vec3(0.965, 1.005, 1.045), vec3(1), smoothstep(0.02, 0.60, luma));
    const highlights = mix(vec3(1), vec3(1.035, 1.005, 0.965), smoothstep(0.60, 3.0, luma));
    color.mulAssign(shadows.mul(highlights));

    // Contrast pivots around middle gray and scales RGB together, avoiding per-channel gamma shifts.
    color.mulAssign(pow(max(luma, 0.0001).div(0.18), contrast.sub(1.0)));
    const gray = dot(color, vec3(0.2126, 0.7152, 0.0722));
    const chroma = max(max(color.r, color.g), color.b).sub(min(min(color.r, color.g), color.b));
    const vibrance = float(0.10).mul(float(1).sub(chroma.div(max(max(max(color.r, color.g), color.b), 0.0001))));
    color.assign(max(mix(vec3(gray), color, saturation.mul(weatherSaturation).add(vibrance)), vec3(0)));

    const aspect = screenSize.x.div(screenSize.y);
    const rainUv = screenUV.mul(vec2(aspect, 1));
    const streaks = rainLayer(rainUv, float(70), float(3.0), float(2.2), float(1.0)).mul(0.5)
      .add(rainLayer(rainUv, float(115), float(4.5), float(3.0), float(2.0)).mul(0.38))
      .add(rainLayer(rainUv, float(180), float(6.5), float(3.8), float(3.0)).mul(0.26));
    color.addAssign(vec3(0.72, 0.78, 0.88).mul(streaks).mul(rain).mul(max(gray, 0.0).mul(0.45).add(0.04)));

    // Normalize by the corner radius so the lens falloff remains subtle in portrait and landscape.
    const radius = length(screenUV.sub(0.5).mul(vec2(aspect, 1))).div(length(vec2(aspect, 1).mul(0.5)));
    const vignette = float(1).sub(smoothstep(0.35, 1.0, radius).mul(0.12));
    return vec4(color.mul(vignette), 1.0);
  })();

  // The look shown, and a change of look under way (from what was shown to `to`, eased in and out)
  const shown = { ...LOOKS.golden, balance: [...LOOKS.golden.balance] };
  let from = null, to = null, start = 0, duration = 0;

  function show(look) {
    exposure.value = look.exposure;
    contrast.value = look.contrast;
    saturation.value = look.saturation;
    balance.value.set(...look.balance);
    bloomPass.strength.value = look.bloom;
    bloomPass.threshold.value = look.threshold;
  }

  // Switch to a time of day's look at once
  function applyPreset(id) {
    Object.assign(shown, LOOKS[id] || LOOKS.golden);
    shown.balance = [...shown.balance];
    to = null;
    show(shown);
  }

  // Change to it over `seconds`
  function transitionTo(id, seconds = 2) {
    from = { ...shown, balance: [...shown.balance] };
    to = LOOKS[id] || LOOKS.golden;
    start = performance.now();
    duration = seconds * 1000;
  }

  // Between two times of day's looks, once any change under way has arrived
  function lookBetween(fromId, toId, t) {
    const a = LOOKS[fromId] || LOOKS.golden;
    const b = LOOKS[toId] || LOOKS.golden;
    for (const key of ['exposure', 'contrast', 'saturation', 'bloom', 'threshold']) shown[key] = a[key] + (b[key] - a[key]) * t;
    for (let i = 0; i < 3; i++) shown.balance[i] = a.balance[i] + (b.balance[i] - a.balance[i]) * t;
    show(shown);
  }

  function update() {
    if (!to) return;
    const t = Math.min(1, (performance.now() - start) / duration);
    const e = t * t * (3 - 2 * t);
    for (const key of ['exposure', 'contrast', 'saturation', 'bloom', 'threshold']) shown[key] = from[key] + (to[key] - from[key]) * e;
    for (let i = 0; i < 3; i++) shown.balance[i] = from.balance[i] + (to.balance[i] - from.balance[i]) * e;
    show(shown);
    if (t >= 1) to = null;
  }

  // Cloud cover under the camera's metering: an overcast day is darker, and so brightened, and its colours are flatter
  function setWeather({ overcast, rain: rainAmount, night }) {
    weatherExposure.value = 1 + 0.7 * overcast * (1 - night);
    weatherSaturation.value = 1 - 0.2 * overcast;
    rain.value = rainAmount;
  }

  applyPreset('golden');
  return { outputNode, applyPreset, transitionTo, lookBetween, update, setWeather, get transitioning() { return !!to; }, get exposure() { return exposure.value; } };
}

export { createPostProcessing };
