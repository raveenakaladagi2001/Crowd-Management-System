// Login session helpers.

// Expiry (epoch ms) of a JWT, or null if it cannot be read.
export function getTokenExpiry(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { exp } = JSON.parse(atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), '=')))
    return Number.isFinite(exp) ? exp * 1000 : null
  } catch {
    return null
  }
}
