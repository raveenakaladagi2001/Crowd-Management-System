// Time-zone helpers. Each site reports its IANA time zone (e.g. "Asia/Dubai");
// days, hours and clock times are shown in that zone, not the viewer's.
// When a zone is unknown (sites still loading), the browser's zone is used.

const HOUR_MS = 3_600_000
const partsFormatters = new Map()

function getPartsFormatter(timeZone) {
  if (!partsFormatters.has(timeZone)) {
    partsFormatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }))
  }
  return partsFormatters.get(timeZone)
}

function zonedParts(ts, timeZone) {
  const parts = {}
  for (const { type, value } of getPartsFormatter(timeZone).formatToParts(new Date(ts))) parts[type] = Number(value)
  return parts
}

// Milliseconds to add to a UTC instant to get the wall-clock time in the zone.
function getZoneOffset(ts, timeZone) {
  if (!timeZone) return -new Date(ts).getTimezoneOffset() * 60_000
  const p = zonedParts(ts, timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - (ts - (ts % 1000))
}

// UTC instant of 00:00 on the given YYYY-MM-DD date in the zone.
export function zonedMidnight(date, timeZone) {
  const [year, month, day] = date.split('-').map(Number)
  if (!timeZone) return new Date(year, month - 1, day).getTime()
  const guess = Date.UTC(year, month - 1, day)
  const offset = getZoneOffset(guess, timeZone)
  const midnight = guess - offset
  // Re-check once in case a DST change falls between the guess and midnight.
  const corrected = getZoneOffset(midnight, timeZone)
  return corrected === offset ? midnight : guess - corrected
}

export function addDays(date, days) {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

// Today's date (YYYY-MM-DD) in the zone.
export function todayIn(timeZone, now = Date.now()) {
  if (!timeZone) {
    const date = new Date(now)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  }
  const p = zonedParts(now, timeZone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

// "11:05 AM" (or "11:05 ص" in Arabic) in the zone.
export function formatClockIn(ts, timeZone, locale = 'en-US') {
  return new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) })
}

// "8:00" (24h) in the zone, for chart axes.
export function formatHourIn(ts, timeZone) {
  const p = timeZone ? zonedParts(ts, timeZone) : (() => {
    const date = new Date(ts)
    return { hour: date.getHours(), minute: date.getMinutes() }
  })()
  return `${p.hour}:${String(p.minute).padStart(2, '0')}`
}

// Whole-hour instants in the zone between start and end (works for
// half-hour zones such as Asia/Kolkata).
export function zonedHourTicks(start, end, timeZone) {
  const ticks = []
  const offset = getZoneOffset(start, timeZone)
  for (let tick = Math.ceil((start + offset) / HOUR_MS) * HOUR_MS - offset; tick <= end; tick += HOUR_MS) ticks.push(tick)
  return ticks
}

// Round an instant up to the next whole hour in the zone.
export function ceilToZonedHour(ts, timeZone) {
  const offset = getZoneOffset(ts, timeZone)
  return Math.ceil((ts + offset) / HOUR_MS) * HOUR_MS - offset
}
