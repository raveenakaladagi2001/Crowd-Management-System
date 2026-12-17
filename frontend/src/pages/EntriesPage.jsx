import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useOutletContext } from 'react-router-dom'
import { applyLiveEvent, dayKey, getCachedDay, loadDay, refreshRecent, setCachedDay, visitKey } from '../services/entries'
import { getDateBounds } from '../utils/data'
import { getLocale, translate } from '../i18n'
import { formatClockIn } from '../utils/time'
import ErrorBanner from '../components/ErrorBanner'

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100]
const PAGE_SIZE_STORAGE_KEY = 'crowd-page-size'
const formatCount = new Intl.NumberFormat('en-US')

function readPageSize() {
  const stored = Number(sessionStorage.getItem(PAGE_SIZE_STORAGE_KEY))
  return PAGE_SIZE_OPTIONS.includes(stored) ? stored : PAGE_SIZE_OPTIONS[0]
}
const REFRESH_MS = 60_000

function formatClock(utc, timeZone, language) {
  if (!Number.isFinite(utc)) return '--'
  return formatClockIn(utc, timeZone, getLocale(language))
}

// The design shows dwell time as HH:MM.
function formatDwellClock(minutes) {
  if (minutes == null || !Number.isFinite(Number(minutes))) return '--'
  const total = Math.max(0, Math.round(Number(minutes)))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function formatGender(value, language) {
  if (!value) return '--'
  const text = String(value).toLowerCase()
  if (text === 'male' || text === 'female') return translate(language, text)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function getPageItems(page, totalPages) {
  if (totalPages <= 5) return Array.from({ length: totalPages }, (_, index) => index + 1)
  if (page <= 3) return [1, 2, 3, 'ellipsis', totalPages]
  if (page >= totalPages - 2) return [1, 'ellipsis', totalPages - 2, totalPages - 1, totalPages]
  return [1, 'ellipsis', page, 'ellipsis', totalPages]
}

export default function EntriesPage() {
  const { token, siteId, selectedDate, siteTimezone, sitesError, language, subscribeSimEvents } = useOutletContext()
  const t = (key) => translate(language, key)
  const viewKey = dayKey(siteId, selectedDate)
  // Bumped whenever the shared day cache changes for this view.
  const [, setVersion] = useState(0)
  const [errorState, setErrorState] = useState({ key: '', message: '' })
  const [page, setPage] = useState(1)
  // Records per page, remembered for the session.
  const [pageSize, setPageSize] = useState(readPageSize)
  const [pageView, setPageView] = useState(viewKey)
  // Back to page 1 whenever the site or date changes.
  if (pageView !== viewKey) {
    setPageView(viewKey)
    setPage(1)
  }

  const records = getCachedDay(viewKey)
  const loading = Boolean(siteId) && records === null
  const error = errorState.key === viewKey ? errorState.message : ''

  // Most recent activity first: a visitor moves to the top when they enter
  // and again when they exit, so fresh exits and visitors still inside
  // (exit "--") both show on page 1. Sorting is only redone when the data
  // changes, not on every render (live socket events re-render often).
  const rows = useMemo(() => {
    const lastSeen = (record) => Math.max(record.entryUtc ?? 0, record.exitUtc ?? 0)
    return [...(records ?? [])].sort((a, b) => lastSeen(b) - lastSeen(a))
  }, [records])
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const firstIndex = (currentPage - 1) * pageSize
  const visibleRows = rows.slice(firstIndex, firstIndex + pageSize)

  // Keep the first visible record on screen when the page size changes.
  function changePageSize(nextSize) {
    sessionStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(nextSize))
    setPageSize(nextSize)
    setPage(Math.floor(firstIndex / nextSize) + 1)
  }

  // Load the day once, then keep today's recent hours fresh in the background.
  useEffect(() => {
    if (!siteId) return undefined
    let active = true
    const store = (value) => {
      setCachedDay(viewKey, value)
      setVersion((version) => version + 1)
    }
    const fail = (requestError) => {
      if (active) setErrorState({ key: viewKey, message: requestError.message })
    }
    const cached = getCachedDay(viewKey)
    const isToday = getDateBounds(selectedDate, siteTimezone).toUtc > Date.now()
    if (!cached) {
      loadDay(token, siteId, selectedDate, siteTimezone)
        .then(() => {
          if (!active) return
          setVersion((version) => version + 1)
          setErrorState({ key: '', message: '' })
        })
        .catch(fail)
    }
    if (!isToday) return () => { active = false }
    const refresh = () => {
      const current = getCachedDay(viewKey)
      // No point polling a tab nobody is looking at.
      if (!current || document.hidden) return
      refreshRecent(token, siteId, selectedDate, siteTimezone, current)
        .then((next) => { if (active) store(next) })
        .catch(fail)
    }
    if (cached) refresh()
    const intervalId = window.setInterval(refresh, REFRESH_MS)
    const onVisible = () => { if (!document.hidden) refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [token, siteId, selectedDate, siteTimezone, viewKey])

  // Live entries and exits from the Socket.IO simulator feed (today only).
  useEffect(() => {
    if (!subscribeSimEvents || !siteId || getDateBounds(selectedDate, siteTimezone).toUtc < Date.now()) return undefined
    return subscribeSimEvents((event) => {
      if (event?.siteId !== siteId || (event.type !== 'entry' && event.type !== 'exit')) return
      const day = getCachedDay(viewKey)
      if (!day) return
      const updated = applyLiveEvent(day, event)
      if (updated === day) return
      setCachedDay(viewKey, updated)
      setVersion((version) => version + 1)
    })
  }, [subscribeSimEvents, siteId, selectedDate, siteTimezone, viewKey])

  return (
    <section className="entries-section">
      {sitesError && <ErrorBanner message={`${t('couldNotLoadSites')}: ${sitesError}`} />}
      {error && <ErrorBanner message={error} />}
      <div className="table-card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>{t('name')}</th><th>{t('sex')}</th><th>{t('entry')}</th><th>{t('exit')}</th><th>{t('dwellTime')}</th></tr>
            </thead>
            <tbody>
              {visibleRows.map((record, index) => {
                const name = record.personName || t('visitor')
                return (
                  <tr key={visitKey(record)}>
                    <td>
                      <span className={`visitor-avatar avatar-${index % 5}`}>{String(name).trim().slice(0, 1).toUpperCase()}</span>
                      <span className="visitor-name">{name}</span>
                    </td>
                    <td>{formatGender(record.gender, language)}</td>
                    <td>{formatClock(record.entryUtc, siteTimezone, language)}</td>
                    <td>{formatClock(record.exitUtc, siteTimezone, language)}</td>
                    <td>{formatDwellClock(record.dwellMinutes)}</td>
                  </tr>
                )
              })}
              {!visibleRows.length && (
                <tr>
                  <td className="table-empty" colSpan="5">
                    {loading ? t('loadingVisitorRecords') : error ? t('recordsCouldNotLoad') : t('noRecordsForDate')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="table-footer">
          <div className="page-size">
            <label htmlFor="page-size">{t('show')}</label>
            <select id="page-size" value={pageSize} onChange={(event) => changePageSize(Number(event.target.value))}>
              {PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
            <span>{t('recordsPerPage')}</span>
            <span className="page-range" aria-live="polite">
              {/* Keeps "1–10" in order inside Arabic (right-to-left) text. */}
              <bdi dir="ltr">{formatCount.format(firstIndex + 1)}–{formatCount.format(firstIndex + visibleRows.length)}</bdi> {t('of')} {formatCount.format(rows.length)}
            </span>
          </div>
      {totalPages > 1 && (
        <nav className="pagination" aria-label={t('page')}>
          <button type="button" className="page-arrow" aria-label={t('previousPage')} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
            <ChevronLeft size={18} />
          </button>
          {getPageItems(currentPage, totalPages).map((item, index) => item === 'ellipsis'
            ? <span key={`ellipsis-${index}`} className="pagination-ellipsis" aria-hidden="true">...</span>
            : (
              <button
                key={item}
                type="button"
                className="page-number"
                aria-label={`${t('page')} ${item}`}
                aria-current={currentPage === item ? 'page' : undefined}
                onClick={() => setPage(item)}
              >
                {item}
              </button>
            ))}
          <button type="button" className="page-arrow" aria-label={t('nextPage')} disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>
            <ChevronRight size={18} />
          </button>
        </nav>
      )}
        </div>
      )}
    </section>
  )
}
