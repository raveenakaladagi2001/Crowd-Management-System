// Visitor entry/exit history for one site and day: loading, caching,
// late-exit repair and live Socket.IO updates. Used by the Crowd Entries page
// and prefetched from the Overview.
import { getEntries } from './api'
import { getDateBounds, getRecords } from '../utils/data'

// The API has no status filter, so the whole day is loaded once (the server
// takes the same ~3s for 10 rows as for thousands) and filtered locally.
const DAY_PAGE_SIZE = 10_000
// Nobody in the data stays longer than ~3h, so anything that entered earlier
// than this is already settled and does not need refetching.
const OPEN_WINDOW_MS = 4 * 3_600_000
// Days already loaded, newest last. Survives navigation, so returning to the
// page (or arriving after a prefetch) renders instantly. Capped so a long
// session does not keep every site and date (~1 MB each) in memory.
const MAX_CACHED_DAYS = 6
const dayCache = new Map()
const inFlight = new Map()

export const dayKey = (siteId, date) => `${siteId}|${date}`

export function getCachedDay(key) {
  return dayCache.get(key) ?? null
}

export function setCachedDay(key, records) {
  dayCache.delete(key)
  dayCache.set(key, records)
  while (dayCache.size > MAX_CACHED_DAYS) dayCache.delete(dayCache.keys().next().value)
}

export const visitKey = (record) => `${record.personId}|${record.entryUtc}`

async function fetchWindow(token, siteId, fromUtc, toUtc, signal) {
  const records = []
  for (let pageNumber = 1; pageNumber <= 10; pageNumber += 1) {
    const response = await getEntries(token, { siteId, fromUtc, toUtc, pageNumber, pageSize: DAY_PAGE_SIZE }, signal)
    records.push(...getRecords(response))
    if (pageNumber >= (response?.totalPages ?? 1)) break
  }
  return records
}

// The API only attaches an exit that falls inside the requested window, so a
// visitor who entered late on a past day and left after midnight comes back
// with exitUtc: null. Look those exits up in a window that runs past midnight.
async function resolveLateExits(token, siteId, records, dayEnd, signal) {
  const now = Date.now()
  if (dayEnd >= now) return records
  const open = records.filter((record) => record.exitUtc == null && Number.isFinite(record.entryUtc))
  if (!open.length) return records
  const later = await fetchWindow(
    token, siteId,
    Math.min(...open.map((record) => record.entryUtc)),
    Math.min(now, dayEnd + OPEN_WINDOW_MS),
    signal,
  )
  const exits = new Map(later.filter((record) => record.exitUtc != null).map((record) => [visitKey(record), record]))
  return records.map((record) => {
    const match = record.exitUtc == null ? exits.get(visitKey(record)) : null
    return match ? { ...record, exitUtc: match.exitUtc, exitLocal: match.exitLocal, dwellMinutes: match.dwellMinutes } : record
  })
}

async function fetchDay(token, siteId, selectedDate, timeZone, signal) {
  const { fromUtc, toUtc } = getDateBounds(selectedDate, timeZone)
  let records = await fetchWindow(token, siteId, fromUtc, toUtc, signal)
  try {
    records = await resolveLateExits(token, siteId, records, toUtc, signal)
  } catch {
    // Show the day without the late exits rather than failing the page.
  }
  return records
}

// Today: only the last few hours can still change, so refetch just those.
export async function refreshRecent(token, siteId, selectedDate, timeZone, current) {
  const { fromUtc, toUtc } = getDateBounds(selectedDate, timeZone)
  const recentFrom = Math.max(fromUtc, Date.now() - OPEN_WINDOW_MS)
  const recent = await fetchWindow(token, siteId, recentFrom, toUtc)
  const merged = new Map(current.filter((record) => record.entryUtc < recentFrom).map((record) => [visitKey(record), record]))
  for (const record of recent) merged.set(visitKey(record), record)
  return [...merged.values()]
}

// Apply a live Socket.IO event from the simulator.
export function applyLiveEvent(records, event) {
  const ts = Number(event.ts)
  if (!Number.isFinite(ts) || !event.personId) return records
  if (event.type === 'exit') {
    let changed = false
    const next = records.map((record) => {
      if (record.personId !== event.personId || record.exitUtc != null || record.entryUtc > ts) return record
      changed = true
      return { ...record, exitUtc: ts, exitLocal: null, dwellMinutes: Math.round((ts - record.entryUtc) / 600) / 100 }
    })
    return changed ? next : records
  }
  if (event.type === 'entry') {
    if (records.some((record) => record.personId === event.personId && record.entryUtc === ts)) return records
    const known = records.find((record) => record.personId === event.personId && record.gender)
    return [...records, {
      personId: event.personId,
      personName: event.personName,
      gender: known?.gender ?? null,
      zoneName: event.zoneName,
      entryUtc: ts,
      exitUtc: null,
      dwellMinutes: null,
    }]
  }
  return records
}

// Load a whole day once; concurrent callers (the page and a prefetch) share
// the same request. A background load (prefetch) can be cancelled until a
// page starts waiting on it.
export function loadDay(token, siteId, selectedDate, timeZone, { background = false } = {}) {
  const key = dayKey(siteId, selectedDate)
  const cached = dayCache.get(key)
  if (cached) return Promise.resolve(cached)
  let load = inFlight.get(key)
  if (!load) {
    const controller = new AbortController()
    load = { controller, background: true }
    const current = load
    load.promise = fetchDay(token, siteId, selectedDate, timeZone, controller.signal)
      .then((records) => {
        if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
        setCachedDay(key, records)
        return records
      })
      .finally(() => { if (inFlight.get(key) === current) inFlight.delete(key) })
    inFlight.set(key, load)
  }
  if (!background) load.background = false
  return load.promise
}

// Cancel background loads for any view other than `keepKey` (the user
// switched mall or date), so they stop competing with the new view.
export function cancelBackgroundLoads(keepKey) {
  for (const [key, load] of inFlight) {
    if (key === keepKey || !load.background) continue
    load.controller.abort()
    inFlight.delete(key)
  }
}
