const TIME_IDS = ['dawn', 'sunrise', 'midday', 'golden', 'twilight', 'midnight', 'now'];
const WEATHER_IDS = ['clear', 'partly', 'overcast', 'rain', 'live'];

function parseClock(text) {
  const match = /^(\d{1,2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] || 0);
  if (hours > 23 || minutes > 59) return null;
  return hours + minutes / 60;
}

function parseSkyParams(search) {
  const params = new URLSearchParams(search);
  const timeText = (params.get('time') || '').toLowerCase();
  const weatherText = (params.get('weather') || '').toLowerCase();
  const cycleMinutes = Number(params.get('cycle'));
  const at = (params.get('at') || '').split(',').map(Number);
  return {
    presetId: TIME_IDS.includes(timeText) ? timeText : null,
    hour: parseClock(timeText),
    weather: WEATHER_IDS.includes(weatherText) ? weatherText : null,
    cycleMinutes: cycleMinutes > 0 ? cycleMinutes : 0,
    at: at.length >= 2 && at.every(Number.isFinite) ? { x: at[0], z: at[1], heading: at[2] ?? Math.PI } : null
  };
}

export { TIME_IDS, WEATHER_IDS, parseSkyParams };
