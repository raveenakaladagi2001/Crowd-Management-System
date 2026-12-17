import { addDays, zonedMidnight } from './time'
import { translate } from '../i18n'

function getObjects(payload) {
  if (!payload || typeof payload !== 'object') return []
  return [
    payload,
    payload.data,
    payload.result,
    payload.pagination,
    payload.meta,
    payload.comparison,
    payload.trend,
    payload.data?.comparison,
    payload.data?.trend,
  ].filter(
    (value) => value && typeof value === 'object' && !Array.isArray(value),
  )
}

export function getRecords(payload) {
  if (Array.isArray(payload)) return payload
  for (const object of [payload, payload?.data, payload?.result]) {
    if (Array.isArray(object)) return object
    if (!object || typeof object !== 'object') continue
    for (const key of ['records', 'results', 'items', 'rows', 'sites', 'entries', 'buckets', 'data']) {
      if (Array.isArray(object[key])) return object[key]
    }
  }
  return []
}

export function getValue(payload, keys) {
  for (const object of getObjects(payload)) {
    for (const key of keys) {
      const value = object[key]
      if (value !== null && value !== undefined && value !== '') return value
    }
  }
  return null
}

export function getSiteId(site) {
  return site?.id ?? site?._id ?? site?.siteId ?? site?.uuid ?? ''
}

export function getSiteName(site) {
  return site?.name ?? site?.siteName ?? site?.label ?? 'Unnamed site'
}

export function belongsToSite(event, siteId, siteName) {
  const eventSite = event?.siteId ?? event?.site_id ?? event?.site?.id ?? event?.site ?? event?.siteName
  if (!eventSite) return true
  const identifier = typeof eventSite === 'object'
    ? eventSite.id ?? eventSite.siteId ?? eventSite.name
    : eventSite
  return String(identifier) === siteId || String(identifier) === siteName
}

// A calendar day in the site's time zone, as UTC epoch milliseconds.
export function getDateBounds(date, timeZone) {
  return { fromUtc: zonedMidnight(date, timeZone), toUtc: zonedMidnight(addDays(date, 1), timeZone) }
}

export function getSeries(payload, keys) {
  return getRecords(payload)
    .map((item, index) => {
      const label = item.local ?? item.time ?? item.timestamp ?? item.dateTime ?? item.hour ?? item.bucketStart ?? item.utc
      let time = label
      if (typeof label === 'number' || (typeof label === 'string' && /^\d{10,13}$/.test(label))) {
        const numericTime = Number(label)
        const date = new Date(numericTime < 1e12 ? numericTime * 1000 : numericTime)
        time = Number.isNaN(date.getTime())
          ? String(label)
          : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      } else if (typeof label === 'string' && /^\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}/.test(label)) {
        time = label.match(/\d{1,2}:\d{2}/)?.[0] ?? label
      } else if (typeof label === 'string' && label.includes('T')) {
        const date = new Date(label)
        time = Number.isNaN(date.getTime())
          ? label
          : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      }
      const rawUtc = item.utc ?? item.timestamp
      const numericUtc = Number(rawUtc)
      const parsedUtc = Number.isFinite(numericUtc)
        ? numericUtc < 1e12 ? numericUtc * 1000 : numericUtc
        : typeof rawUtc === 'string' ? Date.parse(rawUtc) : null
      const point = {
        time: time ? String(time) : `#${index + 1}`,
        utc: Number.isFinite(parsedUtc) ? parsedUtc : null,
      }
      for (const key of keys) {
        const value = item[key]
        point[key] = value === null || value === undefined ? null : Number(value)
      }
      return point
    })
    .filter((point) => keys.some((key) => Number.isFinite(point[key])))
}

export function metricNumber(payload, keys) {
  const value = getValue(payload, keys)
  if (value === null || typeof value === 'object' || !Number.isFinite(Number(value))) return null
  return Number(value)
}

export function formatDwell(value, language = 'en') {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value !== 'number' && !Number.isFinite(Number(value))) return String(value)
  const totalSeconds = Math.max(0, Math.round(Number(value) * 60))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const minuteUnit = translate(language, 'minuteUnit')
  const secondUnit = translate(language, 'secondUnit')
  return `${String(minutes).padStart(2, '0')}${minuteUnit} ${String(seconds).padStart(2, '0')}${secondUnit}`
}
