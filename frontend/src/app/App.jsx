import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import LoginPage from '../pages/LoginPage'
import ProtectedShell from '../layouts/ProtectedShell'
import PageLoading from '../components/PageLoading'
import { setUnauthorizedHandler } from '../services/api'
import { getTokenExpiry } from '../services/session'
import '../styles/App.css'
import '../styles/rtl.css'
import { RTL_LANGUAGES } from '../i18n'

const Dashboard = lazy(() => import('../pages/Dashboard.jsx'))
const EntriesPage = lazy(() => import('../pages/EntriesPage.jsx'))

function readStoredToken() {
  const stored = sessionStorage.getItem('crowd-token')
  const expiry = stored ? getTokenExpiry(stored) : null
  return expiry !== null && expiry <= Date.now() ? null : stored
}

export default function App() {
  const [token, setToken] = useState(readStoredToken)
  const [sessionNotice, setSessionNotice] = useState('')
  const [loginId, setLoginId] = useState(() => sessionStorage.getItem('crowd-login') || '')
  const [language, setLanguage] = useState(() => (
    sessionStorage.getItem('crowd-language') === 'ar' ? 'ar' : 'en'
  ))

  function signIn(nextToken, nextLoginId) {
    setSessionNotice('')
    sessionStorage.setItem('crowd-token', nextToken)
    sessionStorage.setItem('crowd-login', nextLoginId)
    setToken(nextToken)
    setLoginId(nextLoginId)
  }

  // Language and reading direction live on <html>, set before the first
  // paint so an Arabic session never flashes a left-to-right layout.
  useLayoutEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr'
  }, [language])

  const signOut = useCallback(() => {
    sessionStorage.removeItem('crowd-token')
    sessionStorage.removeItem('crowd-login')
    sessionStorage.removeItem('crowd-sites')
    sessionStorage.removeItem('crowd-live')
    setToken(null)
    setLoginId('')
  }, [])

  const expireSession = useCallback(() => {
    signOut()
    setSessionNotice('sessionExpired')
  }, [signOut])

  // Any API call rejected with 401 ends the session.
  useEffect(() => {
    setUnauthorizedHandler(expireSession)
    return () => setUnauthorizedHandler(null)
  }, [expireSession])

  // Sign out when the token's own expiry time is reached.
  useEffect(() => {
    const expiry = token ? getTokenExpiry(token) : null
    if (expiry === null) return undefined
    const timeoutId = window.setTimeout(expireSession, Math.max(0, expiry - Date.now()))
    return () => window.clearTimeout(timeoutId)
  }, [token, expireSession])

  function changeLanguage(nextLanguage) {
    sessionStorage.setItem('crowd-language', nextLanguage)
    setLanguage(nextLanguage)
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={token ? <Navigate to="/dashboard" replace /> : <LoginPage onLogin={signIn} notice={sessionNotice} language={language} />}
        />
        <Route
          element={
            token ? (
              <ProtectedShell
                token={token}
                loginId={loginId}
                language={language}
                onLanguageChange={changeLanguage}
                onLogout={signOut}
              />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        >
          <Route path="/dashboard" element={<Suspense fallback={<PageLoading language={language} />}><Dashboard /></Suspense>} />
          <Route path="/entries" element={<Suspense fallback={<PageLoading language={language} />}><EntriesPage /></Suspense>} />
        </Route>
        <Route path="*" element={<Navigate to={token ? '/dashboard' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  )
}
