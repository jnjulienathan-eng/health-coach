// POST /api/login { password } — checks the password and sets the session
// cookie (lib/session.ts). Open to anyone: listed in lib/access.ts.

import { NextResponse, type NextRequest } from 'next/server'
import { createSession, secretsMatch, sessionCookie } from '@/lib/session'

const WRONG_PASSWORD_DELAY_MS = 1000

export async function POST(req: NextRequest) {
  // JSON only: another site can't send that without the browser asking first.
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 415 })
  }
  const body = await req.json().catch(() => null) as { password?: unknown } | null
  const password = typeof body?.password === 'string' ? body.password : ''

  if (!secretsMatch(password, process.env.APP_PASSWORD)) {
    await new Promise(resolve => setTimeout(resolve, WRONG_PASSWORD_DELAY_MS))
    return NextResponse.json({ error: 'wrong_password' }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
  }

  const cookie = sessionCookie(req.nextUrl.hostname)
  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  res.cookies.set(cookie.name, await createSession(), cookie.options)
  return res
}
