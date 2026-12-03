import { createSynthResources, setControlRate } from './audio-synthesis.js';
import { createEventResources, playEvent, createWindVoice, createCooVoice } from './audio-events.js';
import { CityAudioSources } from './audio-sources.js';
import { CityAcoustics } from './audio-acoustics.js';
import { createRainVoice } from './rain-audio.js';
import { createEngineVoice } from './drive-audio.js';

const COO_RANGE = 30;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (param, value, now, time = 0.035, immediate = false) => {
  param.cancelScheduledValues(now);
  if (immediate) param.setValueAtTime(value, now);
  else param.setTargetAtTime(value, now, time);
};

// Direct sound is muffled behind buildings; the shared reflection path keeps some diffuse sound around corners.
// All voices share one short convolution and the existing collision grid, with no mesh traversal or per-voice reverb.
class SpatialEmitter {
  constructor(context, dry, reflections, acoustics, refDistance, height = 0, directional = false) {
    this.height = height;
    this.acoustics = acoustics;
    this.nextObstruction = 0;
    this.obstruction = 0;
    this.input = context.createGain();
    this.input.gain.value = 0;
    this.filter = context.createBiquadFilter();
    setControlRate(this.filter.frequency, this.filter.detune, this.filter.Q, this.filter.gain);
    this.filter.type = 'lowpass';
    this.filter.Q.value = 0.5;
    this.panner = context.createPanner();
    setControlRate(
      this.panner.positionX, this.panner.positionY, this.panner.positionZ,
      this.panner.orientationX, this.panner.orientationY, this.panner.orientationZ
    );
    this.panner.panningModel = 'HRTF';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = refDistance;
    this.panner.rolloffFactor = 1.15;
    this.panner.maxDistance = 500;
    if (directional) {
      this.panner.coneInnerAngle = 120;
      this.panner.coneOuterAngle = 260;
      this.panner.coneOuterGain = 0.6;
    }
    this.direct = context.createGain();
    this.input.connect(this.filter).connect(this.panner);
    this.panner.connect(this.direct).connect(dry);
    this.panner.connect(reflections);
  }

  update(source, listener, now, range = 160, snap = false, immediate = false) {
    const y = source.y + this.height;
    const distance = Math.hypot(source.x - listener.x, y - listener.y, source.z - listener.z);
    smooth(this.panner.positionX, source.x, now, 0.035, snap);
    smooth(this.panner.positionY, y, now, 0.035, snap);
    smooth(this.panner.positionZ, source.z, now, 0.035, snap);
    if (this.panner.coneOuterAngle < 360 && Number.isFinite(source.heading)) {
      smooth(this.panner.orientationX, Math.sin(source.heading), now);
      smooth(this.panner.orientationZ, Math.cos(source.heading), now);
    }
    if (snap || now >= this.nextObstruction) {
      this.obstruction = this.acoustics.obstruction(source, listener, this.height);
      this.nextObstruction = now + 0.28 + (Math.abs(source.seed || 0) % 1) * 0.12;
    }
    const fade = clamp((range - distance) / (range * 0.3), 0, 1);
    smooth(this.input.gain, (source.gain ?? 1) * fade * fade * (3 - 2 * fade), now, 0.035, immediate);
    smooth(this.direct.gain, 1 - this.obstruction * 0.78, now, 0.12, immediate);
    const airCutoff = 1800 + 14000 * Math.exp(-distance / 70);
    smooth(this.filter.frequency, airCutoff * Math.pow(0.065, this.obstruction), now, 0.12, immediate);
    return distance;
  }

  dispose() {
    this.input.disconnect();
    this.filter.disconnect();
    this.panner.disconnect();
    this.direct.disconnect();
  }
}

class CityAudioSystem {
  constructor(simulation, { onStateChange = () => {} } = {}) {
    this.sources = new CityAudioSources(simulation);
    this.pigeonSounds = simulation.pigeonSounds || { coo: null, scatters: [] };
    this.coo = null;
    this.cooSource = { x: 0, y: 0, z: 0, gain: 0, seed: 0 };
    this.cooHeardAt = 0;
    this.acoustics = new CityAcoustics(simulation.controllerManager);
    this.onStateChange = onStateChange;
    this.context = null;
    this.ready = false;
    this.disposed = false;
    this.supported = !!(globalThis.AudioContext || globalThis.webkitAudioContext);
    this.enabled = true;
    try { this.enabled = localStorage.getItem('almada-sound') !== 'off'; } catch { /* Private browsing. */ }
    const smallDevice = navigator.hardwareConcurrency <= 4 || matchMedia('(pointer: coarse)').matches;
    this.limits = smallDevice ? { events: 5 } : { events: 8 };
    this.events = [];
    this.states = new WeakMap();
    this.listener = { x: 0, y: 0, z: 0 };
    this.haveListener = false;
    this.accumulator = 0;
    this.windParams = { speed: 0, altitude: 0, night: 0, traffic: 0, enclosure: 0 };
    this.footPosition = { x: 0, y: 0, z: 0, seed: 0 };
    this.onGesture = (event) => {
      if (event.type === 'keydown' && (event.repeat || event.metaKey || event.ctrlKey || /INPUT|TEXTAREA|SELECT/.test(event.target?.tagName))) return;
      if (this.enabled) this.unlock();
    };
    this.onVisibility = () => {
      this.reset();
      if (document.hidden) this.suspend();
      else if (this.enabled && this.context) this.unlock();
    };
    // Keep gesture handlers: iOS can interrupt a previously running context, and resuming may need another tap.
    document.addEventListener('pointerdown', this.onGesture, { passive: true });
    document.addEventListener('keydown', this.onGesture);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  unlock() {
    if (!this.supported || !this.enabled || this.disposed || document.hidden) return;
    try {
      if (!this.context) this.initialize();
      if (this.context.state !== 'running') {
        this.context.resume().then(() => {
          if (!this.enabled || document.hidden || this.disposed) return this.suspend();
          this.onStateChange();
        }).catch(() => {}); // A later user gesture can retry autoplay/interruption failures.
      }
    } catch (error) {
      console.warn('[audio] Unable to initialize sound', error);
      this.supported = false;
      this.context?.close().catch(() => {});
      this.onStateChange();
    }
  }

  initialize() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    const context = this.context = new Context({ latencyHint: 'interactive' });
    const listener = context.listener;
    setControlRate(
      listener.positionX, listener.positionY, listener.positionZ,
      listener.forwardX, listener.forwardY, listener.forwardZ,
      listener.upX, listener.upY, listener.upZ
    );
    this.resources = createEventResources(context, createSynthResources(context));
    this.mix = context.createGain();
    this.compressor = context.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 6;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.22;
    this.master = context.createGain();
    this.master.gain.value = 0;
    this.mix.connect(this.compressor).connect(this.master).connect(context.destination);
    this.reflections = context.createGain();
    this.reflections.gain.value = 0.02;
    this.reverb = context.createConvolver();
    this.reverb.normalize = false;
    this.reverb.buffer = this.resources.impulse;
    this.reflectionFilter = context.createBiquadFilter();
    setControlRate(this.reflectionFilter.frequency, this.reflectionFilter.detune, this.reflectionFilter.Q, this.reflectionFilter.gain);
    this.reflectionFilter.type = 'lowpass';
    this.reflectionFilter.frequency.value = 2400;
    this.reflectionFilter.Q.value = 0.5;
    this.reflections.connect(this.reverb).connect(this.reflectionFilter).connect(this.mix);
    this.wind = createWindVoice(context, this.resources, this.mix);
    this.rain = createRainVoice(context, this.mix);
    this.engine = createEngineVoice(context, this.mix);
    context.onstatechange = () => this.onStateChange();
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    try { localStorage.setItem('almada-sound', this.enabled ? 'on' : 'off'); } catch { /* Storage is optional. */ }
    if (this.enabled) this.unlock();
    else {
      this.reset();
      this.suspend();
    }
    this.onStateChange();
  }

  suspend() {
    if (!this.context || this.context.state === 'closed') return;
    // Visibility/mute can change again while suspend is pending. Reconcile after it settles so a rapid unmute
    // cannot leave an enabled system suspended merely because resume saw the old 'running' state.
    return this.context.suspend().then(() => {
      if (this.enabled && !document.hidden && !this.disposed) this.unlock();
    }).catch(() => {});
  }

  reset() {
    this.disposeCoo();
    for (const event of this.events) { event.voice.dispose(true); event.emitter.dispose(); }
    this.events.length = 0;
    this.states = new WeakMap();
    this.haveListener = false;
    this.accumulator = 0;
    if (this.master) {
      this.master.gain.cancelScheduledValues(this.context.currentTime);
      this.master.gain.setValueAtTime(0, this.context.currentTime);
    }
  }

  disposeCoo() {
    if (!this.coo) return;
    this.coo.voice.dispose();
    this.coo.emitter.dispose();
    this.coo = null;
  }

  updatePigeons(now) {
    const { coo, scatters } = this.pigeonSounds;
    if (coo) {
      Object.assign(this.cooSource, coo);
      this.cooHeardAt = now;
      if (!this.coo) {
        const emitter = new SpatialEmitter(this.context, this.mix, this.reflections, this.acoustics, 1.8, 0, false);
        this.coo = { emitter, voice: createCooVoice(this.context, this.resources, emitter.input) };
      }
    } else this.cooSource.gain = 0;
    if (this.coo && !coo && now - this.cooHeardAt > 1.5) this.disposeCoo();
    this.coo?.emitter.update(this.cooSource, this.listener, now, COO_RANGE);
    for (const scatter of scatters.splice(0)) this.emit('flutter', scatter, { seed: scatter.time * 1000 });
  }

  state(source, now) {
    let state = this.states.get(source.id);
    if (!state) {
      const hash = Math.sin(source.seed * 127.1 + 311.7) * 43758.5453;
      const variation = hash - Math.floor(hash);
      state = { variation, phase: source.phase, grounded: source.grounded, x: source.x, z: source.z,
        stepSequence: 0 };
      this.states.set(source.id, state);
    }
    return state;
  }

  removeEvent(index) {
    const event = this.events[index];
    event.voice.dispose(true);
    event.emitter.dispose();
    this.events.splice(index, 1);
  }

  emit(kind, source, options = {}) {
    if (!this.ready || !this.enabled || this.context?.state !== 'running') return false;
    const now = this.context.currentTime;
    const range = options.range ?? 22;
    if (Math.hypot(source.x - this.listener.x, source.y - this.listener.y, source.z - this.listener.z) > range) return false;
    if (this.events.length >= this.limits.events) return false;
    const emitter = new SpatialEmitter(this.context, this.mix, this.reflections, this.acoustics, 1.8, 0, false);
    emitter.update(source, this.listener, now, range, true, false);
    const voice = playEvent(this.context, this.resources, kind, emitter.input, { seed: source.seed, ...options });
    this.events.push({ kind, voice, emitter, id: source.id, range, position: { ...source } });
    return true;
  }

  update(dt, elapsed, camera, night = false, rain = 0) {
    if (!this.ready || !this.enabled || this.context?.state !== 'running' || document.hidden) return;
    this.accumulator += dt;
    if (this.accumulator < 0.1) return;
    dt = Math.min(this.accumulator, 0.25);
    this.accumulator %= 0.1;
    const now = this.context.currentTime;
    const position = camera.position;
    if (this.haveListener && Math.hypot(position.x - this.listener.x, position.y - this.listener.y, position.z - this.listener.z) > 60) this.reset();
    this.listener.x = position.x; this.listener.y = position.y; this.listener.z = position.z;
    camera.updateMatrixWorld();
    const m = camera.matrixWorld.elements;
    const listener = this.context.listener;
    if (listener.positionX) {
      const values = [position.x, position.y, position.z, -m[8], -m[9], -m[10], m[4], m[5], m[6]];
      const params = [listener.positionX, listener.positionY, listener.positionZ, listener.forwardX, listener.forwardY,
        listener.forwardZ, listener.upX, listener.upY, listener.upZ];
      for (let i = 0; i < params.length; i++) {
        if (this.haveListener) smooth(params[i], values[i], now, 0.025);
        else params[i].setValueAtTime(values[i], now);
      }
    } else {
      listener.setPosition(position.x, position.y, position.z);
      listener.setOrientation(-m[8], -m[9], -m[10], m[4], m[5], m[6]);
    }
    this.haveListener = true;
    this.acoustics.update(this.listener, now);
    const enclosure = this.acoustics.enclosure;
    smooth(this.reflections.gain, 0.02 + enclosure * 0.22, now, 0.4);
    smooth(this.reflectionFilter.frequency, 2400 + enclosure * 3400, now, 0.4);
    smooth(this.master.gain, 0.65, now, 0.12);
    const sources = this.sources.collect(this.listener, elapsed);
    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i];
      if (now >= event.voice.endTime) this.removeEvent(i);
      else event.emitter.update(event.position, this.listener, now, event.range);
    }
    for (const source of sources.people) {
      const state = this.state(source, now);
      const moved = Math.hypot(source.x - state.x, source.z - state.z);
      if (source.grounded && moved < 3 && Number.isFinite(state.phase)) {
        for (let foot = 0; foot < 2; foot++) {
          // The rig plants each foot when its phase wraps, including different stride lengths and running gaits.
          const offset = foot * 0.5;
          const planted = (source.phase + offset) % 1 < (state.phase + offset) % 1;
          if ((planted && source.speed > 0.2) || (!state.grounded && foot === 0)) {
            const position = this.footPosition;
            position.x = foot ? source.rightX : source.leftX;
            position.y = foot ? source.rightY : source.leftY;
            position.z = foot ? source.rightZ : source.leftZ;
            position.seed = source.seed;
            this.emit('footstep', position, { intensity: source.speed > 3 ? 0.65 : 0.4,
              seed: source.seed + state.stepSequence++, speed: source.speed });
          }
        }
      }
      state.phase = source.phase; state.grounded = source.grounded;
      state.x = source.x; state.z = source.z;
    }
    Object.assign(this.windParams, { speed: Math.min(sources.motion, 50), altitude: position.y, traffic: 0, night: night ? 1 : 0, enclosure });
    this.wind.update(this.windParams, now);
    this.rain.update(rain, enclosure, now);
    this.engine.update(sources.drive, now);
    this.updatePigeons(now);
  }

  splash() {
    if (!this.ready || !this.enabled || this.context?.state !== 'running') return;
    this.engine?.splash(this.context.currentTime);
  }

  dispose() {
    this.disposed = true;
    document.removeEventListener('pointerdown', this.onGesture);
    document.removeEventListener('keydown', this.onGesture);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.reset();
    this.wind?.dispose(true);
    this.rain?.dispose();
    this.engine?.dispose();
    this.disposeCoo();
    for (const node of [this.mix, this.compressor, this.master, this.reflections, this.reverb, this.reflectionFilter]) node?.disconnect();
    if (this.context) {
      this.context.onstatechange = null;
      this.context.close().catch(() => {});
    }
  }
}

export { CityAudioSystem };
