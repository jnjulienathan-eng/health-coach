// The routes that are open in lib/access.ts because they check their own
// secret: each must refuse a missing or wrong one on every method it has, and
// answer the right one. Nothing here can reach Supabase, Oura, LibreLink or a
// push service: all are replaced.

import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const touched = vi.hoisted(() => ({ db: 0 }))
vi.mock('@supabase/supabase-js', () => {
  // Every query method returns the query; awaiting it gives no rows.
  const query: unknown = new Proxy({}, {
    get: (_t, key) => key === 'then'
      ? (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
      : () => query,
  })
  return { createClient: () => ({ from: () => { touched.db++; return query } }) }
})
vi.mock('libre-link-unofficial-api', () => ({ LibreLinkClient: class { login() { throw new Error('mock') } } }))
vi.mock('web-push', () => ({ default: { setVapidDetails: () => {}, sendNotification: async () => {} } }))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: () => {} }))

vi.stubGlobal('fetch', async () => { throw new Error('no network in tests') })
vi.spyOn(console, 'error').mockImplementation(() => {})
vi.spyOn(console, 'warn').mockImplementation(() => {})
vi.spyOn(console, 'log').mockImplementation(() => {})

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://mock.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'mock', SUPABASE_SERVICE_ROLE_KEY: 'mock',
  NUTRITION_USER_ID: 'user', VAPID_EMAIL: 'a@b.invalid', NEXT_PUBLIC_VAPID_PUBLIC_KEY: 'mock', VAPID_PUBLIC_KEY: 'mock', VAPID_PRIVATE_KEY: 'mock',
  HEALTH_IMPORT_SECRET: 'health-secret', CRON_SECRET: 'cron-secret', OURA_WEBHOOK_VERIFICATION_TOKEN: 'oura-token',
  OURA_CLIENT_ID: 'id', OURA_CLIENT_SECRET: 'oura-secret',
}

type Handler = (req: NextRequest) => Promise<Response>
type Module = Record<string, unknown>
const HTTP = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

const call = (mod: Module, method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  (mod[method] as Handler)(new NextRequest(`https://bodycipher.test${path}`, { method, headers, body }))

beforeEach(() => {
  touched.db = 0
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value)
})

async function refuses(res: Response) {
  expect(res.status).toBe(401)
  expect(touched.db).toBe(0)
}

describe.each([
  ['/api/cgm-import', () => import('./cgm-import/route')],
  ['/api/notifications/check-morning', () => import('./notifications/check-morning/route')],
  ['/api/notifications/check-evening', () => import('./notifications/check-evening/route')],
  ['/api/oura/sync', () => import('./oura/sync/route')],
  ['/api/oura/backfill', () => import('./oura/backfill/route')],
] as [string, () => Promise<Module>][])('%s (CRON_SECRET)', (path, load) => {
  it('has only GET', async () => {
    const mod = await load()
    expect(HTTP.filter(m => m in mod)).toEqual(['GET'])
  })
  it('refuses a missing or wrong secret, and any when none is set', async () => {
    const mod = await load()
    await refuses(await call(mod, 'GET', path))
    for (const authorization of ['Bearer wrong', 'Bearer ', 'cron-secret', 'Bearer undefined']) {
      await refuses(await call(mod, 'GET', path, { authorization }))
    }
    for (const unset of ['', undefined]) {
      vi.stubEnv('CRON_SECRET', unset)
      for (const authorization of ['Bearer ', 'Bearer', 'Bearer undefined']) await refuses(await call(mod, 'GET', path, { authorization }))
    }
  })
  it('answers the right secret', async () => {
    const res = await Promise.resolve(call(await load(), 'GET', path, { authorization: 'Bearer cron-secret' })).catch(() => null)
    // Past the check. What happens then depends on the services replaced above.
    expect(res?.status).not.toBe(401)
  })
})

describe('/api/health-import (HEALTH_IMPORT_SECRET)', () => {
  const load = () => import('./health-import/route') as Promise<Module>
  const body = JSON.stringify({ data: { metrics: [], workouts: [] } })
  it('has only POST', async () => { const mod = await load(); expect(HTTP.filter(m => m in mod)).toEqual(['POST']) })
  it('refuses a missing or wrong secret, and any when none is set', async () => {
    const mod = await load()
    await refuses(await call(mod, 'POST', '/api/health-import', {}, body))
    await refuses(await call(mod, 'POST', '/api/health-import', { 'x-api-key': 'wrong' }, body))
    for (const unset of ['', undefined]) {
      vi.stubEnv('HEALTH_IMPORT_SECRET', unset)
      for (const key of ['', 'undefined']) await refuses(await call(mod, 'POST', '/api/health-import', { 'x-api-key': key }, body))
    }
  })
  it('answers the right secret', async () => {
    expect((await call(await load(), 'POST', '/api/health-import', { 'x-api-key': 'health-secret' }, body)).status).toBe(200)
  })
})

describe('/api/oura/webhook', () => {
  const load = () => import('./oura/webhook/route') as Promise<Module>
  const path = '/api/oura/webhook'
  const body = '{"event_type":"update","data_type":"daily_sleep"}'
  const sign = (secret: string) => createHmac('sha256', secret).update('123' + body).digest('hex').toUpperCase()
  const signed = (signature: string) => ({ 'x-oura-signature': signature, 'x-oura-timestamp': '123' })

  it('has only GET and POST', async () => { const mod = await load(); expect(HTTP.filter(m => m in mod)).toEqual(['GET', 'POST']) })
  it('GET needs the verification token', async () => {
    const mod = await load()
    await refuses(await call(mod, 'GET', path))
    await refuses(await call(mod, 'GET', `${path}?verification_token=wrong&challenge=abc`))
    const ok = await call(mod, 'GET', `${path}?verification_token=oura-token&challenge=abc`)
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ challenge: 'abc' })
    for (const unset of ['', undefined]) {
      vi.stubEnv('OURA_WEBHOOK_VERIFICATION_TOKEN', unset)
      await refuses(await call(mod, 'GET', `${path}?verification_token=&challenge=abc`))
    }
  })
  it('POST needs the signature', async () => {
    const mod = await load()
    await refuses(await call(mod, 'POST', path, {}, body))
    await refuses(await call(mod, 'POST', path, signed(sign('wrong')), body))
    expect((await call(mod, 'POST', path, signed(sign('oura-secret')), body)).ok).toBe(true)
    vi.stubEnv('OURA_CLIENT_SECRET', '')
    await refuses(await call(mod, 'POST', path, signed(sign('')), body).catch(() => new Response(null, { status: 500 })))
  })
})
