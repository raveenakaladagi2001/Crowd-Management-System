import { useEffect, useRef, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useOutletContext } from 'react-router-dom'
import { formatDwell, getDateBounds, getSeries, getValue, metricNumber } from '../utils/data'
import { translate } from '../i18n'
import { ceilToZonedHour, formatHourIn, todayIn, zonedHourTicks } from '../utils/time'
import ErrorBanner from '../components/ErrorBanner'
import { loadDay } from '../services/entries'
import {
  SITE_MISMATCH,
  emptyMetrics,
  getCachedOverview,
  loadComparison,
  loadMetrics,
  overviewKey,
  warmOtherSites,
} from '../services/overview'

const chartColors = ['#7fb3b0', '#b5e0de']
const formatNumber = new Intl.NumberFormat('en-US')
const emptyPrevious = { footfall: null, dwell: null, occupancy: null }
const REFRESH_MS = 30_000
// Live counts arrive every few seconds per mall. Until the first one, the
// card waits as "Live Occupancy"; it falls back to the hourly average only if
// none arrives in this time (live connection down).
const LIVE_TICK_MS = 15_000
const LIVE_WAIT_MS = 15_000

// Day-to-day changes are often below 1%, so small ones keep one decimal
// (0.5%, not "1%" or "no change"); 10% and above are whole numbers.
function roundPercentage(value) {
  return Math.abs(value) >= 10 ? Math.round(value) : Math.round(value * 10) / 10
}

function describeChange(percentage, language) {
  const direction = percentage === 0 ? 'steady' : percentage < 0 ? 'down' : 'up'
  const label = direction === 'steady'
    ? translate(language, 'noChangeVsYesterday')
    : `${formatNumber.format(Math.abs(percentage))}% ${translate(language, direction === 'down' ? 'lessThanYesterday' : 'moreThanYesterday')}`
  return { direction, label }
}

// Percentage change against the previous day's value for the same period.
function compareWithPrevious(current, previous, language) {
  const now = Number(current)
  const before = Number(previous)
  if (current == null || previous == null || !Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null
  return describeChange(roundPercentage(((now - before) / before) * 100), language)
}

// Previous day's hourly occupancy at the same time of day as `at`.
function occupancyAtSameTime(payload, at) {
  if (!Number.isFinite(at)) return null
  const buckets = getSeries(payload, ['avg', 'count', 'occupancy', 'value'])
    .filter((bucket) => bucket.utc != null && bucket.utc <= at)
  const bucket = buckets.at(-1)
  return bucket ? bucket.avg ?? bucket.count ?? bucket.occupancy ?? bucket.value : null
}

// A comparison supplied by the API, if it ever sends one.
function getComparison(payload, language) {
  const text = getValue(payload, ['comparisonText', 'trendText', 'changeText', 'comparison', 'trend'])
  const percentage = metricNumber(payload, [
    'changePercent', 'percentageChange', 'percentChange', 'changePercentage', 'deltaPercent', 'percentage',
  ])
  if (typeof text === 'string' && text.trim()) {
    const direction = /less|down|decreas|fewer|below/i.test(text) ? 'down' : 'up'
    return { direction, label: text }
  }
  if (percentage === null) return null
  const directionValue = getValue(payload, ['changeDirection', 'trendDirection', 'direction'])
  const directionText = typeof directionValue === 'string' ? directionValue.toLowerCase() : ''
  const signed = /down|decreas|less|below|fewer/i.test(directionText) ? -Math.abs(percentage) : percentage
  return describeChange(signed, language)
}

export default function Dashboard() {
  const {
    token,
    siteId,
    selectedDate,
    siteTimezone,
    sitesError,
    language,
    liveOccupancy,
    sites,
  } = useOutletContext()
  const t = (key) => translate(language, key)
  const requestKey = overviewKey(siteId, selectedDate)
  const [result, setResult] = useState(() => getCachedOverview(requestKey) ?? { key: '', metrics: emptyMetrics, errors: {}, done: {} })
  const cached = result.key === requestKey ? null : getCachedOverview(requestKey)
  const currentResult = result.key === requestKey ? result : cached ?? null
  const metrics = currentResult?.metrics ?? emptyMetrics
  const errors = Object.values(currentResult?.errors ?? {}).filter(Boolean)
  const hasSiteMismatch = errors.includes(SITE_MISMATCH)
  // Each card waits only for its own request.
  const isLoading = (key) => Boolean(siteId) && !currentResult?.done?.[key]
  const liveValue = liveOccupancy?.key === requestKey ? liveOccupancy.value : null
  const [liveWaitOver, setLiveWaitOver] = useState(false)
  useEffect(() => {
    const timeoutId = window.setTimeout(() => setLiveWaitOver(true), LIVE_WAIT_MS)
    return () => window.clearTimeout(timeoutId)
  }, [])
  const isToday = selectedDate === todayIn(siteTimezone)
  const awaitingLive = isToday && liveValue == null && !liveWaitOver
  // The chart's Live marker follows the clock. Hourly buckets start on the
  // UTC hour (16:30 in Bengaluru), so the last bucket can be up to an hour
  // behind the current time.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isToday) return undefined
    const intervalId = window.setInterval(() => setNow(Date.now()), LIVE_TICK_MS)
    return () => window.clearInterval(intervalId)
  }, [isToday])
  const liveGender = liveOccupancy?.key === requestKey ? liveOccupancy.gender : null

  // Read by the background warm-up without restarting the page's requests.
  const sitesRef = useRef(sites)
  useEffect(() => {
    sitesRef.current = sites
  }, [sites])

  useEffect(() => {
    if (!siteId) return undefined
    // Aborted when the mall or date changes or the page closes, so stale
    // requests stop competing with the new view.
    const controller = new AbortController()
    const { signal } = controller
    let refreshing = false
    let warming = false
    const pastDay = getDateBounds(selectedDate, siteTimezone).toUtc <= Date.now()
    const show = (next) => { if (!signal.aborted) setResult(next) }

    // Once this view is settled, load in the background what the user is
    // likely to open next, most useful first: the other malls' figures (so
    // switching mall is instant), Crowd Entries for this mall, then the other
    // malls' trend lines. Runs alongside later refreshes.
    async function warmUp() {
      if (warming) return
      warming = true
      try {
        import('./EntriesPage.jsx').catch(() => {})
        const pickedDate = selectedDate === todayIn(siteTimezone) ? null : selectedDate
        await warmOtherSites(token, sitesRef.current ?? [], siteId, pickedDate, signal, 'metrics')
        if (signal.aborted) return
        await loadDay(token, siteId, selectedDate, siteTimezone, { background: true }).catch(() => {})
        if (signal.aborted) return
        await warmOtherSites(token, sitesRef.current ?? [], siteId, pickedDate, signal, 'comparison')
      } catch {
        // Background work only; the page itself is unaffected.
      } finally {
        warming = false
      }
    }

    async function refreshMetrics() {
      // No point polling a tab nobody is looking at.
      if (refreshing || document.hidden) return
      refreshing = true
      try {
        await loadMetrics(token, siteId, selectedDate, siteTimezone, { signal, onUpdate: show })
        if (signal.aborted) return
        await loadComparison(token, siteId, selectedDate, siteTimezone, { signal, onUpdate: show })
        if (!signal.aborted) warmUp()
      } finally {
        refreshing = false
      }
    }

    refreshMetrics()
    const intervalId = pastDay ? undefined : window.setInterval(refreshMetrics, REFRESH_MS)
    const onVisible = () => { if (!document.hidden && !pastDay) refreshMetrics() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [token, siteId, selectedDate, siteTimezone, requestKey])

  const occupancyRecords = getSeries(metrics.occupancy, ['avg', 'count', 'occupancy', 'value', 'total', 'occupancyCount'])
  const fallbackAsOf = currentResult?.fetchedAt ?? Number.POSITIVE_INFINITY
  const occupancyPoints = trimHours(occupancyRecords.map((point) => ({
    time: point.time,
    utc: point.utc,
    count: point.avg ?? point.count ?? point.occupancy ?? point.value ?? point.total ?? point.occupancyCount,
  })), currentResult?.asOf?.occupancy ?? fallbackAsOf, ['count'])
  const lastPoint = occupancyPoints.at(-1)
  const useTimeAxis = occupancyPoints.length > 0 && occupancyPoints.every((point) => point.utc != null)
  const HOUR = 3_600_000
  const axisStart = useTimeAxis ? occupancyPoints[0].utc : 0
  const liveReadAt = liveValue != null ? liveOccupancy.at ?? 0 : 0
  const liveAt = useTimeAxis && isToday ? Math.max(now, liveReadAt, lastPoint.utc) : lastPoint?.utc
  // The API only has hourly averages, so on today the line is carried on to
  // the latest real-time reading at the Live marker; it moves with every
  // reading instead of once an hour.
  const chartPoints = useTimeAxis && isToday && liveValue != null && liveAt > lastPoint.utc
    ? [...occupancyPoints, { utc: liveAt, count: liveValue }]
    : occupancyPoints
  const axisEnd = useTimeAxis ? Math.max(ceilToZonedHour(Math.max(lastPoint.utc, liveAt), siteTimezone) + HOUR, axisStart + HOUR) : 0
  const hourTicks = useTimeAxis ? zonedHourTicks(axisStart, axisEnd, siteTimezone) : []
  const formatHour = (ms) => formatHourIn(ms, siteTimezone)
  const demographicPoints = trimHours(getSeries(metrics.demographics, ['male', 'maleCount', 'female', 'femaleCount'])
    .map((point) => ({
      time: point.time,
      utc: point.utc,
      male: point.male ?? point.maleCount,
      female: point.female ?? point.femaleCount,
    })), currentResult?.asOf?.demographics ?? fallbackAsOf, ['male', 'female'])
  const lastDemographic = demographicPoints.at(-1)
  const demographicChartPoints = isToday && liveGender && lastDemographic?.utc != null
    && demographicPoints.every((point) => point.utc != null) && Math.max(now, liveReadAt) > lastDemographic.utc
    ? [...demographicPoints, { utc: Math.max(now, liveReadAt), male: liveGender.male, female: liveGender.female }]
    : demographicPoints
  const demographicAxis = getTimeAxis(demographicChartPoints, siteTimezone)
  const apiOccupancy = metricNumber(metrics.occupancy, [
    'currentOccupancy', 'liveOccupancy', 'occupancy', 'count', 'value', 'total',
  ])
  const occupancy = liveValue ?? apiOccupancy ?? occupancyPoints.at(-1)?.count
  const isHourlyAverage = liveValue == null && apiOccupancy == null && occupancyPoints.length > 0
  const footfall = metricNumber(metrics.footfall, [
    'totalFootfall', 'footfall', 'totalEntries', 'count', 'total', 'value',
  ])
  const dwell = getValue(metrics.dwell, [
    'averageDwellMinutes', 'avgDwellMinutes', 'averageDwellTime', 'avgDwellTime', 'average', 'dwellTime', 'value',
  ])
  const previous = currentResult?.previous ?? emptyPrevious
  const footfallComparison = getComparison(metrics.footfall, language)
    ?? compareWithPrevious(footfall, previous.footfall, language)
  const dwellComparison = getComparison(metrics.dwell, language)
    ?? compareWithPrevious(metricNumber(metrics.dwell, ['avgDwellMinutes', 'averageDwellMinutes', 'average', 'value']), previous.dwell, language)
  // The API has hourly averages only, so the trend compares this hour's
  // average with the same hour yesterday (a live head-count against an hourly
  // average would compare two different measures).
  const occupancyComparison = getComparison(metrics.occupancy, language)
    ?? compareWithPrevious(lastPoint?.count, occupancyAtSameTime(previous.occupancy, lastPoint?.utc - (previous.shift ?? 0)), language)
  const latestDemographics = demographicPoints.at(-1)
  const male = liveGender?.male ?? metricNumber(metrics.demographics, ['maleCount', 'male']) ?? latestDemographics?.male
  const female = liveGender?.female ?? metricNumber(metrics.demographics, ['femaleCount', 'female']) ?? latestDemographics?.female
  const genderTotal = (male ?? 0) + (female ?? 0)
  const genderData = genderTotal > 0
    ? [{ name: t('male'), value: male ?? 0 }, { name: t('female'), value: female ?? 0 }]
    : []

  return (
    <>
      {sitesError && <ErrorBanner message={`${t('couldNotLoadSites')}: ${sitesError}`} />}
      {errors.length > 0 && (
        <ErrorBanner message={hasSiteMismatch ? t('analyticsSiteMismatch') : errors.length === 4 ? errors[0] : t('someAnalyticsUnavailable')} />
      )}
      <section aria-labelledby="occupancy-heading">
        <div className="section-title-row">
          <h2 id="occupancy-heading">{t('occupancy')}</h2>
        </div>
        <div className="occ-grid">
          <div className="occ-card occ-card-pair">
            <OccStat
              title={!awaitingLive && isHourlyAverage ? t('hourlyAverageOccupancy') : t('liveOccupancy')}
              value={awaitingLive || occupancy == null ? '—' : formatNumber.format(occupancy)}
              detail={awaitingLive || liveValue !== null ? t('updatedInRealTime') : isHourlyAverage ? t('latestHourlyAverage') : t('peopleCurrentlyInside')}
              comparison={occupancyComparison}
              loading={awaitingLive || isLoading('occupancy')}
            />
            <OccStat
              title={t('todaysFootfall')}
              value={footfall == null ? '—' : formatNumber.format(footfall)}
              detail={t('totalEntriesToday')}
              comparison={footfallComparison}
              loading={isLoading('footfall')}
            />
          </div>
          <div className="occ-card">
            <OccStat
              title={t('averageDwellTime')}
              value={formatDwell(dwell, language)}
              detail={t('averageTimeInside')}
              comparison={dwellComparison}
              loading={isLoading('dwell')}
            />
          </div>
        </div>
      </section>

      <section className="occ-card occ-chart-card" aria-labelledby="overall-occupancy-title">
        <div className="occ-chart-head">
          <h2 id="overall-occupancy-title">{t('overallOccupancy')}</h2>
          <span className="chart-legend"><i className="legend-dot occ-dot" /> {t('occupancy')}</span>
        </div>
        <div className="chart-area chart-area-large">
          {occupancyPoints.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartPoints} margin={{ top: 28, right: 18, bottom: 4, left: 4 }}>
                <defs>
                  <linearGradient id="occupancyFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0f9a8f" stopOpacity={0.16} />
                    <stop offset="100%" stopColor="#0f9a8f" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#e9edef" strokeDasharray="4 4" />
                {useTimeAxis ? (
                  <XAxis
                    dataKey="utc"
                    type="number"
                    scale="time"
                    domain={[axisStart, axisEnd]}
                    ticks={hourTicks}
                    tickFormatter={formatHour}
                    tickLine={false}
                    axisLine={{ stroke: '#dfe4e7' }}
                    tick={{ fill: '#5d6770', fontSize: 12 }}
                    tickMargin={10}
                    label={{ value: t('time'), position: 'insideBottom', offset: -14, fill: '#3b4650', fontSize: 12 }}
                    height={52}
                  />
                ) : (
                  <XAxis
                    dataKey="time"
                    tickLine={false}
                    axisLine={{ stroke: '#dfe4e7' }}
                    tick={{ fill: '#5d6770', fontSize: 12 }}
                    minTickGap={30}
                    tickMargin={10}
                    label={{ value: t('time'), position: 'insideBottom', offset: -14, fill: '#3b4650', fontSize: 12 }}
                    height={52}
                  />
                )}
                <YAxis
                  tickLine={false}
                  axisLine={{ stroke: '#dfe4e7' }}
                  tick={{ fill: '#5d6770', fontSize: 12 }}
                  width={56}
                  label={{ value: t('count'), angle: -90, position: 'insideLeft', offset: 6, fill: '#3b4650', fontSize: 12, style: { textAnchor: 'middle' } }}
                />
                <Tooltip
                  labelFormatter={useTimeAxis ? formatHour : undefined}
                  contentStyle={{ border: '1px solid #e8ecef', borderRadius: 8, boxShadow: '0 8px 24px #17272b14' }}
                />
                <Area type="monotone" dataKey="count" name={t('occupancy')} stroke="#76b5b2" strokeWidth={2} fill="url(#occupancyFill)" activeDot={{ r: 4 }} connectNulls />
                <ReferenceLine
                  x={useTimeAxis ? liveAt : lastPoint.time}
                  stroke="#b42318"
                  strokeWidth={2}
                  strokeDasharray="3 3"
                  ifOverflow="extendDomain"
                  label={<LiveLabel text={t('live')} />}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : <ChartEmpty loading={isLoading('occupancy')} language={language} />}
        </div>
      </section>

      <section aria-labelledby="demographics-heading">
        <div className="section-title-row demographics-title">
          <h2 id="demographics-heading">{t('demographics')}</h2>
        </div>
        <div className="demographics-grid">
          <div className="occ-card demographics-donut-card">
            <h3 className="demo-card-title">{t('chartOfDemographics')}</h3>
            <div className="donut-content">
              <div className="donut-chart">
                {genderData.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={genderData} dataKey="value" nameKey="name" startAngle={90} endAngle={-270} innerRadius="76%" outerRadius="100%" paddingAngle={-8} cornerRadius={12} stroke="none">
                        {genderData.map((item, index) => <Cell key={item.name} fill={chartColors[index]} />)}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                ) : <ChartEmpty loading={isLoading('demographics')} language={language} />}
                {genderTotal > 0 && <div className="donut-center"><span>{t('totalCrowd')}</span><strong>100%</strong></div>}
              </div>
              <div className="gender-legend">
                {genderData.length ? genderData.map((item, index) => (
                  <div className="gender-row" key={item.name}>
                    <PersonIcon color={chartColors[index]} />
                    <span><strong>{Math.round((item.value / genderTotal) * 100)}%</strong> {index === 0 ? t('males') : t('females')}</span>
                  </div>
                )) : <span className="empty-caption">{t('noDemographicData')}</span>}
              </div>
            </div>
          </div>
          <div className="occ-card demographics-line-card">
            <div className="occ-chart-head">
              <h3 className="demo-card-title">{t('demographicsAnalysis')}</h3>
              <div className="multi-legend"><span><i className="legend-dot" style={{ background: '#6fa8a3' }} /> {t('male')}</span><span><i className="legend-dot" style={{ background: '#a9dcd9' }} /> {t('female')}</span></div>
            </div>
            <div className="chart-area chart-area-demographic">
              {demographicPoints.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={demographicChartPoints} margin={{ top: 12, right: 18, bottom: 4, left: 4 }}>
                    <defs>
                      <linearGradient id="demoFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#6fb7ae" stopOpacity={0.16} />
                        <stop offset="100%" stopColor="#6fb7ae" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="#e9edef" strokeDasharray="4 4" />
                    {demographicAxis.enabled ? (
                      <XAxis dataKey="utc" type="number" scale="time" domain={demographicAxis.domain} ticks={demographicAxis.ticks} tickFormatter={formatHour}
                        tickLine={false} axisLine={{ stroke: '#dfe4e7' }} tick={{ fill: '#5d6770', fontSize: 12 }} tickMargin={10} height={52}
                        label={{ value: t('time'), position: 'insideBottom', offset: -14, fill: '#3b4650', fontSize: 12 }} />
                    ) : (
                      <XAxis dataKey="time" tickLine={false} axisLine={{ stroke: '#dfe4e7' }} tick={{ fill: '#5d6770', fontSize: 12 }} minTickGap={30} tickMargin={10} height={52}
                        label={{ value: t('time'), position: 'insideBottom', offset: -14, fill: '#3b4650', fontSize: 12 }} />
                    )}
                    <YAxis tickLine={false} axisLine={{ stroke: '#dfe4e7' }} tick={{ fill: '#5d6770', fontSize: 12 }} width={56}
                      label={{ value: t('count'), angle: -90, position: 'insideLeft', offset: 6, fill: '#3b4650', fontSize: 12, style: { textAnchor: 'middle' } }} />
                    <Tooltip labelFormatter={demographicAxis.enabled ? formatHour : undefined} contentStyle={{ border: '1px solid #e8ecef', borderRadius: 8 }} />
                    <Area type="monotone" dataKey="male" name={t('male')} stroke="#6fa8a3" strokeWidth={1.8} fill="url(#demoFill)" connectNulls />
                    <Area type="monotone" dataKey="female" name={t('female')} stroke="#a9dcd9" strokeWidth={1.8} fill="url(#demoFill)" connectNulls />
                  </AreaChart>
                </ResponsiveContainer>
              ) : <ChartEmpty loading={isLoading('demographics')} language={language} />}
            </div>
          </div>
        </div>
      </section>
    </>
  )
}

const HOUR_MS = 3_600_000

function getTimeAxis(points, timeZone) {
  const enabled = points.length > 0 && points.every((point) => point.utc != null)
  if (!enabled) return { enabled: false }
  const start = points[0].utc
  const end = Math.max(ceilToZonedHour(points.at(-1).utc, timeZone), start + HOUR_MS)
  return { enabled: true, domain: [start, end], ticks: zonedHourTicks(start, end, timeZone) }
}

// Hourly buckets up to the moment their request was made: the API returns
// the rest of the day as zeros. The current hour also reads 0 until its first
// sample arrives, so a trailing all-zero hour that is still in progress is
// dropped as well.
function trimHours(points, asOf, keys) {
  const shown = points.filter((point) => point.utc == null || point.utc <= asOf)
  const last = shown.at(-1)
  if (last?.utc != null && last.utc + 3_600_000 > asOf && keys.every((key) => !Number(last[key]))) shown.pop()
  return shown
}

function PersonIcon({ color }) {
  return (
    <svg width="14" height="24" viewBox="0 0 14 24" fill={color} aria-hidden="true">
      <circle cx="7" cy="3.2" r="3" />
      <path d="M2.500 7.500h9a1.500 1.500 0 0 1 1.500 1.500v6.500h-2V23h-2.500v-7.500h-1V23H4.500v-7.500h-1V15.500H1V9a1.500 1.500 0 0 1 1.500-1.500z" />
    </svg>
  )
}


function LiveLabel({ viewBox, text }) {
  if (!viewBox) return null
  const x = viewBox.x
  const y = viewBox.y - 24
  return (
    <g>
      <rect x={x - 12} y={y} width={24} height={44} rx={4} fill="#b42318" />
      <text x={x} y={y + 22} fill="#fff" fontSize={10} fontWeight={800} textAnchor="middle" dominantBaseline="middle" transform={`rotate(-90 ${x} ${y + 22})`}>{text}</text>
    </g>
  )
}

function TrendIcon({ direction }) {
  const common = { width: 20, height: 14, viewBox: '0 0 20 14', fill: 'none', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: 'occ-trend' }
  if (direction === 'down') {
    return (
      <svg {...common} stroke="#c0271d">
        <path d="M1 2c2.500 2 3.500-2 6-1s3 5 5.500 4.500c2-.4 2.500 1.500 4.500 5" />
        <path d="M13.500 11.200l3.900.4.400-3.900" />
      </svg>
    )
  }
  if (direction === 'steady') {
    return <svg {...common} stroke="#929ba1"><path d="M2 7h15M13 3l4 4-4 4" /></svg>
  }
  return (
    <svg {...common} stroke="#2bb673">
      <path d="M1 12c2.500-2 3.500 2 6 1s3-5 5.500-4.500c2 .4 2.500-1.500 4.500-5" />
      <path d="M13.500 2.800l3.900-.4.400 3.900" />
    </svg>
  )
}

function OccStat({ title, value, detail, comparison, loading }) {
  const direction = comparison?.direction
  return (
    <div className="occ-stat">
      <h3>{title}</h3>
      <strong className={loading && value === '—' ? 'skeleton-text' : ''}>{value}</strong>
      <div className="occ-foot">
        {comparison && <TrendIcon direction={direction} />}
        <span>{comparison?.label ?? detail}</span>
      </div>
    </div>
  )
}

function ChartEmpty({ loading, language }) {
  return <div className="chart-empty">{loading ? <span className="loading-spinner" /> : <span>{translate(language, 'noDataForDate')}</span>}</div>
}

