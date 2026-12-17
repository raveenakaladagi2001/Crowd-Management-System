import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Bell,
  CalendarDays,
  Home,
  LogOut,
  MapPin,
  Power,
  Menu,
  X,
} from 'lucide-react'
import { io } from 'socket.io-client'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { getSites } from '../services/api'
import {
  belongsToSite,
  getRecords,
  getSiteId,
  getSiteName,
  metricNumber,
} from '../utils/data'
import { translate } from '../i18n'
import SitePicker from '../components/SitePicker'
import BrandMark from '../components/brand/BrandMark'
import SidebarPattern from '../components/brand/SidebarPattern'
import EntriesIcon from '../components/icons/EntriesIcon'
import { getAlertDetails } from '../utils/alerts'
import { SOCKET_URL } from '../config/env'
import { todayIn } from '../utils/time'
import { cancelBackgroundLoads, dayKey } from '../services/entries'

const SITES_STORAGE_KEY = 'crowd-sites'
// Latest live occupancy per site, kept for the session so a reload shows the
// count at once instead of waiting for the next socket reading (~6 s apart).
const LIVE_STORAGE_KEY = 'crowd-live'
const LIVE_FRESH_MS = 60_000

function readLiveReadings() {
  try {
    return new Map(Object.entries(JSON.parse(sessionStorage.getItem(LIVE_STORAGE_KEY) || '{}')))
  } catch {
    return new Map()
  }
}

// A reading recent enough to show for the given site and day, or null.
function freshReading(readings, siteId, date, today) {
  const reading = readings.get(siteId)
  if (!reading || date !== today || Date.now() - reading.at >= LIVE_FRESH_MS) return null
  return { key: `${siteId}|${date}`, value: reading.value, gender: reading.gender, at: reading.at }
}

function readCachedSites() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(SITES_STORAGE_KEY) || '[]')
    return Array.isArray(cached) ? cached : []
  } catch {
    return []
  }
}

// Keep the current site if it still exists; otherwise Avenue Mall, else the first.
function pickSite(siteList, current) {
  if (siteList.some((site) => String(getSiteId(site)) === current)) return current
  const preferredSite = siteList.find((site) => getSiteName(site).trim().toLowerCase() === 'avenue mall')
  return String(getSiteId(preferredSite ?? siteList[0]) || '')
}

export default function ProtectedShell({ token, loginId, language, onLanguageChange, onLogout }) {
  // The site list rarely changes, so the last one is reused at once on reload
  // (analytics can start immediately) and refreshed in the background.
  const [sites, setSites] = useState(readCachedSites)
  const [siteId, setSiteId] = useState(() => pickSite(readCachedSites(), ''))
  const [sitesError, setSitesError] = useState('')
  // null means "today", which follows the selected site's time zone.
  const [pickedDate, setPickedDate] = useState(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false)
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  // Latest live reading per site (shared by the socket handler and changeSite).
  const [liveBySite] = useState(readLiveReadings)
  const [liveOccupancy, setLiveOccupancy] = useState(() => {
    const cachedSites = readCachedSites()
    const id = pickSite(cachedSites, '')
    const site = cachedSites.find((item) => String(getSiteId(item)) === id)
    const today = todayIn(site?.timezone || undefined)
    return freshReading(liveBySite, id, today, today)
  })
  const notificationId = useRef(0)
  const datePickerRef = useRef(null)
  const location = useLocation()
  const t = (key) => translate(language, key)
  const receiveAlert = useCallback((event) => {
    const id = notificationId.current++
    setNotifications((current) => [
      { id, event, receivedAt: new Date() },
      ...current,
    ].slice(0, 10))
    setHasUnreadNotifications(true)
  }, [])

  useEffect(() => {
    let active = true
    getSites(token)
      .then((response) => {
        if (!active) return
        const siteList = getRecords(response)
        sessionStorage.setItem(SITES_STORAGE_KEY, JSON.stringify(siteList))
        setSites(siteList)
        setSitesError('')
        setSiteId((current) => pickSite(siteList, current))
      })
      .catch((error) => {
        if (active) setSitesError(error.message)
      })
    return () => { active = false }
  }, [token])

  const selectedSite = sites.find((site) => String(getSiteId(site)) === siteId)
  const siteTimezone = selectedSite?.timezone || undefined
  const today = todayIn(siteTimezone)
  const selectedDate = pickedDate ?? today
  const siteName = selectedSite ? getSiteName(selectedSite) : ''
  const socketKey = `${siteId}|${selectedDate}`
  // The socket carries every site's events; handlers read the current view
  // from here, so changing mall or date does not reconnect.
  const viewRef = useRef(null)
  useEffect(() => {
    viewRef.current = { siteId, siteName, socketKey, isToday: selectedDate === today }
  }, [siteId, siteName, socketKey, selectedDate, today])

  // A previous mall's or date's Crowd Entries prefetch is no longer wanted.
  useEffect(() => {
    if (siteId) cancelBackgroundLoads(dayKey(siteId, selectedDate))
  }, [siteId, selectedDate])

  function changeSite(nextSiteId) {
    const nextSite = sites.find((site) => String(getSiteId(site)) === nextSiteId)
    const nextToday = todayIn(nextSite?.timezone || undefined)
    const nextDate = pickedDate ?? nextToday
    const reading = freshReading(liveBySite, nextSiteId, nextDate, nextToday)
    if (reading) setLiveOccupancy(reading)
    setSiteId(nextSiteId)
  }

  const simListeners = useRef(new Set())
  const subscribeSimEvents = useCallback((listener) => {
    simListeners.current.add(listener)
    return () => simListeners.current.delete(listener)
  }, [])

  // One connection per login.
  useEffect(() => {
    const socket = io(SOCKET_URL, { auth: { token }, reconnection: true })
    socket.on('live_occupancy', (event) => {
      const value = metricNumber(event, ['siteOccupancy', 'currentOccupancy', 'liveOccupancy', 'occupancy', 'count', 'value'])
      if (value === null) return
      const receivedAt = Date.now()
      const male = Number(event?.genderCount?.male)
      const female = Number(event?.genderCount?.female)
      const gender = Number.isFinite(male) && Number.isFinite(female) ? { male, female } : null
      if (event?.siteId) {
        liveBySite.set(String(event.siteId), { value, gender, at: receivedAt })
        sessionStorage.setItem(LIVE_STORAGE_KEY, JSON.stringify(Object.fromEntries(liveBySite)))
      }
      const view = viewRef.current
      // Live counts describe "now", so they only belong on today's view.
      if (!view?.isToday || !belongsToSite(event, view.siteId, view.siteName)) return
      setLiveOccupancy({ key: view.socketKey, value, gender, at: receivedAt })
    })
    socket.on('sim:event', (event) => {
      for (const listener of simListeners.current) listener(event)
    })
    socket.on('alert', (event) => {
      const view = viewRef.current
      if (view && belongsToSite(event, view.siteId, view.siteName)) receiveAlert(event)
    })
    return () => socket.disconnect()
  }, [token, receiveAlert, liveBySite])

  const context = useMemo(
    () => ({
      token,
      sites,
      siteId,
      selectedDate,
      siteTimezone,
      sitesError,
      language,
      liveOccupancy,
      subscribeSimEvents,
    }),
    [token, sites, siteId, selectedDate, siteTimezone, sitesError, language, liveOccupancy, subscribeSimEvents],
  )
  const pageTitle = location.pathname === '/entries' ? t('crowdEntries') : t('overview')

  return (
    <div className={`app-shell${mobileNavOpen ? ' mobile-nav-open' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <aside className="sidebar">
        <SidebarPattern />
        <div className="sidebar-brand">
          <div className="brand-lockup">
            <BrandMark />
            <span>kloudspot</span>
          </div>
          <button
            type="button"
            className="icon-button sidebar-collapse"
            aria-label={sidebarCollapsed ? t('openNavigation') : t('closeNavigation')}
            onClick={() => {
              if (window.matchMedia('(max-width: 760px)').matches) {
                setMobileNavOpen(false)
              } else {
                setSidebarCollapsed((collapsed) => !collapsed)
              }
            }}
          >
            <Menu size={22} strokeWidth={2.4} />
          </button>
        </div>
        <nav className="side-nav" aria-label={t('mainNavigation')}>
          <NavLink to="/dashboard" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} onClick={() => setMobileNavOpen(false)}>
            <Home size={24} strokeWidth={1.6} /><span>{t('overview')}</span>
          </NavLink>
          <NavLink to="/entries" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} onClick={() => setMobileNavOpen(false)}>
            <EntriesIcon /><span>{t('crowdEntries')}</span>
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <button className="logout-button" onClick={onLogout}><Power size={22} strokeWidth={1.8} /> <span>{t('logout')}</span></button>
        </div>
      </aside>
      {mobileNavOpen && <button className="mobile-backdrop" aria-label={t('closeNavigation')} onClick={() => setMobileNavOpen(false)} />}
      <div className="main-column">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label={t('openNavigation')} onClick={() => setMobileNavOpen(true)}>
            <Menu size={21} />
          </button>
          <div className="topbar-title">{t('crowdSolutions')}</div>
          <span className="topbar-divider" />
          <SitePicker
            sites={sites}
            siteId={siteId}
            placeholder={sitesError ? t('sitesUnavailable') : t('loadingSites')}
            label={t('selectSite')}
            onChange={changeSite}
          />
          <div className="topbar-actions">
            <div className="language-toggle" role="group" aria-label={t('selectLanguage')}>
              <button
                type="button"
                className={language === 'en' ? 'language-current' : ''}
                aria-pressed={language === 'en'}
                onClick={() => onLanguageChange('en')}
              >En</button>
              <button
                type="button"
                className={language === 'ar' ? 'language-current' : ''}
                aria-pressed={language === 'ar'}
                onClick={() => onLanguageChange('ar')}
                lang="ar"
              >ع</button>
            </div>
            <div className="topbar-menu-anchor">
              <button
                type="button"
                className="icon-button notification-button"
                aria-label={t('notifications')}
                aria-expanded={notificationOpen}
                onClick={() => {
                  setNotificationOpen((open) => !open)
                  setProfileOpen(false)
                  setHasUnreadNotifications(false)
                }}
              >
                <Bell size={19} />
                {hasUnreadNotifications && <i className="notification-dot" />}
              </button>
            </div>
            <div className="topbar-menu-anchor">
              <button
                type="button"
                className="account-trigger"
                aria-label={t('accountMenu')}
                aria-expanded={profileOpen}
                onClick={() => {
                  setProfileOpen((open) => !open)
                  setNotificationOpen(false)
                }}
              >
                <span className="user-avatar user-avatar-top">{loginId.slice(0, 1).toUpperCase() || 'U'}</span>
              </button>
              {profileOpen && (
                <div className="topbar-popover profile-popover">
                  <strong>{t('account')}</strong>
                  <span className="profile-email">{t('loggedInAs')}: {loginId || t('operator')}</span>
                  <button type="button" className="profile-logout" onClick={onLogout}>
                    <LogOut size={16} /> {t('logout')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="page-content">
          <div className="page-heading-row">
            <div>
              <h1>{pageTitle}</h1>
            </div>
            <div className="date-picker">
              <button
                type="button"
                className="date-picker-trigger"
                aria-label={t('chooseDate')}
                onClick={() => {
                  if (typeof datePickerRef.current?.showPicker === 'function') {
                    datePickerRef.current.showPicker()
                  } else {
                    datePickerRef.current?.click()
                  }
                }}
              >
                <CalendarDays size={17} />
                <span>{selectedDate === today ? t('today') : selectedDate}</span>
              </button>
              <input
                ref={datePickerRef}
                type="date"
                aria-label={t('chooseDate')}
                tabIndex="-1"
                aria-hidden="true"
                value={selectedDate}
                max={today}
                onChange={(event) => {
                  if (event.target.value) setPickedDate(event.target.value === today ? null : event.target.value)
                }}
              />
            </div>
          </div>
          <Outlet key={`${siteId}|${selectedDate}`} context={context} />
        </main>
      </div>
      {notificationOpen && (
        <>
          <button
            type="button"
            className="alerts-backdrop"
            aria-label={t('close')}
            onClick={() => setNotificationOpen(false)}
          />
          <aside className="alerts-drawer" role="dialog" aria-modal="true" aria-labelledby="alerts-title">
            <div className="alerts-heading">
              <h2 id="alerts-title">{t('alerts')}</h2>
              <button type="button" className="icon-button" aria-label={t('close')} onClick={() => setNotificationOpen(false)}>
                <X size={18} />
              </button>
            </div>
            {notifications.length ? (
              <div className="alerts-list">
                {notifications.map((item, index) => {
                  const details = getAlertDetails(item, language)
                  return (
                    <article className={`alert-card${index === 0 ? ' alert-card-latest' : ''}`} key={item.id}>
                      <time className="alert-timestamp">{details.timestamp}</time>
                      <strong className="alert-title">{details.title}</strong>
                      <div className="alert-card-footer">
                        {details.zone && (
                          <span className="alert-zone"><MapPin size={14} />{t('zone')} {details.zone}</span>
                        )}
                        {details.severity && (
                          <span className={`alert-severity alert-severity-${details.severityClass}`}>
                            {details.severity}
                          </span>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : <p className="alerts-empty">{t('noAlerts')}</p>}
          </aside>
        </>
      )}
    </div>
  )
}
