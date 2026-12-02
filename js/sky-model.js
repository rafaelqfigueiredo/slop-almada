const LATITUDE = 38.68;
const LONGITUDE = -9.15;
const UTC_OFFSET_HOURS = 1;
const MIDSUMMER_DAY_OF_YEAR = 172;
const DEG = Math.PI / 180;

function solarPosition(clockHour, dayOfYear = MIDSUMMER_DAY_OF_YEAR) {
  const declination = 23.44 * DEG * Math.sin(2 * Math.PI * (284 + dayOfYear) / 365);
  const solarHour = clockHour - UTC_OFFSET_HOURS + LONGITUDE / 15;
  const hourAngle = 15 * DEG * (solarHour - 12);
  const latitude = LATITUDE * DEG;
  const sinElevation = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle);
  const east = -Math.cos(declination) * Math.sin(hourAngle);
  const north = Math.sin(declination) * Math.cos(latitude) - Math.cos(declination) * Math.sin(latitude) * Math.cos(hourAngle);
  const bearing = (Math.atan2(east, north) / DEG + 360) % 360;
  return { elevation: Math.asin(sinElevation) / DEG, bearing };
}

function moonPosition(clockHour, dayOfYear = MIDSUMMER_DAY_OF_YEAR) {
  const sun = solarPosition(clockHour, dayOfYear);
  return { elevation: -sun.elevation, bearing: (sun.bearing + 180) % 360 };
}

function wrapHour(hour) {
  return ((hour % 24) + 24) % 24;
}

// The keyframes' hours are the clock times at which the named presets hold; a time between two blends them.
// hours[] must be ascending; the last wraps to the first through midnight.
function timelineSegment(keyframes, clockHour) {
  const hour = wrapHour(clockHour);
  const n = keyframes.length;
  let index = n - 1;
  for (let i = 0; i < n; i++) {
    if (keyframes[i].hour <= hour) index = i;
  }
  const from = keyframes[index];
  const to = keyframes[(index + 1) % n];
  const fromHour = from.hour > hour ? from.hour - 24 : from.hour;
  const toHour = to.hour <= fromHour ? to.hour + 24 : to.hour;
  return { from, to, t: (hour - fromHour) / (toHour - fromHour) };
}

function nearestKeyframe(keyframes, clockHour) {
  const { from, to, t } = timelineSegment(keyframes, clockHour);
  return t < 0.5 ? from : to;
}

const ramp = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// 0 in daylight, 1 once the sun is well below the horizon: what lamps and lit windows key off
function nightFactorForSun(sunElevation) {
  return 1 - ramp(-8, 3, sunElevation);
}

const WEATHER = {
  clear: { cloud: 0.08, gray: 0, rain: 0 },
  partly: { cloud: 0.5, gray: 0, rain: 0 },
  overcast: { cloud: 0.95, gray: 0.85, rain: 0 },
  rain: { cloud: 1, gray: 1, rain: 1 }
};

export { LATITUDE, solarPosition, moonPosition, wrapHour, timelineSegment, nearestKeyframe, nightFactorForSun, ramp, WEATHER };
