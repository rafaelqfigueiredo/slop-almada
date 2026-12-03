// The player car's voice: a small synthesized engine that climbs through gears, free-revs in
// the air, a tyre screech that follows lateral slip, and a one-shot splash for the Tejo.
// Continuous voices follow the wind/rain pattern (audio-events.js, rain-audio.js): built once,
// steered at the audio system's control rate with smoothed parameters.

const GEARS = [0, 8, 15, 24, 34, 48];
const IDLE_HZ = 38;
const NOISE_SECONDS = 2;

function noiseBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate * NOISE_SECONDS, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

// Engine pitch from road speed: rises through each gear and drops on the shift.
function engineRate(speed) {
  for (let gear = 1; gear < GEARS.length; gear++) {
    if (speed < GEARS[gear] || gear === GEARS.length - 1) {
      const t = Math.min(1, (speed - GEARS[gear - 1]) / (GEARS[gear] - GEARS[gear - 1]));
      return { gear, t };
    }
  }
  return { gear: GEARS.length - 1, t: 1 };
}

function createEngineVoice(context, output) {
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(output);

  const engineGain = context.createGain();
  engineGain.gain.value = 0;
  const engineFilter = context.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 320;
  engineFilter.Q.value = 1.2;
  engineGain.connect(engineFilter).connect(master);

  const osc = context.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = IDLE_HZ;
  const sub = context.createOscillator();
  sub.type = 'square';
  sub.frequency.value = IDLE_HZ / 2;
  const subGain = context.createGain();
  subGain.gain.value = 0.55;
  osc.connect(engineGain);
  sub.connect(subGain).connect(engineGain);
  osc.start();
  sub.start();

  const noise = noiseBuffer(context);
  const exhaust = context.createBufferSource();
  exhaust.buffer = noise;
  exhaust.loop = true;
  const exhaustFilter = context.createBiquadFilter();
  exhaustFilter.type = 'lowpass';
  exhaustFilter.frequency.value = 260;
  const exhaustGain = context.createGain();
  exhaustGain.gain.value = 0;
  exhaust.connect(exhaustFilter).connect(exhaustGain).connect(master);
  exhaust.start();

  const screech = context.createBufferSource();
  screech.buffer = noise;
  screech.loop = true;
  screech.playbackRate.value = 0.82;
  const screechFilter = context.createBiquadFilter();
  screechFilter.type = 'bandpass';
  screechFilter.frequency.value = 900;
  screechFilter.Q.value = 5.5;
  const screechGain = context.createGain();
  screechGain.gain.value = 0;
  screech.connect(screechFilter).connect(screechGain).connect(master);
  screech.start();

  const smooth = (param, value, now, time = 0.08) => param.setTargetAtTime(value, now, time);

  return {
    update(drive, now) {
      if (!drive) {
        smooth(master.gain, 0, now, 0.12);
        return;
      }
      smooth(master.gain, drive.sinking ? 0.25 : 1, now, 0.1);
      const { t } = engineRate(drive.speed);
      const rev = drive.airborne && drive.throttle > 0 ? 0.95 : t;
      const load = Math.max(0.22, drive.throttle * 0.9 + Math.min(0.5, drive.speed * 0.012));
      const hz = IDLE_HZ + rev * 88 + drive.throttle * 7;
      smooth(osc.frequency, hz, now, 0.045);
      smooth(sub.frequency, hz / 2, now, 0.045);
      smooth(engineGain.gain, 0.05 + load * 0.075, now);
      smooth(engineFilter.frequency, 240 + load * 780 + rev * 420, now);
      smooth(exhaustGain.gain, 0.02 + drive.throttle * 0.05, now);

      const skid = drive.airborne || drive.sinking ? 0 : Math.max(0, Math.min(1, (drive.slip - 1.1) / 3.5));
      smooth(screechGain.gain, skid * 0.16, now, 0.05);
      smooth(screechFilter.frequency, 760 + skid * 420 + drive.speed * 6, now);
    },

    splash(now) {
      const burst = context.createBufferSource();
      burst.buffer = noise;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, now);
      filter.frequency.exponentialRampToValueAtTime(260, now + 0.9);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.5, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
      burst.connect(filter).connect(gain).connect(output);
      burst.start(now);
      burst.stop(now + 1.2);
      burst.onended = () => {
        burst.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
    },

    dispose() {
      for (const source of [osc, sub, exhaust, screech]) {
        try { source.stop(); } catch { /* Already stopped. */ }
      }
      for (const node of [osc, sub, subGain, exhaust, exhaustFilter, exhaustGain, screech, screechFilter, screechGain, engineGain, engineFilter, master]) node.disconnect();
    }
  };
}

export { createEngineVoice, engineRate, GEARS };
