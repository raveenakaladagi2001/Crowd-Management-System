import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { login } from '../services/api'
import { translate } from '../i18n'
import BrandMark from '../components/brand/BrandMark'
import SidebarPattern from '../components/brand/SidebarPattern'

export default function LoginPage({ onLogin, notice, language }) {
  const t = (key) => translate(language, key)
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const response = await login(loginId.trim(), password)
      const payload = response?.data ?? response
      const accessToken =
        payload?.token ??
        payload?.accessToken ??
        payload?.access_token ??
        payload?.jwt ??
        payload?.data?.token ??
        payload?.data?.accessToken ??
        payload?.data?.access_token ??
        payload?.result?.token ??
        payload?.result?.accessToken
      if (typeof accessToken !== 'string' || !accessToken) {
        throw Object.assign(new Error('The login response did not contain an access token.'), { code: 'noTokenInResponse' })
      }
      onLogin(accessToken, loginId.trim())
    } catch (requestError) {
      setError(requestError.code ? t(requestError.code) : requestError.message || t('loginFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="login-page">
      <div className="login-photo" aria-hidden="true" />
      <section className="login-copy">
        <h1>{t('welcomeTitle')}<br />{t('welcomeSubtitle')}</h1>
      </section>
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-card-brand">
          <SidebarPattern />
          <div className="brand-lockup brand-lockup-centered">
            <BrandMark />
            <span>kloudspot</span>
          </div>
        </div>
        <div className="login-card-content">
          <div className="outlined-field">
            <label htmlFor="login-id">{t('logIn')} *</label>
            <input
              id="login-id"
              type="text"
              autoComplete="username"
              value={loginId}
              onChange={(event) => setLoginId(event.target.value)}
              required
            />
          </div>
          <div className="outlined-field password-field">
            <label htmlFor="password">{t('password')} *</label>
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? t('hidePassword') : t('showPassword')}
            >
              {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          {!error && notice && <p className="form-notice" role="status">{t(notice)}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary login-submit" type="submit" disabled={submitting}>
            {submitting ? t('loggingIn') : t('loginButton')}
          </button>
        </div>
      </form>
    </main>
  )
}
