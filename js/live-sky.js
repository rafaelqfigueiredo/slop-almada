// The real sky over Almada, for the "Now" and "Live" options: the hour on the Lisbon clock, and today's weather
// from IPMA, the Portuguese weather service (open data, the Lisboa forecast: Almada faces it across the river).

const IPMA_FORECAST = 'https://api.ipma.pt/open-data/forecast/meteorology/cities/daily/1110600.json';

// The hour in Lisbon (Europe/Lisbon, summer time included), as a fraction: 14:30 is 14.5.
function lisbonHour(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (type) => +parts.find((p) => p.type === type).value;
  return get('hour') + get('minute') / 60;
}

// IPMA weather types (weather-type-classe.json) onto this world's four skies.
function weatherFromIpma(id) {
  if (id === 1) return 'clear';
  if ([2, 3, 25].includes(id)) return 'partly';
  if ([4, 5, 16, 17, 24, 26, 27].includes(id)) return 'overcast';
  if ((id >= 6 && id <= 15) || (id >= 18 && id <= 23) || id >= 28) return 'rain';
  return null;
}

// IPMA's wind classes (1 weak, 2 moderate, 3 strong, 4 very strong) as a 0..1 breeze.
const windFromClass = (c) => [0.25, 0.25, 0.5, 0.8, 1][c] ?? 0.3;

// Today's forecast: { weather, wind, tMin, tMax, date, typeId } or null when it can't be had.
async function fetchLiveWeather(fetchImpl = globalThis.fetch, today = new Date()) {
  try {
    const response = await fetchImpl(IPMA_FORECAST);
    if (!response.ok) return null;
    const { data } = await response.json();
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(today);
    const day = data.find((d) => d.forecastDate === date) || data[0];
    const weather = weatherFromIpma(day.idWeatherType);
    if (!weather) return null;
    return { weather, wind: windFromClass(day.classWindSpeed), tMin: +day.tMin, tMax: +day.tMax, date: day.forecastDate, typeId: day.idWeatherType };
  } catch {
    return null;
  }
}

export { lisbonHour, weatherFromIpma, windFromClass, fetchLiveWeather, IPMA_FORECAST };
