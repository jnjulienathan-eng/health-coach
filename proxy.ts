// proxy.ts
//
// The one place that decides who gets in. Runs before every page, API route
// and file (there is deliberately no `matcher`). Closed by default: the
// exceptions are in lib/access.ts. Don't add checks route by route.

import { NextResponse, type NextRequest } from 'next/server'
import { accessFor } from '@/lib/access'
import { createSession, readSession, secretsMatch, sessionConfigProblem, sessionCookie } from '@/lib/session'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function proxy(req: NextRequest): Promise<NextResponse> {
  // The path as it was sent: nextUrl may tidy it up first.
  const { pathname, search } = new URL(req.url)
  const access = accessFor(pathname, req.method)

  if (access === 'own-key') return NextResponse.next()
  if (access === 'mcp-internal' && secretsMatch(req.headers.get('x-mcp-secret'), process.env.MCP_SECRET)) {
    return NextResponse.next()
  }

  const isApi = pathname === '/api' || pathname.startsWith('/api/')

  const problem = sessionConfigProblem()
  if (problem) {
    console.error(`LOCKED: refused ${req.method} ${pathname} because sign-in is not set up: ${problem}.`)
    const message = 'BodyCipher is locked: sign-in is not set up on the server.'
    return isApi
      ? NextResponse.json({ error: message }, { status: 503, headers: NO_STORE })
      : new NextResponse(message, { status: 503, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  if (access === 'open') return NextResponse.next()

  const cookie = sessionCookie(req.nextUrl.hostname)
  const session = await readSession(req.cookies.get(cookie.name)?.value)
  if (session) {
    const res = NextResponse.next()
    // Not on sign-out, where it would put back the cookie being removed.
    if (session.renew && pathname !== '/api/logout') {
      res.cookies.set(cookie.name, await createSession(), cookie.options)
    }
    return res
  }

  if (isApi) return NextResponse.json({ error: 'signed_out' }, { status: 401, headers: NO_STORE })

  const login = new URL('/login', req.url)
  login.searchParams.set('next', pathname + search)
  // 303 turns a form post into a normal page load of /login.
  const status = req.method === 'GET' || req.method === 'HEAD' ? 307 : 303
  return NextResponse.redirect(login, { status, headers: NO_STORE })
}
