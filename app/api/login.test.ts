import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { readSession } from '@/lib/session'
import { POST as login } from './login/route'
import { POST as logout } from './logout/route'

const post = (body: string, type = 'application/json') =>
  login(new NextRequest('https://bodycipher.test/api/login', { method: 'POST', headers: { 'content-type': type }, body }))

beforeEach(() => {
  vi.stubEnv('APP_PASSWORD', 'test-password-long-enough')
  vi.stubEnv('SESSION_SECRET', 'test-session-secret')
})

describe('POST /api/login', () => {
  it('sets a working cookie for the right password', async () => {
    const res = await post(JSON.stringify({ password: 'test-password-long-enough' }))
    expect(res.status).toBe(200)
    expect(await readSession(res.cookies.get('__Host-bodycipher-session')?.value)).toEqual({ renew: false })
  })

  it('refuses a wrong password after a delay, without a cookie', async () => {
    const wrong = [{ password: 'wrong' }, { password: '' }, {}, { password: ['test-password-long-enough'] }, null]
    const started = Date.now()
    const answers = await Promise.all(wrong.map(b => post(JSON.stringify(b))))
    expect(Date.now() - started).toBeGreaterThanOrEqual(990)
    for (const res of answers) {
      expect(res.status).toBe(401)
      expect(res.headers.get('set-cookie')).toBeNull()
    }
  })

  it('takes JSON only', async () => {
    expect((await post('password=test-password-long-enough', 'application/x-www-form-urlencoded')).status).toBe(415)
    expect((await post(JSON.stringify({ password: 'test-password-long-enough' }), 'text/plain')).status).toBe(415)
  })
})

it('POST /api/logout removes the cookie', async () => {
  const res = await logout(new NextRequest('https://bodycipher.test/api/logout', { method: 'POST' }))
  expect(res.headers.get('set-cookie')).toMatch(/^__Host-bodycipher-session=;.*Max-Age=0/)
  expect(res.headers.get('set-cookie')).toMatch(/Secure/)
})
