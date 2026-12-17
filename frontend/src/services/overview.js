// Overview (dashboard) figures for one site and day: a shared cache, loading
// for the page in view, and a gentle background warm-up of the other malls so
// switching mall renders at once (then refreshes) instead of starting cold.
import { getDemographics, getDwell, getFootfall, getOccupancy } from './api'
import { getDateBounds, getSiteId, getValue, metricNumber } from '../utils/data'
import { addDays, todayIn } from '../utils/time'

export const SITE_MISMATCH = 'The analytics service returned data for a different site.'
export const emptyMetrics = { occupancy: null, footfall: null, dwell: null, demographics: null }
const metricLoaders = { occupancy: getOccupancy, footfall: getFootfall, dwell: getDwell, demographics: getDemographics }
// Yesterday's figures (trend lines) and warmed malls are reused this long; a
// past day's figures never change.
const COMPARISON_TTL_MS = 5 * 60_000
const WARM_TTL_MS = 5 * 60_000
const noop = () => {}

// Last result per site and date (a few KB each).
const cache = new Map()

export const overviewKey = (siteId, date) => `${siteId}|${date}`

export function getCachedOverview(key) {
  return cache.get(key) ?? null
}

// Merge a partial update into a cached result and return the new result.
function mergeOverview(key, patch) {
  const base = cache.get(key) ?? { key, metrics: { ...emptyMetrics }, errors: {}, done: {} }
  const next = { ...base, ...patch(base), key, fetchedAt: Date.now() }
  cache.set(key, next)
  return next
}

const isPastDay = (date, timeZone) => getDateBounds(date, timeZone).toUtc <= Date.now()

// Run request thunks one after another (background work), stopping on abort.
async function settleInTurn(calls, signal) {
  const results = []
  for (const call of calls) {
    if (signal?.aborted) break
    results.push(await call().then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    ))
  }
  return results
}

// The four current figures. Each one is merged (and handed to onUpdate) as
// soon as it arrives, so every card renders on its own. In the background,
// requests go one at a time and failures are not recorded: the page retries
// when it is opened.
export async function loadMetrics(token, siteId, date, timeZone, { signal, onUpdate = noop, background = false } = {}) {
  const key = overviewKey(siteId, date)
  const body = { siteId, ...getDateBounds(date, timeZone) }
  // For a day in progress the API counts up to "now", i.e. this moment; the
  // trend comparison uses the same moment of the previous day.
  const requestedAt = Date.now()
  const loadOne = async ([name, load]) => {
    let value
    let failure = null
    try {
      value = await load(token, body, signal)
    } catch (error) {
      failure = error
    }
    if (signal?.aborted) return
    const responseSiteId = failure ? null : getValue(value, ['siteId', 'site_id'])
    const mismatch = Boolean(responseSiteId) && String(responseSiteId).toLowerCase() !== siteId.toLowerCase()
    if (background && (failure || mismatch)) return
    const message = failure ? failure.message || `Unable to load ${name} data.` : mismatch ? SITE_MISMATCH : ''
    onUpdate(mergeOverview(key, (base) => ({
      metrics: { ...base.metrics, [name]: message ? null : value },
      errors: { ...base.errors, [name]: message },
      done: { ...base.done, [name]: true },
      // When this figure was requested: the hourly series is only valid up to then.
      asOf: { ...base.asOf, [name]: requestedAt },
    })))
  }
  const loaders = Object.entries(metricLoaders)
  if (background) {
    for (const loader of loaders) {
      if (signal?.aborted) return
      await loadOne(loader)
    }
  } else {
    await Promise.all(loaders.map(loadOne))
  }
  if (!signal?.aborted) mergeOverview(key, () => ({ metricsAt: Date.now(), metricsAsOf: requestedAt }))
}

// Yesterday's figures for the trend lines, run after the current figures (the
// API slows every request when many run at once). Footfall and dwell must
// cover exactly the same part of the day as today's figures, so for a day in
// progress they are refetched with every refresh (a 5-minute-old window would
// undercount yesterday by ~0.3% and skew the trend). Yesterday's hourly
// occupancy is complete and fetched once. In the background (other malls)
// the figures are reused for a few minutes; the page realigns them on open.
export async function loadComparison(token, siteId, date, timeZone, { signal, onUpdate = noop, background = false } = {}) {
  const key = overviewKey(siteId, date)
  const cached = cache.get(key)
  const pastDay = isPastDay(date, timeZone)
  const fresh = cached?.previousAt && (pastDay || (background && Date.now() - cached.previousAt < COMPARISON_TTL_MS))
  if (fresh) return
  const bounds = getDateBounds(date, timeZone)
  const previousBounds = getDateBounds(addDays(date, -1), timeZone)
  const asOf = cached?.metricsAsOf ?? Date.now()
  const elapsed = Math.min(asOf, bounds.toUtc) - bounds.fromUtc
  const knownOccupancy = cached?.previous?.occupancy ?? null
  // Compare like with like: for a day in progress, only the same part of the
  // previous day (midnight up to the moment of today's figures) is counted.
  const previousWindow = {
    siteId,
    fromUtc: previousBounds.fromUtc,
    toUtc: Math.min(previousBounds.toUtc, previousBounds.fromUtc + elapsed),
  }
  const calls = [
    () => getFootfall(token, previousWindow, signal),
    () => getDwell(token, previousWindow, signal),
    () => (knownOccupancy ? Promise.resolve(knownOccupancy) : getOccupancy(token, { siteId, ...previousBounds }, signal)),
  ]
  const settled = background ? await settleInTurn(calls, signal) : await Promise.allSettled(calls.map((call) => call()))
  if (signal?.aborted) return
  const [previousFootfall, previousDwell, previousOccupancy] = settled
    .map((result) => (result.status === 'fulfilled' ? result.value : null))
  onUpdate(mergeOverview(key, () => ({
    previous: {
      footfall: metricNumber(previousFootfall, ['footfall', 'totalFootfall', 'count', 'total', 'value']),
      dwell: metricNumber(previousDwell, ['avgDwellMinutes', 'averageDwellMinutes', 'average', 'value']),
      occupancy: previousOccupancy,
      shift: bounds.fromUtc - previousBounds.fromUtc,
    },
    previousAt: Date.now(),
  })))
}

// Load the other malls in the background, one request at a time, so the
// page in view keeps priority. `date` is the picked date, or null for "today"
// (which differs per mall time zone). `part` is 'metrics' (the cards and
// charts) or 'comparison' (trend lines). Stops when aborted or the tab is hidden.
export async function warmOtherSites(token, sites, currentSiteId, date, signal, part = 'metrics') {
  for (const site of sites) {
    const siteId = String(getSiteId(site) ?? '')
    if (!siteId || siteId === currentSiteId) continue
    if (signal?.aborted || document.hidden) return
    const timeZone = site.timezone || undefined
    const day = date ?? todayIn(timeZone)
    if (part === 'comparison') {
      await loadComparison(token, siteId, day, timeZone, { signal, background: true })
      continue
    }
    const cached = cache.get(overviewKey(siteId, day))
    if (cached?.metricsAt && (isPastDay(day, timeZone) || Date.now() - cached.metricsAt < WARM_TTL_MS)) continue
    await loadMetrics(token, siteId, day, timeZone, { signal, background: true })
  }
}
