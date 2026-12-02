const LOOP_SECONDS = 4;

function createRainBuffer(context) {
  const buffer = context.createBuffer(2, context.sampleRate * LOOP_SECONDS, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      low += (white - low) * 0.5;
      data[i] = (white - low * 0.6) * (Math.random() < 0.0015 ? 2.2 : 1);
    }
  }
  return buffer;
}

// Steady rain on pavement and roofs: filtered noise, quieter and duller indoors
function createRainVoice(context, destination) {
  const source = context.createBufferSource();
  source.buffer = createRainBuffer(context);
  source.loop = true;
  const highpass = context.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 900;
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 7000;
  const gain = context.createGain();
  gain.gain.value = 0;
  source.connect(highpass).connect(lowpass).connect(gain).connect(destination);
  source.start();

  return {
    update(rain, enclosure, now) {
      gain.gain.setTargetAtTime(rain * 0.16 * (1 - 0.6 * enclosure), now, 0.8);
      lowpass.frequency.setTargetAtTime(7000 - 4200 * enclosure, now, 0.4);
    },
    dispose() {
      try { source.stop(); } catch { /* Already stopped. */ }
      for (const node of [source, highpass, lowpass, gain]) node.disconnect();
    }
  };
}

export { createRainVoice };
