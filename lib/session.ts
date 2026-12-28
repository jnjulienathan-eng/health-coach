// lib/session.ts
//
// The sign-in session: one user, one password, one signed cookie per device.
// Nothing is stored on the server. Used by proxy.ts, /api/login and /api/logout.
//
// The signing key comes from SESSION_SECRET and APP_PASSWORD together, so
// changing the password signs every device out. It has nothing to do with
// MCP_SECRET or the connector's tokens (lib/mcp-auth.ts).

import { createHmac, timingSafeEqual } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'

const ISSUER = 'bodycipher-session'
export const SESSION_SECONDS = 180 * 24 * 60 * 60
// A session older than this gets a fresh 180 days the next time it is used.
const RENEW_AFTER_SECONDS = 24 * 60 * 60
export const MIN_PASSWORD_LENGTH = 16

// What is wrong with the sign-in settings, or null. Names only, never values.
export function sessionConfigProblem(): string | null {
  const missing = ['APP_PASSWORD', 'SESSION_SECRET'].filter(name => !process.env[name])
  if (missing.length > 0) return `${missing.join(' and ')} not set`
  if (process.env.APP_PASSWORD!.length < MIN_PASSWORD_LENGTH) {
    return `APP_PASSWORD is shorter than ${MIN_PASSWORD_LENGTH} characters`
  }
  return null
}

function signingKey(): Uint8Array {
  const problem = sessionConfigProblem()
  if (problem) throw new Error(`Sign-in is not set up: ${problem}.`)
  return createHmac('sha256', process.env.SESSION_SECRET!)
    .update(`bodycipher-session-v1:${process.env.APP_PASSWORD}`)
    .digest()
}

// Takes the same time wherever the two differ. An empty or unset `expected`
// never matches.
export function secretsMatch(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false
  const digest = (value: string) => createHmac('sha256', 'compare').update(value).digest()
  return timingSafeEqual(digest(given), digest(expected))
}

export async function createSession(): Promise<string> {
  return new SignJWT({ typ: 'session' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(signingKey())
}

export async function readSession(token: string | undefined): Promise<{ renew: boolean } | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      issuer: ISSUER,
      algorithms: ['HS256'],
      requiredClaims: ['iat', 'exp'],
    })
    if (payload.typ !== 'session') return null
    return { renew: Date.now() / 1000 - payload.iat! > RENEW_AFTER_SECONDS }
  } catch {
    return null
  }
}

// `__Host-` makes the browser insist on Secure, Path=/ and no Domain. Safari
// won't store such a cookie from http://localhost, so a local run uses a plain
// name. Never on Vercel, whatever the address says.
export function sessionCookie(hostname: string) {
  const onVercel = !!process.env.VERCEL || !!process.env.VERCEL_ENV
  const local = !onVercel && (hostname === 'localhost' || hostname === '127.0.0.1')
  return {
    name: local ? 'bodycipher-local-session' : '__Host-bodycipher-session',
    options: {
      httpOnly: true,
      secure: !local,
      sameSite: 'lax' as const,
      path: '/',
      maxAge: SESSION_SECONDS,
    },
  }
}
