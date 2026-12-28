// Who gets in. Every page and route in app/ is read from disk, so a route added
// later fails here until someone decides whether it needs the sign-in.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { SignJWT } from 'jose'
import { createSession, readSession, SESSION_SECONDS, sessionCookie } from '@/lib/session'
import { proxy } from './proxy'

const HOST = 'https://bodycipher.test'
const COOKIE = '__Host-bodycipher-session'
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

// Written out again on purpose, apart from lib/access.ts: opening something up
// takes a change in both places.
const EXCEPTIONS: Record<string, string[]> = {
  '/login': ['GET', 'HEAD'],
  '/api/login': ['POST'],
  '/favicon.ico': ['GET', 'HEAD'],
  '/apple-touch-icon.png': ['GET', 'HEAD'],
  '/manifest.json': ['GET', 'HEAD'],
  '/sw.js': ['GET', 'HEAD'],
  '/.well-known/oauth-authorization-server': ['GET', 'OPTIONS'],
  '/.well-known/oauth-protected-resource': ['GET', 'OPTIONS'],
  '/.well-known/oauth-protected-resource/api/mcp': ['GET', 'OPTIONS'],
  '/oauth/register': ['POST', 'OPTIONS'],
  '/oauth/token': ['POST', 'OPTIONS'],
  '/api/health-import': ['POST'],
  '/api/cgm-import': ['GET'],
  '/api/notifications/check-morning': ['GET'],
  '/api/notifications/check-evening': ['GET'],
  '/api/oura/sync': ['GET'],
  '/api/oura/backfill': ['GET'],
  '/api/oura/webhook': ['GET', 'POST'],
  '/api/mcp': ['GET', 'POST', 'DELETE'],
}
const OWN_KEY = Object.keys(EXCEPTIONS).slice(11)

const INTERNAL: [string, string][] = [
  ['POST', '/api/nutrition/meal/quick-log'],
  ['POST', '/api/nutrition/recipe/quick-import'],
  ['GET', '/api/nutrition/recipe'],
  ['DELETE', '/api/nutrition/recipe'],
  ['GET', '/api/nutrition/day'],
  ['DELETE', '/api/nutrition/meal'],
]

const root = import.meta.dirname
const files = (dir: string): string[] => readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
  .filter(f => f.isFile()).map(f => relative(join(root, dir), join(f.parentPath, f.name)))

const appPaths = files('app')
  .filter(f => /(^|\/)(route|page)\.(ts|tsx|js|jsx)$/.test(f))
  .map(f => '/' + f.split('/').slice(0, -1).filter(s => !/^\(.*\)$/.test(s)).join('/'))
// "[transport]" stands for any name: "mcp" is the real one.
const concretePaths = appPaths.flatMap(p =>
  p === '/api/[transport]' ? ['/api/mcp', '/api/sse', '/api/anything'] : [p.replace(/\[[^\]]+\]/g, 'some-id')])

function ask(method: string, path: string, headers: Record<string, string> = {}) {
  return proxy(new NextRequest(HOST + path, { method, headers }))
}
const passed = (res: Response) => res.headers.get('x-middleware-next') === '1'
function expectRefused(res: Response, path: string) {
  expect(passed(res), path).toBe(false)
  if (path.startsWith('/api/')) {
    expect(res.status, path).toBe(401)
    return
  }
  expect([303, 307], path).toContain(res.status)
  const to = new URL(res.headers.get('location')!)
  expect(to.origin + to.pathname).toBe(`${HOST}/login`)
}

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.stubEnv('APP_PASSWORD', 'test-password-long-enough')
  vi.stubEnv('SESSION_SECRET', 'test-session-secret')
  vi.stubEnv('MCP_SECRET', 'test-mcp-secret')
})

describe('without a session', () => {
  it('finds the routes and pages on disk', () => {
    expect(appPaths).toContain('/')
    expect(appPaths).toContain('/api/entries')
    expect(appPaths.length).toBeGreaterThan(40)
  })

  it.each(concretePaths)('%s is refused unless it is on the list', async path => {
    for (const method of METHODS) {
      const res = await ask(method, path)
      if (EXCEPTIONS[path]?.includes(method)) expect(passed(res), `${method} ${path}`).toBe(true)
      else expectRefused(res, path)
    }
  })

  it('has no exception for something that no longer exists', () => {
    const existing = new Set([...concretePaths, ...files('public').map(f => '/' + f), '/favicon.ico'])
    expect(Object.keys(EXCEPTIONS).filter(p => !existing.has(p))).toEqual([])
  })

  it('refuses every file in public/ that is not on the list', async () => {
    for (const path of files('public').map(f => encodeURI('/' + f))) {
      const res = await ask('GET', path)
      if (EXCEPTIONS[path]) expect(passed(res), path).toBe(true)
      else expectRefused(res, path)
    }
  })

  it('lets the browser load the build’s own files, to read only', async () => {
    expect(passed(await ask('GET', '/_next/static/chunks/0a-b_c~.js'))).toBe(true)
    expect(passed(await ask('GET', '/_next/static/chunks/%5Broot%5D__x._.js'))).toBe(true)
    expectRefused(await ask('POST', '/_next/static/chunks/a.js'), '/_next')
    expectRefused(await ask('GET', '/_next/image?url=%2Fimages%2Fa.jpg&w=640&q=75'), '/_next')
  })

  it('sends pages to the login with the way back', async () => {
    const res = await ask('GET', '/oauth/authorize?client_id=a&state=b%26c')
    const to = new URL(res.headers.get('location')!)
    expect(to.searchParams.get('next')).toBe('/oauth/authorize?client_id=a&state=b%26c')
  })

  it.each([
    '/login/', '/api/health-import/', '/api/entries/',
    '//login', '//api/entries', '/api//entries', '/api//health-import',
    '/Login', '/API/health-import', '/api/Health-Import', '/api/MCP',
    '/%6cogin', '/api/%68ealth-import', '/api%2Fhealth-import', '/login%2F..%2Fapi%2Fentries', '/login%00', '/login%20',
    '/login/../api/entries', '/login/%2e%2e/api/entries', '/login/x', '/login;x',
    '/api/entries/x.png', '/api/entries.png', '/api/login/x', '/sw.js/x', '/x/sw.js',
    '/_next/static/../../api/entries', '/_next/static/%2e%2e/%2e%2e/api/entries',
    '/_next/static/..%2f..%2fapi/entries', '/_next/static//x.js', '/_next/static/', '/_next/static/a%2Fb.js',
    '/_next/staticx/a.js', '/_next/data/x/index.json',
  ])('refuses the path trick %s', async path => {
    for (const method of ['GET', 'POST']) {
      const res = await ask(method, path)
      expect(passed(res), `${method} ${path}`).toBe(false)
      expect([303, 307, 401]).toContain(res.status)
    }
  })
})

describe('the session cookie', () => {
  const withCookie = (token: string, path = '/api/entries', method = 'GET') => ask(method, path, { cookie: `${COOKIE}=${token}` })
  const key = async (password: string) => {
    const { createHmac } = await import('node:crypto')
    return createHmac('sha256', 'test-session-secret').update(`bodycipher-session-v1:${password}`).digest()
  }

  it('opens pages and routes', async () => {
    const token = await createSession()
    expect(passed(await withCookie(token))).toBe(true)
    expect(passed(await withCookie(token, '/'))).toBe(true)
    expect(passed(await withCookie(token, '/oauth/authorize'))).toBe(true)
    expect(passed(await withCookie(token, '/api/oura/callback'))).toBe(true)
  })

  it('is refused once expired', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const token = await createSession()
    vi.setSystemTime(Date.now() + (SESSION_SECONDS - 60) * 1000)
    expect(passed(await withCookie(token))).toBe(true)
    vi.setSystemTime(Date.now() + 120 * 1000)
    expectRefused(await withCookie(token), '/api/entries')
  })

  it('is refused when tampered with', async () => {
    const [head, body, sig] = (await createSession()).split('.')
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString())
    const longer = Buffer.from(JSON.stringify({ ...claims, exp: claims.exp + 1000 })).toString('base64url')
    const none = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')
    for (const bad of [`${head}.${longer}.${sig}`, `${none}.${body}.`, `${head}.${body}.`, 'x', '']) {
      expectRefused(await withCookie(bad), '/api/entries')
    }
  })

  it('is refused after the password or the secret changes', async () => {
    const token = await createSession()
    vi.stubEnv('APP_PASSWORD', 'another-password-long-enough')
    expectRefused(await withCookie(token), '/api/entries')
    vi.stubEnv('APP_PASSWORD', 'test-password-long-enough')
    vi.stubEnv('SESSION_SECRET', 'another-secret')
    expectRefused(await withCookie(token), '/api/entries')
  })

  it('can’t be a connector token, or lack an end date', async () => {
    const sign = (claims: Record<string, unknown>, k: Uint8Array) =>
      new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().sign(k)
    const right = await key('test-password-long-enough')
    const exp = Math.floor(Date.now() / 1000) + 1000
    expect(await readSession(await sign({ typ: 'session', iss: 'bodycipher-session', exp }, right))).not.toBeNull()
    expect(await readSession(await sign({ typ: 'session', iss: 'bodycipher-session' }, right))).toBeNull()
    expect(await readSession(await sign({ typ: 'access', iss: 'bodycipher-session', exp }, right))).toBeNull()
    expect(await readSession(await sign({ typ: 'session', iss: 'bodycipher-mcp', exp }, right))).toBeNull()
    expect(await readSession(await sign({ typ: 'session', iss: 'bodycipher-session', exp }, new TextEncoder().encode('test-mcp-secret')))).toBeNull()
  })

  it('is renewed as it is used, but not by signing out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const token = await createSession()
    expect((await withCookie(token)).headers.get('set-cookie')).toBeNull()
    vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000)
    const set = (await withCookie(token)).headers.get('set-cookie')!
    expect(set).toContain(`${COOKIE}=`)
    expect(set).toMatch(/Path=\//)
    expect(set).toMatch(/Max-Age=15552000/)
    expect(set).toMatch(/Secure/)
    expect(set).toMatch(/HttpOnly/)
    expect(set).toMatch(/SameSite=lax/i)
    expect(set).not.toMatch(/Domain/i)
    expect((await withCookie(token, '/api/logout', 'POST')).headers.get('set-cookie')).toBeNull()
  })

  it('has a plain name on localhost only, never on Vercel', () => {
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('VERCEL_ENV', '')
    expect(sessionCookie('localhost').options.secure).toBe(false)
    expect(sessionCookie('localhost.evil.com').name).toBe(COOKIE)
    expect(sessionCookie('bodycipher.test')).toMatchObject({ name: COOKIE, options: { secure: true } })
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(sessionCookie('localhost')).toMatchObject({ name: COOKIE, options: { secure: true } })
  })
})

describe('x-mcp-secret', () => {
  const secret = (value: string) => ({ 'x-mcp-secret': value })

  it.each(INTERNAL)('opens %s %s', async (method, path) => {
    expect(passed(await ask(method, path, secret('test-mcp-secret')))).toBe(true)
    for (const wrong of ['wrong', '', 'test-mcp-secret2', 'Test-mcp-secret']) {
      expectRefused(await ask(method, path, secret(wrong)), path)
    }
  })

  it('opens nothing else', async () => {
    for (const path of concretePaths) {
      for (const method of METHODS) {
        if (EXCEPTIONS[path]?.includes(method) || INTERNAL.some(([m, p]) => m === method && p === path)) continue
        expectRefused(await ask(method, path, secret('test-mcp-secret')), path)
      }
    }
  })

  it('never matches when MCP_SECRET is empty or unset', async () => {
    for (const value of ['', undefined]) {
      vi.stubEnv('MCP_SECRET', value)
      for (const given of ['', 'undefined', 'test-mcp-secret']) {
        expectRefused(await ask('GET', '/api/nutrition/day', secret(given)), '/api/nutrition/day')
      }
    }
  })

  it('covers every internal call the MCP tools make', () => {
    const source = readFileSync(join(root, 'app/api/[transport]/route.ts'), 'utf8')
    const called = new Set([...source.matchAll(/\/api\/nutrition\/[a-z/-]+/g)].map(m => m[0].replace(/\/$/, '')))
    expect([...called].filter(p => !INTERNAL.some(([, path]) => path === p))).toEqual([])
  })
})

describe('sign-in settings missing', () => {
  it.each([
    ['APP_PASSWORD', undefined], ['APP_PASSWORD', ''], ['APP_PASSWORD', 'fifteen-letters'],
    ['SESSION_SECRET', undefined], ['SESSION_SECRET', ''],
  ])('%s = %s refuses everything without its own key', async (name, value) => {
    const token = await createSession()
    vi.stubEnv(name, value)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const path of concretePaths) {
      for (const method of EXCEPTIONS[path] ?? ['GET']) {
        const res = await ask(method, path, { cookie: `${COOKIE}=${token}` })
        if (OWN_KEY.includes(path)) expect(passed(res), path).toBe(true)
        else expect(res.status, path).toBe(503)
      }
    }
    expect(passed(await ask('GET', '/api/nutrition/day', { 'x-mcp-secret': 'test-mcp-secret' }))).toBe(true)
    const logged = log.mock.calls.flat().join('\n')
    expect(logged).toContain(name)
    expect(logged).not.toContain('fifteen-letters')
    expect(logged).not.toContain('test-')
    log.mockRestore()
  })
})
