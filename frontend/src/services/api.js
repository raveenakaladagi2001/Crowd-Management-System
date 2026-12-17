const configuredBase = import.meta.env.VITE_API_BASE_URL || ''
const apiBase = configuredBase.replace(/\/$/, '')

let onUnauthorized = null

// Called when the API rejects the token (expired or revoked).
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler
}

async function request(path, { method = 'POST', body, token, signal } = {}) {
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`

  let response
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers,
      signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch (error) {
    // A cancelled request (the user moved on) is not a connection problem.
    if (error?.name === 'AbortError') throw error
    throw new Error('Could not connect to the Crowd Management API.')
  }

  const contentType = response.headers.get('content-type') || ''
  const payload = contentType.includes('application/json')
    ? await response.json()
    : await response.text()
  if (!response.ok) {
    if (response.status === 401 && path === '/api/auth/login') {
      throw Object.assign(new Error('Invalid email or password. Please check your credentials and try again.'), { code: 'invalidCredentials' })
    }
    if (response.status === 401) {
      onUnauthorized?.()
      throw Object.assign(new Error('Your session has expired. Please log in again.'), { code: 'sessionExpired' })
    }
    const message = payload && typeof payload === 'object'
      ? payload.errorMessage || payload.error || payload.message || payload.detail
      : payload
    throw new Error(message || `Request failed (${response.status}).`)
  }
  return payload
}

export function login(loginId, password) {
  return request('/api/auth/login', { body: { email: loginId, password } })
}

export function getSites(token) {
  return request('/api/sites', { method: 'GET', token })
}

export function getFootfall(token, body, signal) {
  return request('/api/analytics/footfall', { body, token, signal })
}

export function getDwell(token, body, signal) {
  return request('/api/analytics/dwell', { body, token, signal })
}

export function getOccupancy(token, body, signal) {
  return request('/api/analytics/occupancy', { body, token, signal })
}

export function getDemographics(token, body, signal) {
  return request('/api/analytics/demographics', { body, token, signal })
}

export function getEntries(token, body, signal) {
  return request('/api/analytics/entry-exit', { body, token, signal })
}
