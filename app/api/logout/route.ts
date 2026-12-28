// POST /api/logout — removes the session cookie from this device.

import { NextResponse, type NextRequest } from 'next/server'
import { sessionCookie } from '@/lib/session'

export async function POST(req: NextRequest) {
  const cookie = sessionCookie(req.nextUrl.hostname)
  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  res.cookies.set(cookie.name, '', { ...cookie.options, maxAge: 0 })
  return res
}
