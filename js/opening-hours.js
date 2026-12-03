import { CITY } from './city-geodata.js';

// Real opening hours (OpenStreetMap opening_hours) for the named shops: which hours of today each
// is open, as a 24-bit mask (bit h: open at h:30). Today is the player's own weekday. Only the
// common forms are read: day ranges and lists (Mo-Fr, Sa,Su), several time spans (09:00-13:00,
// 15:00-19:00), "off", "24/7" and spans past midnight. Anything else counts as unknown, and the
// shop keeps its usual evening routine.

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MATCH_DISTANCE = 30;

function daySet(spec) {
  const days = new Set();
  for (const part of spec.split(',')) {
    const [a, b] = part.trim().split('-');
    const ia = DAYS.indexOf(a), ib = b === undefined ? ia : DAYS.indexOf(b);
    if (ia < 0 || ib < 0) return null;
    for (let d = ia; ; d = (d + 1) % 7) { days.add(d); if (d === ib) break; }
  }
  return days;
}

// Mask of the hours open on `weekday` (0 = Sunday), or null when the string is not understood.
function parseOpeningHours(text, weekday) {
  const value = (text || '').trim();
  if (!value) return null;
  if (value === '24/7') return 0xffffff;
  let mask = null;
  for (const raw of value.split(';')) {
    const rule = raw.trim();
    if (!rule) continue;
    if (/^PH\b/.test(rule)) continue; // Public holidays: ignored.
    const m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)?(?:,PH)?\s*(.*)$/);
    if (!m) return null;
    const days = m[1] ? daySet(m[1]) : new Set([0, 1, 2, 3, 4, 5, 6]);
    if (!days) return null;
    const times = m[2].trim();
    // A later rule for the same day replaces an earlier one, as in the spec.
    if (!days.has(weekday)) { if (times && !/^(off|closed|\d{2}:\d{2}-\d{2}:\d{2}(,\s*\d{2}:\d{2}-\d{2}:\d{2})*)$/.test(times)) return null; continue; }
    if (times === 'off' || times === 'closed') { mask = 0; continue; }
    let dayMask = 0;
    for (const span of times.split(',')) {
      const t = span.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})\+?$/);
      if (!t) return null;
      const from = +t[1] + +t[2] / 60;
      let to = +t[3] + +t[4] / 60;
      if (to <= from) to += 24;
      for (let h = 0; h < 24; h++) {
        const at = h + 0.5;
        if ((at >= from && at < to) || (at + 24 >= from && at + 24 < to)) dayMask |= 1 << h;
      }
    }
    mask = dayMask;
  }
  // Understood, but nothing said about today: closed today.
  return mask === null ? 0 : mask >>> 0;
}

// The opening_hours of the mapped shop called `name` near (x, z), parsed for today, or null.
const today = new Date().getDay();
const byName = new Map();
for (const [x, z, name, hours] of CITY.openingHours || []) {
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push({ x, z, hours });
}
function hoursFor(name, x, z, weekday = today) {
  const near = (byName.get(name) || []).find((h) => Math.hypot(h.x - x, h.z - z) < MATCH_DISTANCE);
  return near ? parseOpeningHours(near.hours, weekday) : null;
}

// Storefront slots (shop-assignment.js keys) whose shop has known hours. The storefront shader
// reads them from its `lit` channel as -(mask + 1); 0 and 1 keep meaning unlit and lit.
const slotHours = new Map();
const setSlotHours = (key, mask) => slotHours.set(key, mask);
const slotHoursCode = (key) => (slotHours.has(key) ? -(slotHours.get(key) + 1) : null);

const slotHoursCount = () => slotHours.size;

export { parseOpeningHours, hoursFor, setSlotHours, slotHoursCode, slotHoursCount };
