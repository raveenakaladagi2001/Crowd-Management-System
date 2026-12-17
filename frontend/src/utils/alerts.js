import { formatAlertMessage, getLocale, translate } from '../i18n'

export function getAlertDetails(notification, language) {
  const { event, receivedAt } = notification
  if (!event || typeof event !== 'object') {
    return { title: formatAlertMessage(event, language), timestamp: formatAlertTimestamp(receivedAt, language) }
  }

  const visitorValue = event.visitorName ?? event.visitor_name ?? event.personName ?? event.person_name
    ?? event.visitor?.name ?? event.person?.name ?? event.name
  const visitor = typeof visitorValue === 'object'
    ? visitorValue?.name ?? visitorValue?.fullName ?? visitorValue?.full_name
    : visitorValue
  const rawAction = event.action ?? event.actionType ?? event.action_type
    ?? event.eventType ?? event.event_type ?? event.event
  const action = rawAction && !/^(alert|notification)$/i.test(String(rawAction))
    ? String(rawAction).replace(/[_-]+/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase())
    : ''
  const title = visitor
    ? [visitor, action].filter(Boolean).join(' ')
    : formatAlertMessage(event, language)
  const rawZone = event.zoneName ?? event.zone_name ?? event.zone ?? event.locationName ?? event.location_name ?? event.location
  const zone = typeof rawZone === 'object'
    ? rawZone.name ?? rawZone.zoneName ?? rawZone.label
    : rawZone
  const rawSeverity = event.severity ?? event.severityLevel ?? event.severity_level
    ?? event.alertSeverity ?? event.alert_severity ?? event.priority ?? event.level
  const severityClass = rawSeverity == null ? '' : String(rawSeverity).toLowerCase()
  const severityKey = { high: 'severityHigh', medium: 'severityMedium', low: 'severityLow' }[severityClass]
  const severity = rawSeverity == null
    ? ''
    : severityKey
      ? translate(language, severityKey)
      : String(rawSeverity)
  const rawTimestamp = event.timestamp ?? event.createdAt ?? event.created_at
    ?? event.eventTime ?? event.event_time ?? event.dateTime ?? event.datetime
    ?? (event.date && event.time ? `${event.date} ${event.time}` : event.date ?? event.time)
  const timestampValue = typeof rawTimestamp === 'string' && /^\d{10,13}$/.test(rawTimestamp)
    ? Number(rawTimestamp)
    : rawTimestamp
  const timestampDate = timestampValue == null
    ? receivedAt
    : new Date(typeof timestampValue === 'number' && timestampValue < 1e12 ? timestampValue * 1000 : timestampValue)
  const timestamp = Number.isNaN(timestampDate.getTime()) ? receivedAt : timestampDate

  return {
    title,
    zone: zone == null ? '' : String(zone),
    severity,
    severityClass: ['high', 'medium', 'low'].includes(severityClass) ? severityClass : 'default',
    timestamp: formatAlertTimestamp(timestamp, language),
  }
}

function formatAlertTimestamp(date, language) {
  const parts = new Intl.DateTimeFormat(getLocale(language), {
    month: 'long',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.month} ${values.day} ${values.year} ${values.hour}:${values.minute}`
}
