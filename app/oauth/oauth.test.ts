// The connector's sign-in, from registering to calling the MCP endpoint.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactNode } from 'react'
import { SignJWT } from 'jose'
import { NextRequest } from 'next/server'
import { pkceChallengeFromVerifier, signClientId } from '@/lib/mcp-auth'
import { proxy } from '@/proxy'
import AuthorizePage from './authorize/page'
import * as decisionRoute from './authorize/decision/route'
import { POST as token } from './token/route'
import * as mcp from '../api/[transport]/route'

const HOST = 'https://bodycipher.test'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const VERIFIER = 'a-verifier-that-is-long-enough-for-pkce-0123456789'

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.stubEnv('MCP_SECRET', 'test-mcp-secret')
  vi.stubEnv('APP_PASSWORD', 'test-password-long-enough')
  vi.stubEnv('SESSION_SECRET', 'test-session-secret')
})

async function request(change: Record<string, string | null> = {}) {
  const params = new URLSearchParams({
    client_id: await signClientId([CALLBACK]), redirect_uri: CALLBACK, response_type: 'code',
    code_challenge: await pkceChallengeFromVerifier(VERIFIER), code_challenge_method: 'S256', state: 'xyz',
  })
  for (const [k, v] of Object.entries(change)) if (v === null) params.delete(k); else params.set(k, v)
  return params
}

const text = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(text).join('')
    : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children)
      : typeof node === 'string' ? node : ''

// The text of the page, or the address it redirects to.
async function show(params: URLSearchParams): Promise<string> {
  try {
    return text(await AuthorizePage({ searchParams: Promise.resolve(Object.fromEntries(params)) }))
  } catch (e) {
    return (e as { digest: string }).digest
  }
}

const decide = (params: URLSearchParams, decision?: string, headers: Record<string, string> = {}) =>
  decisionRoute.POST(new Request(`${HOST}/oauth/authorize/decision?${params}`, {
    method: 'POST', headers: { host: 'bodycipher.test', ...headers }, body: new URLSearchParams(decision ? { decision } : {}),
  }))

const exchange = (code: string, client: string) => token(new Request(`${HOST}/oauth/token`, {
  method: 'POST',
  body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: client, code_verifier: VERIFIER }),
}))

const callMcp = (bearer?: string) => mcp.POST(new Request(`${HOST}/api/mcp`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
}))

const signOld = (claims: Record<string, unknown>) => new SignJWT(claims)
  .setProtectedHeader({ alg: 'HS256' }).setIssuer('bodycipher-mcp').setIssuedAt().setExpirationTime('1h')
  .sign(new TextEncoder().encode('test-mcp-secret'))

describe('approving a connector', () => {
  it('needs the session, for the page and for Allow', async () => {
    for (const [method, path] of [['GET', '/oauth/authorize'], ['POST', '/oauth/authorize/decision']]) {
      const res = await proxy(new NextRequest(`${HOST}${path}?${await request()}`, { method }))
      expect(new URL(res.headers.get('location')!).pathname).toBe('/login')
      expect(res.headers.get('location')).not.toMatch(/[?&]code=/)
    }
  })

  it('names the receiving site and issues no code by itself', async () => {
    const page = await show(await request())
    expect(page).toContain('claude.ai')
    expect(page).toContain('Allow')
    expect(page).toContain('Cancel')
    const params = await request()
    const back = decisionRoute.GET(new Request(`${HOST}/oauth/authorize/decision?${params}&decision=allow`))
    expect(back.headers.get('location')).toBe(`/oauth/authorize?${params}&decision=allow`)
  })

  it('names the real host behind a misleading address', async () => {
    const uri = 'https://claude.ai@evil.example/cb'
    expect(await show(await request({ client_id: await signClientId([uri]), redirect_uri: uri }))).toContain('evil.example')
    const page = await show(await request({ client_id: await signClientId([uri]), redirect_uri: uri }))
    expect(page).not.toContain('claude.ai')
  })

  it('Allow issues a code that becomes a working token', async () => {
    const params = await request()
    const res = await decide(params, 'allow', { origin: HOST })
    expect(res.status).toBe(303)
    const to = new URL(res.headers.get('location')!)
    expect(to.origin + to.pathname).toBe(CALLBACK)
    expect(to.searchParams.get('state')).toBe('xyz')
    const answer = await exchange(to.searchParams.get('code')!, params.get('client_id')!)
    expect(answer.status).toBe(200)
    const { access_token } = await answer.json() as { access_token: string }
    expect((await callMcp(access_token)).status).toBe(200)
  })

  it('Cancel, no choice, and another site issue nothing', async () => {
    const params = await request()
    const cancelled = new URL((await decide(params, 'cancel')).headers.get('location')!)
    expect(cancelled.searchParams.get('error')).toBe('access_denied')
    expect(cancelled.searchParams.has('code')).toBe(false)
    expect((await decide(params)).status).toBe(400)
    for (const origin of ['https://evil.example', 'null']) {
      const res = await decide(params, 'allow', { origin })
      expect(res.status).toBe(403)
      expect(res.headers.get('location')).toBeNull()
    }
  })

  it.each([
    [{ client_id: null }], [{ client_id: 'forged' }], [{ redirect_uri: null }], [{ redirect_uri: 'https://evil.example/cb' }],
  ])('refuses %j on the page and on Allow', async change => {
    const params = await request(change)
    expect(await show(params)).toContain('Nothing was shared')
    const res = await decide(params, 'allow')
    expect(res.status).toBe(400)
    expect(res.headers.get('location')).toBeNull()
  })

  it.each([
    [{ response_type: 'token' }], [{ code_challenge: null }], [{ code_challenge_method: 'plain' }], [{ code_challenge_method: null }],
  ])('sends the error back for %j on the page and on Allow', async change => {
    const params = await request(change)
    expect(await show(params)).toMatch(/NEXT_REDIRECT.*error=/)
    const to = new URL((await decide(params, 'allow')).headers.get('location')!)
    expect(to.searchParams.has('error')).toBe(true)
    expect(to.searchParams.has('code')).toBe(false)
  })
})

describe('tokens', () => {
  it('refuses old access tokens with the header that restarts the sign-in', async () => {
    const old = await signOld({ typ: 'access', client_id: 'c', sub: 'julie' })
    for (const bearer of [old, await signOld({ typ: 'access', client_id: 'c', ver: 1 }), 'wrong', undefined]) {
      const res = await callMcp(bearer)
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${HOST}/.well-known/oauth-protected-resource"`)
    }
  })

  it('refuses a missing token on every method', async () => {
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      expect((await mcp[method](new Request(`${HOST}/api/mcp`, { method }))).status).toBe(401)
    }
  })

  it('refuses tokens when MCP_SECRET is not set', async () => {
    const old = await signOld({ typ: 'access', client_id: 'c', ver: 2 })
    vi.stubEnv('MCP_SECRET', '')
    expect((await callMcp(old)).status).toBe(401)
  })

  it('refuses old codes', async () => {
    const client = await signClientId([CALLBACK])
    const old = await signOld({ typ: 'code', client_id: client, redirect_uri: CALLBACK, code_challenge: await pkceChallengeFromVerifier(VERIFIER) })
    expect((await exchange(old, client)).status).toBe(400)
  })

  it('still accepts client ids registered before', async () => {
    const old = await new SignJWT({ typ: 'client', redirect_uris: [CALLBACK] }).setProtectedHeader({ alg: 'HS256' })
      .setIssuer('bodycipher-mcp').setIssuedAt(1).sign(new TextEncoder().encode('test-mcp-secret'))
    expect(await show(await request({ client_id: old }))).toContain('claude.ai')
  })
})
