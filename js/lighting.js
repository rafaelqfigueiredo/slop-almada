import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  vec3,
  vec4,
  uniform,
  mix,
  dot,
  inverseSqrt,
  output,
  pmremTexture,
  positionWorld,
  cameraPosition,
  length,
  normalize,
  max,
  exp,
  abs,
  select,
  smoothstep,
  renderGroup
} from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { cityUniforms } from './tsl-materials.js';
import { createNightSky, starRotationAt } from './sky.js';
import { solarPosition, moonPosition, timelineSegment, nearestKeyframe, nightFactorForSun, ramp, WEATHER } from './sky-model.js';

// Atmospheric sky, environment lighting, sunlight and time-of-day presets.

// The sun and moon sit where they would be over Almada (38.7° N) in the summer. Positions are an elevation above the
// horizon and a compass bearing in degrees from true north; the world's -z axis points true north.
const GRID_BEARING = 0;
function skyDirection(elevation, bearing) {
  const el = elevation * Math.PI / 180;
  const az = (bearing - GRID_BEARING) * Math.PI / 180;
  return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
}

// Earth's atmosphere (SkyMesh's Earth preset); only the aerosol haze changes over the day
const RAYLEIGH = 3;
const MIE_DIRECTIONAL_G = 0.7;

// SkyMesh's sky fades to black about 2° below the horizon, well before twilight ends. A sun lower than this draws
// the sky as it looks just after sunset: the last glow in the west, brightened by the preset's skyExposure, over the
// twilight blue of the glow layer.
const SKY_SUN_MIN_Y = Math.sin(-1.5 * Math.PI / 180);

// The cascades reach upstream far enough for a 550 m tower's shadow down to this sun elevation (golden hour is 6°)
const SHADOW_MIN_SUN_Y = Math.sin(5 * Math.PI / 180);

const SUN_SET_ELEVATION = -0.5;
const WEATHER_SECONDS = 6;
const ENVIRONMENT_BAKE_INTERVAL_MS = 500;

const TIME_PRESETS = {
  golden: {
    id: 'golden',
    hour: 20.25,
    moonIntensity: 0,
    lightColor: 0xffbb78, // the sun through 9 air masses
    lightIntensity: 5.0,
    hemiSky: 0x9abbe6,
    hemiGround: 0xc88a62, // Warm terracotta / limestone upward canyon bounce
    hemiIntensity: 1.48,
    skyTop: 0x2c568c,
    skyHorizon: 0xebd1b5,
    fogColor: 0xdcc5ae,
    fogDensity: 0.00024,
    interiorGlow: 0.48,
    roadWetness: 0.28,
    envIntensity: 0.54,
    canyonBounce: 0.52,
    mieCoefficient: 0.03, // the evening haze
    cloudCoverage: 0.36,
    cloudDensity: 0.38,
    skyExposure: 0.25,
    nightFactor: 0.0,
    glowZenith: 0x46588c, // the low sun's multiply scattered blue, without which the sky away from it turns teal
    glowHorizon: 0x7c7489
  },
  midday: {
    id: 'midday',
    hour: 13.6, // solar noon
    moonIntensity: 0,
    lightColor: 0xfff5e8,
    lightIntensity: 6.6,
    hemiSky: 0xaad2ff,
    hemiGround: 0xb89678, // Warm sunlit masonry & pavement bounce
    hemiIntensity: 1.58,
    skyTop: 0x225ea8,
    skyHorizon: 0xc8dff5,
    fogColor: 0xc6dcf2,
    fogDensity: 0.00018,
    interiorGlow: 0.24,
    roadWetness: 0.08,
    envIntensity: 0.58,
    canyonBounce: 0.58,
    mieCoefficient: 0.02, // the clearest air of the day
    cloudCoverage: 0.32,
    cloudDensity: 0.35,
    skyExposure: 0.07,
    nightFactor: 0.0,
    glowZenith: 0x000000,
    glowHorizon: 0x000000
  },
  twilight: {
    id: 'twilight',
    hour: 21.6, // civil twilight: no direct sunlight, only the sky; the full moon rising
    moonIntensity: 0,
    lightColor: 0x8cb0e8,
    lightIntensity: 0.0, // moonlight is lost in the twilight
    hemiSky: 0x4c6ca8,
    hemiGround: 0x6e5048,
    hemiIntensity: 1.3,
    skyTop: 0x102248,
    skyHorizon: 0xb86b6c,
    fogColor: 0x353c58,
    fogDensity: 0.00032,
    interiorGlow: 1.25,
    roadWetness: 0.55,
    envIntensity: 0.5,
    canyonBounce: 0.32,
    mieCoefficient: 0.02, // a narrower glow over the set sun
    cloudCoverage: 0.40,
    cloudDensity: 0.42,
    skyExposure: 6.0,
    nightFactor: 0.0,
    glowZenith: 0x22386e, // the twilight blue
    glowHorizon: 0x2e3a5e
  },
  midnight: {
    id: 'midnight',
    hour: 23,
    moonIntensity: 0.5, // a full moon, low in the south
    lightColor: 0x8cb0e8,
    lightIntensity: 0.0,
    hemiSky: 0x3b3a44, // the light-polluted sky
    hemiGround: 0x382e36,
    hemiIntensity: 0.72,
    skyTop: 0x10131a,
    skyHorizon: 0x3a3029,
    fogColor: 0x1a1816,
    fogDensity: 0.0002, // the city's lights carry for kilometres
    interiorGlow: 1.55,
    roadWetness: 0.62,
    envIntensity: 0.30,
    canyonBounce: 0.18,
    mieCoefficient: 0.025,
    cloudCoverage: 0.22,
    cloudDensity: 0.25,
    skyExposure: 0.022,
    nightFactor: 1.0, // no sunlit sky at all, only the city's glow
    glowZenith: 0x15171d,
    glowHorizon: 0x524840
  },
  sunrise: {
    id: 'sunrise',
    hour: 6.9, // the sun a few degrees up in the north-east, over the far side of the Tagus
    moonIntensity: 0,
    lightColor: 0xffc890,
    lightIntensity: 4.2,
    hemiSky: 0xa4bde6,
    hemiGround: 0xc29574,
    hemiIntensity: 1.36,
    skyTop: 0x35609a,
    skyHorizon: 0xf0cfb2,
    fogColor: 0xd8c4b4,
    fogDensity: 0.00028, // the cool morning air still holds the night's moisture
    interiorGlow: 0.3,
    roadWetness: 0.34,
    envIntensity: 0.52,
    canyonBounce: 0.46,
    mieCoefficient: 0.028,
    cloudCoverage: 0.34,
    cloudDensity: 0.36,
    skyExposure: 0.24,
    nightFactor: 0.0,
    glowZenith: 0x405a8c,
    glowHorizon: 0x82788a
  },
  dawn: {
    id: 'dawn',
    hour: 5.6, // first light: no direct sunlight yet, the east flushing pink
    moonIntensity: 0,
    lightColor: 0x8cb0e8,
    lightIntensity: 0.0,
    hemiSky: 0x506eaa,
    hemiGround: 0x6a5048,
    hemiIntensity: 1.2,
    skyTop: 0x16284e,
    skyHorizon: 0xc27a70,
    fogColor: 0x3a4262,
    fogDensity: 0.00034,
    interiorGlow: 1.0,
    roadWetness: 0.56,
    envIntensity: 0.5,
    canyonBounce: 0.3,
    mieCoefficient: 0.02,
    cloudCoverage: 0.38,
    cloudDensity: 0.4,
    skyExposure: 5.2,
    nightFactor: 0.0,
    glowZenith: 0x26407a,
    glowHorizon: 0x40476c
  }
};

const KEYFRAMES = [
  { id: 'midnight', hour: 3.5 },
  { id: 'dawn', hour: TIME_PRESETS.dawn.hour },
  { id: 'sunrise', hour: TIME_PRESETS.sunrise.hour },
  { id: 'midday', hour: TIME_PRESETS.midday.hour },
  { id: 'golden', hour: TIME_PRESETS.golden.hour },
  { id: 'twilight', hour: TIME_PRESETS.twilight.hour },
  { id: 'midnight', hour: TIME_PRESETS.midnight.hour }
];

// A preset in a form that blends into another: its colours (linear), directions and amounts
const COLOR_KEYS = ['lightColor', 'hemiSky', 'hemiGround', 'skyTop', 'skyHorizon', 'fogColor', 'glowZenith', 'glowHorizon'];
const AMOUNT_KEYS = ['hemiIntensity', 'fogDensity', 'interiorGlow', 'roadWetness', 'envIntensity', 'canyonBounce',
  'mieCoefficient', 'cloudCoverage', 'cloudDensity', 'nightFactor'];

function lightingState() {
  const s = {
    lightDir: new THREE.Vector3(), sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(), moon: false, lightIntensity: 0, skyExposure: 1,
    sunElevation: 0, night: 0
  };
  for (const k of COLOR_KEYS) s[k] = new THREE.Color();
  for (const k of AMOUNT_KEYS) s[k] = 0;
  return s;
}

function presetState(p, s) {
  s.skyExposure = p.skyExposure;
  s.sunIntensity = p.lightIntensity;
  s.moonIntensity = p.moonIntensity;
  for (const k of COLOR_KEYS) s[k].setHex(p[k]);
  for (const k of AMOUNT_KEYS) s[k] = p[k];
  return s;
}

// From unit vector a towards b, along the sky
function slerpDirection(a, b, t, out) {
  const angle = Math.acos(Math.min(1, Math.max(-1, a.dot(b))));
  const s = Math.sin(angle);
  if (s < 1e-4) return out.copy(t < 0.5 ? a : b);
  return out.copy(a).multiplyScalar(Math.sin((1 - t) * angle) / s).addScaledVector(b, Math.sin(t * angle) / s);
}

// t of the way from a to b. The sky's exposure (0.02 at night to 6 in the twilight) blends on a log scale.
function blendStates(a, b, t, out) {
  for (const k of COLOR_KEYS) out[k].copy(a[k]).lerp(b[k], t);
  for (const k of AMOUNT_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  out.skyExposure = a.skyExposure * Math.pow(b.skyExposure / a.skyExposure, t);
  out.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
  out.moonIntensity = a.moonIntensity + (b.moonIntensity - a.moonIntensity) * t;
  out.sunElevation = a.sunElevation + (b.sunElevation - a.sunElevation) * t;
  out.night = a.night + (b.night - a.night) * t;
  slerpDirection(a.sunDir, b.sunDir, t, out.sunDir);
  slerpDirection(a.moonDir, b.moonDir, t, out.moonDir);
  if (a.moon === b.moon) {
    slerpDirection(a.lightDir, b.lightDir, t, out.lightDir);
    out.lightIntensity = a.lightIntensity + (b.lightIntensity - a.lightIntensity) * t;
    out.moon = b.moon;
  } else {
    const from = t < 0.5 ? a : b;
    out.lightDir.copy(from.lightDir);
    out.lightIntensity = from.lightIntensity * Math.abs(1 - 2 * t);
    out.moon = from.moon;
  }
  return out;
}

const scratchFrom = lightingState();
const scratchTo = lightingState();

function skyDirectionOf({ elevation, bearing }) {
  return skyDirection(elevation, bearing);
}

// The sun, and the moon opposite it, follow the clock; the rest of the sky blends between the two nearest keyframes.
// The sun lights the city until it sets, the moon from then on: the direct light fades out and back in between them,
// rather than swinging round the sky with every shadow.
function stateAtHour(hour, out) {
  const { from, to, t } = timelineSegment(KEYFRAMES, hour);
  blendStates(presetState(TIME_PRESETS[from.id], scratchFrom), presetState(TIME_PRESETS[to.id], scratchTo), t, out);
  const sun = solarPosition(hour);
  out.sunElevation = sun.elevation;
  out.night = nightFactorForSun(sun.elevation);
  out.sunDir.copy(skyDirectionOf(sun));
  out.moonDir.copy(skyDirectionOf(moonPosition(hour)));
  out.moon = sun.elevation <= SUN_SET_ELEVATION;
  if (!out.moon) {
    out.lightDir.copy(out.sunDir);
    out.lightIntensity = out.sunIntensity * ramp(SUN_SET_ELEVATION, 3, sun.elevation);
  } else {
    out.lightDir.copy(out.moonDir);
    out.lightIntensity = out.moonIntensity;
  }
  return out;
}

const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const OVERCAST_TINT = [0.94, 0.97, 1.03];
const GRAYED_COLOR_KEYS = ['lightColor', 'hemiSky', 'skyTop', 'skyHorizon', 'fogColor', 'glowZenith', 'glowHorizon'];
const grayColor = new THREE.Color();

// The weather on top of the time of day: cloud cover, a grey diffuse light in place of the sun, haze, wet streets
function applyWeather(s, w) {
  const cover = (base, overcast) => (w.cloud <= 0.5 ? base * (0.15 + 1.7 * w.cloud) : base + (overcast - base) * (w.cloud - 0.5) * 2);
  s.cloudCoverage = cover(s.cloudCoverage, 0.95);
  s.cloudDensity = cover(s.cloudDensity, 0.9);
  const dimming = 1 - 0.92 * w.gray;
  s.lightIntensity *= dimming;
  s.sunIntensity *= dimming;
  for (const k of GRAYED_COLOR_KEYS) {
    grayColor.setRGB(luma(s[k]) * OVERCAST_TINT[0], luma(s[k]) * OVERCAST_TINT[1], luma(s[k]) * OVERCAST_TINT[2]);
    s[k].lerp(grayColor, w.gray * 0.82);
  }
  s.hemiIntensity *= 1 + 0.45 * w.gray * (1 - s.night);
  s.envIntensity *= 1 + 0.25 * w.gray;
  s.fogDensity *= 1 + 1.2 * w.gray + 2.2 * w.rain;
  s.mieCoefficient += 0.03 * w.gray;
  s.roadWetness += (Math.max(s.roadWetness, 0.95) - s.roadWetness) * w.rain;
  s.night = Math.max(s.night, w.gray * 0.2);
  return s;
}

class LightingSystem {
  constructor(scene, renderer = null) {
    this.scene = scene;
    this.activePresetId = 'golden';
    this.hour = TIME_PRESETS.golden.hour;
    this.hoursPerSecond = 0;
    // What is shown, and a change of time of day under way (blending `from` into `to`)
    this.base = lightingState();
    this.state = lightingState();
    this.from = lightingState();
    this.to = lightingState();
    this.transition = null;
    this.weatherId = 'partly';
    this.weather = { ...WEATHER.partly };
    this.weatherTarget = { ...WEATHER.partly };
    this.bakedHour = NaN;
    this.bakedAt = -Infinity;
    this.dirty = true;

    SunLight.registerNode(SunLightNode);

    this.scene.fog = new THREE.FogExp2(0xdcc5ae, 0.00024);
    // Leave scene.background = null because SkyMesh renders the 360° sky dome, and setting
    // a THREE.Color on scene.background sets forceClear=true in WebGPURenderer's Background.update,
    // which would otherwise clear Cascade 0 when rendering Cascade 1 in SunShadowNode!
    this.scene.background = null;

    // Physical Preetham SkyMesh + Beer-Powder Clouds (from three/addons/objects/SkyMesh.js). Its unit box must contain
    // the camera wherever it flies over the estuary (it renders at the far plane
    // whatever its size)
    this.sky = new SkyMesh();
    this.sky.scale.setScalar(200000);
    this.sky.rayleigh.value = RAYLEIGH;
    this.sky.mieCoefficient.value = TIME_PRESETS.golden.mieCoefficient;
    this.sky.mieDirectionalG.value = MIE_DIRECTIONAL_G;
    this.sky.cloudScale.value = 0.00018;
    this.sky.cloudSpeed.value = 0.000015;
    this.sky.cloudCoverage.value = 0.36;
    this.sky.cloudDensity.value = 0.38;
    this.sky.cloudElevation.value = 0.52;

    // Calibrate SkyMesh raw radiance (EE=1000 * 0.04) into standard exposure=1.0 HDR range
    this.uSkyExposure = uniform(0.148);
    this.uNightFactor = uniform(0.0);
    this.uOvercast = uniform(0.0);
    this.uStarVisibility = uniform(0.0);
    this.uMoonVisibility = uniform(0.0);
    this.uMoonDir = uniform(new THREE.Vector3(0, 1, 0));
    this.uStarRotation = uniform(new THREE.Matrix3());
    this.uShowNightSky = uniform(1.0);
    this.uRiverHaze = uniform(0.8).setGroup(renderGroup);
    // The direct light the aerial haze scatters (see createAerialFogNode). The fog's uniforms are in every material: shared
    // (renderGroup) they are uploaded once a render, not into every object's own uniforms whenever they change
    this.uHazeSunDir = uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup);
    this.uHazeSunColor = uniform(new THREE.Color(0x000000)).setGroup(renderGroup);
    // The sky light SkyMesh leaves out, added under it: its single scattering misses the light scattered more than once,
    // the blue that fills the sky away from a low sun and the twilight sky, and the night sky is light-polluted
    // (a dull warm glow along the horizon, darker overhead)
    this.uGlowZenith = uniform(new THREE.Color(0x000000));
    this.uGlowHorizon = uniform(new THREE.Color(0x000000));
    this.nightSky = createNightSky({
      moonDir: this.uMoonDir,
      starRotation: this.uStarRotation,
      starVisibility: this.uStarVisibility.mul(this.uShowNightSky),
      moonVisibility: this.uMoonVisibility.mul(this.uShowNightSky)
    });
    const rawSkyNode = this.sky.material.colorNode;
    this.sky.material.colorNode = Fn(() => {
      const raw = rawSkyNode;
      const viewDir = normalize(positionWorld.sub(cameraPosition));
      const exposed = raw.rgb.mul(this.uSkyExposure);
      const exposedLuma = dot(exposed, vec3(0.2126, 0.7152, 0.0722));
      const overcastCol = vec3(exposedLuma).mul(vec3(0.94, 0.97, 1.03)).mul(float(1.0).sub(this.uOvercast.mul(0.12)));
      const dayCol = mix(exposed, overcastCol, this.uOvercast.mul(0.88));
      const down = float(1.0).sub(max(viewDir.y, 0.0));
      const glow = mix(this.uGlowZenith, this.uGlowHorizon, down.mul(down).mul(down).mul(down));
      const stars = this.nightSky(viewDir);
      const finalSky = dayCol.mul(float(1.0).sub(this.uNightFactor)).add(glow).add(stars);
      return vec4(finalSky, float(1.0));
    })();

    this.scene.add(this.sky);

    // Reuse the environment scene and PMREM generator when the lighting preset changes.
    this.pmremGenerator = renderer ? new THREE.PMREMGenerator(renderer) : null;
    this.envScene = new THREE.Scene();
    this.envRenderTarget = null;

    // Two-cascade sunlight (the moon at night) points from its position toward the origin; no target object is needed.
    this.sunLight = new SunLight(TIME_PRESETS.golden.lightColor, TIME_PRESETS.golden.lightIntensity);
    this.sunLight.position.copy(skyDirectionOf(solarPosition(TIME_PRESETS.golden.hour)));
    this.sunLight.castShadow = true;
    // Two cascades share a 4096x2048 atlas (2048px tiles), cutting shadow-map texel fill by 56% vs 3072px tiles.
    const tile = 2048;
    this.sunLight.shadow.mapSize.set(tile, tile);
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 220;
    // Suppress shadow acne along the surface normal in world units
    // so short casters like cars, curbs, tree trunks, and pedestrians keep crisp contact shadows
    this.sunLight.shadow.normalBias = 0.05;
    // SunLightShadow raises its caster ceiling by camera.far (220 m), which slices tall skyscrapers (up to One WTC
    // at 541 m) when their shadows reach several blocks downstream. Shift each cascade camera upstream along its
    // local +Z (sun) axis so every tower stays in front of the cascade near plane, for suns down to 5°
    // (a 550 m tower's shadow then reaches 6.3 km).
    const origUpdateMatrices = this.sunLight.shadow.updateMatrices;
    this.sunLight.shadow.updateMatrices = function (light, viewCamera) {
      if (viewCamera === undefined) return;
      origUpdateMatrices.call(this, light, viewCamera);
      const extra = Math.ceil(550 / Math.max(SHADOW_MIN_SUN_Y, this.getCamera(0).matrixWorld.elements[9]));
      for (let i = 0; i < this.getViewportCount(); i++) {
        const cam = this.getCamera(i);
        cam.translateZ(extra);
        cam.far += extra;
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld();
        this._updateMatrix(cam, this._matrices[i], this._frustums[i], this._viewports[i]);
      }
    };
    this.scene.add(this.sunLight);

    // Subtle Hemisphere Sky + Warm Terracotta/Limestone Ground Bounce Fill
    // (Kept intentionally lower than sunLight so urban canyon shadows remain deep and crisp)
    this.hemiLight = new THREE.HemisphereLight(0x9abbe6, 0xc88a62, 1.05);
    this.hemiLight.position.set(0, 300, 0);
    this.scene.add(this.hemiLight);

    this.applyPreset('golden');

    // Sky-matched aerial perspective (replaces the flat FogExp2 colour): distant surfaces fade into the baked sky
    // radiance just above the horizon in their view direction (sun glow included), through an exponential haze layer
    // so helicopter / observatory views stay clearer than the horizon.
    this.uFogDensity = uniform(TIME_PRESETS.golden.fogDensity).setGroup(renderGroup);
    this.uFogHeight = uniform(900.0).setGroup(renderGroup);
    if (this.envRenderTarget) this.scene.fogNode = this.createAerialFogNode();
  }

  createAerialFogNode() {
    const toFrag = positionWorld.sub(cameraPosition);
    const dist = length(toFrag);
    const dir = toFrag.div(max(dist, 0.001));
    const horizonDir = normalize(vec3(dir.x, max(dir.y, 0.015), dir.z));
    const skyColor = pmremTexture(this.envRenderTarget.texture, horizonDir, float(0.0)).rgb;
    // Mean haze density exp(-y / H) along the ray between the fragment and the camera
    const H = this.uFogHeight;
    const ya = max(positionWorld.y, 0.0);
    const yb = max(cameraPosition.y, 0.0);
    const dy = yb.sub(ya);
    const ea = exp(ya.div(H).negate());
    const eb = exp(yb.div(H).negate());
    const meanDensity = select(abs(dy).greaterThan(1.0), ea.sub(eb).mul(H).div(dy), ea);
    const towardRiver = smoothstep(0.1, -0.75, dir.z).mul(exp(ya.div(70.0).negate()));
    const tau = this.uFogDensity.mul(dist).mul(meanDensity).mul(float(1.0).add(this.uRiverHaze.mul(towardRiver)));
    const factor = float(1.0).sub(exp(tau.mul(tau).negate()));
    // Sunlight the haze along the view ray scatters toward the eye, with the sky's own forward-peaked Mie phase
    // (Henyey-Greenstein): the air glows down a street that faces a low sun, from a few hundred metres on
    const g = MIE_DIRECTIONAL_G;
    const k = float(1 + g * g).sub(dot(dir, this.uHazeSunDir).mul(2 * g));
    const phase = inverseSqrt(k.mul(k).mul(k)).mul((1 - g * g) / (4 * Math.PI));
    // Further out the sky-coloured fog takes over, which carries the sun's glow already
    const inscatter = this.uHazeSunColor.mul(phase).mul(float(1.0).sub(exp(tau.negate()))).mul(float(1.0).sub(factor));
    return Fn(() => vec4(mix(output.rgb, skyColor, factor).add(inscatter), output.a))();
  }

  bakeEnvironmentMap() {
    if (!this.pmremGenerator) return;
    // Bake physical SkyMesh (without solar disc) into scene.environment for realistic canyon IBL.
    // Reuses a single RenderTarget so texture identity never changes.
    this.sky.showSunDisc.value = 0;
    this.uShowNightSky.value = 0;
    this.envScene.add(this.sky);
    this.envRenderTarget = this.pmremGenerator.fromScene(this.envScene, 0, 0.1, 100, {
      renderTarget: this.envRenderTarget
    });
    this.scene.environment = this.envRenderTarget.texture;
    this.sky.showSunDisc.value = 1 - this.weather.gray;
    this.uShowNightSky.value = 1;
    this.scene.add(this.sky);
  }

  // The time of day is a clock hour; the named presets are the hours the sky is keyed on
  setHour(hour) {
    this.hour = ((hour % 24) + 24) % 24;
    this.activePresetId = nearestKeyframe(KEYFRAMES, this.hour).id;
    this.transition = null;
    this.dirty = true;
  }

  // Switch to a time of day at once
  applyPreset(presetId) {
    const p = TIME_PRESETS[presetId] || TIME_PRESETS.golden;
    this.setHour(p.hour);
    this.activePresetId = p.id;
    this.refresh(true);
  }

  // Change to a time of day over `seconds`, from whatever is shown (even partway through another change)
  transitionTo(presetId, seconds = 2) {
    const p = TIME_PRESETS[presetId] || TIME_PRESETS.golden;
    if (this.activePresetId === p.id && !this.transition && Math.abs(this.hour - p.hour) < 1e-6) return;
    if (!(seconds > 0) || !this.envRenderTarget) {
      this.applyPreset(p.id);
      return;
    }
    this.activePresetId = p.id;
    this.hour = p.hour;
    blendStates(this.base, this.base, 0, this.from);
    stateAtHour(p.hour, this.to);
    this.transition = { start: performance.now(), seconds, baked: -Infinity };
  }

  setWeather(weatherId, instant = false) {
    const target = WEATHER[weatherId] || WEATHER.partly;
    this.weatherId = WEATHER[weatherId] ? weatherId : 'partly';
    Object.assign(this.weatherTarget, target);
    if (instant) {
      Object.assign(this.weather, target);
      this.refresh(true);
    }
    this.dirty = true;
  }

  // Days that run by themselves: `dayMinutes` of real time for 24 hours
  setDayLength(dayMinutes) {
    this.hoursPerSecond = dayMinutes > 0 ? 24 / (dayMinutes * 60) : 0;
  }

  // The 0..1 amount of night that lamps and lit windows key off: 0 in daylight, 1 once the sun is well below the horizon
  get night() {
    return this.state.night;
  }

  get rainAmount() {
    return this.weather.rain;
  }

  get overcastAmount() {
    return this.weather.gray;
  }

  // The sky as it is now, for what else in the world lives by it (lamps, windows, sound, post-processing)
  skyState() {
    return {
      hour: this.hour,
      night: this.state.night,
      sunElevation: this.state.sunElevation,
      rain: this.weather.rain,
      overcast: this.weather.gray,
      weather: this.weatherId,
      timeId: this.activePresetId,
      timeline: timelineSegment(KEYFRAMES, this.hour)
    };
  }

  refresh(bake) {
    stateAtHour(this.hour, this.base);
    applyWeather(blendStates(this.base, this.base, 0, this.state), this.weather);
    this.applyState(this.state, bake);
    this.bakedHour = this.hour;
    this.dirty = false;
  }

  applyState(s, bake = true) {
    // The directional light is the sun by day and the moon once the sun has set
    this.sunLight.color.copy(s.lightColor);
    this.sunLight.intensity = s.lightIntensity;
    this.sunLight.position.copy(s.lightDir);
    this.sunLight.updateMatrixWorld();
    this.uHazeSunDir.value.copy(s.lightDir);
    // halved: the term can't tell sunlit air from the air in the towers' shadow, which is much of a low view ray
    this.uHazeSunColor.value.copy(s.lightColor).multiplyScalar(s.lightIntensity * 0.5);

    this.hemiLight.color.copy(s.hemiSky);
    this.hemiLight.groundColor.copy(s.hemiGround);
    this.hemiLight.intensity = s.hemiIntensity;

    this.scene.fog.color.copy(s.fogColor);
    this.scene.fog.density = s.fogDensity;
    if (this.uFogDensity) this.uFogDensity.value = s.fogDensity;
    this.uRiverHaze.value = 0.7 + 0.5 * (1 - s.night) * (1 - this.weather.gray) + 0.6 * this.weather.gray;

    // Update physical Preetham SkyMesh uniforms
    this.sky.mieCoefficient.value = s.mieCoefficient;
    this.sky.cloudCoverage.value = s.cloudCoverage;
    this.sky.cloudDensity.value = s.cloudDensity;
    const skySun = this.sky.sunPosition.value.copy(s.sunDir);
    if (skySun.y < SKY_SUN_MIN_Y) {
      const k = Math.sqrt(1 - SKY_SUN_MIN_Y * SKY_SUN_MIN_Y) / Math.hypot(skySun.x, skySun.z);
      skySun.set(skySun.x * k, SKY_SUN_MIN_Y, skySun.z * k);
    }
    this.sky.showSunDisc.value = 1 - this.weather.gray;
    this.uSkyExposure.value = s.skyExposure;
    this.uNightFactor.value = s.nightFactor;
    this.uOvercast.value = this.weather.gray;
    this.uGlowZenith.value.copy(s.glowZenith);
    this.uGlowHorizon.value.copy(s.glowHorizon);

    const clearSky = (1 - this.weather.gray) * (1 - 0.5 * s.cloudCoverage);
    this.uStarVisibility.value = (1 - ramp(-14, -3, s.sunElevation)) * clearSky;
    this.uMoonVisibility.value = (1 - ramp(-12, 0, s.sunElevation)) * clearSky;
    this.uMoonDir.value.copy(s.moonDir);
    this.uStarRotation.value.copy(starRotationAt(this.hour));

    // The faked reflections glint with the direct light, dimmed with it (none in the twilight)
    cityUniforms.uSunColor.value.copy(s.lightColor).multiplyScalar(Math.min(1, s.lightIntensity));
    cityUniforms.uSkyTopColor.value.copy(s.skyTop);
    cityUniforms.uSkyHorizonColor.value.copy(s.skyHorizon);
    cityUniforms.uSkySunDir.value.copy(s.lightDir);
    cityUniforms.uInteriorGlow.value = s.interiorGlow;
    cityUniforms.uRoadWetness.value = s.roadWetness;
    cityUniforms.uCanyonBounce.value = s.canyonBounce;
    cityUniforms.uNight.value = s.night;
    if (cityUniforms.uHour) cityUniforms.uHour.value = this.hour;

    this.scene.environmentIntensity = s.envIntensity;
    if (bake) this.bakeEnvironmentMap();
  }

  advanceWeather(dt) {
    let moving = false;
    for (const key of Object.keys(this.weather)) {
      const delta = this.weatherTarget[key] - this.weather[key];
      if (delta === 0) continue;
      const step = dt / WEATHER_SECONDS;
      this.weather[key] = Math.abs(delta) <= step ? this.weatherTarget[key] : this.weather[key] + Math.sign(delta) * step;
      moving = true;
    }
    return moving;
  }

  update(focusPos, dt = 0) {
    const now = performance.now();
    const weatherMoving = this.advanceWeather(dt);
    if (this.transition) {
      // eased in and out. Baking the sky's environment map (the fog's colour too) takes a few ms of GPU time: during a
      // change it is baked 15 times a second, and on arrival
      const t = Math.min(1, (now - this.transition.start) / (this.transition.seconds * 1000));
      const bake = t >= 1 || now - this.transition.baked >= 1000 / 15;
      blendStates(this.from, this.to, t * t * (3 - 2 * t), this.base);
      applyWeather(blendStates(this.base, this.base, 0, this.state), this.weather);
      this.applyState(this.state, bake);
      if (bake) this.transition.baked = now;
      if (t >= 1) this.transition = null;
    } else {
      if (this.hoursPerSecond > 0) {
        this.hour = (this.hour + this.hoursPerSecond * dt) % 24;
        this.activePresetId = nearestKeyframe(KEYFRAMES, this.hour).id;
        this.dirty = true;
      }
      if (this.dirty || weatherMoving) {
        const changed = Math.abs(this.hour - this.bakedHour) > 0.02 || weatherMoving || this.dirty;
        const bake = changed && now - this.bakedAt >= ENVIRONMENT_BAKE_INTERVAL_MS;
        stateAtHour(this.hour, this.base);
        applyWeather(blendStates(this.base, this.base, 0, this.state), this.weather);
        this.applyState(this.state, bake);
        if (bake) {
          this.bakedAt = now;
          this.bakedHour = this.hour;
        }
        this.dirty = bake ? weatherMoving || this.hoursPerSecond > 0 : true;
      }
    }

    // SunLightShadow automatically fits & texel-snaps its 2 cascades to the view camera frustum
    // every frame inside SunShadowNode.renderShadow(), splitting [near, far] halfway between a uniform and a
    // logarithmic split (the near cascade ends at ~far / 4). Keep far at 300 m at street level so the near cascade
    // stays sharp, and expand it with altitude (helicopter / observatory) so shadows reach all the way down to street level.
    const altitude = focusPos && Number.isFinite(focusPos.y) ? Math.max(0, focusPos.y) : 0;
    this.sunLight.shadow.camera.far = Math.max(220, Math.min(600, 200 + altitude * 1.5));
  }
}

export { LightingSystem };
