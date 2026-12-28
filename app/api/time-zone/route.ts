// GET /api/time-zone
// Returns { periods: [{ starts_at, time_zone }] }, oldest first: the timeline
// every local date and time in the app is derived from (lib/localTime.ts).
// 500 if it can't be read, so a device keeps its last known list.
//
// POST { time_zone, starts_at? } — switches zone (starts_at defaults to now).
// DELETE ?starts_at= — undoes the latest switch. starts_at is optional: the
// start of the row meant, refused with 409 if that is no longer the latest.
// Both return { periods, changed, recomputed, recompute_failed } after
// recomputing the affected days, and { error } with 400 / 409 if refused.

import { NextRequest, NextResponse } from 'next/server'
import { describe, fetchTimeZonePeriods } from '@/lib/timeZone'
import { addTimeZonePeriod, removeLatestTimeZonePeriod, ZoneChangeError, type ZoneChangeResult } from '@/lib/timeZoneChange'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

export async function GET() {
  try {
    return NextResponse.json({ periods: await fetchTimeZonePeriods() })
  } catch (e) {
    console.error('GET /api/time-zone failed:', e instanceof Error ? e.message : String(e))
    return NextResponse.json({ error: 'Failed to load time zone periods' }, { status: 500 })
  }
}

async function respond(change: () => Promise<ZoneChangeResult>, method: string) {
  try {
    return NextResponse.json(await change())
  } catch (e) {
    if (e instanceof ZoneChangeError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error(`${method} /api/time-zone failed:`, describe(e))
    return NextResponse.json({ error: 'The time zone could not be changed' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { time_zone?: unknown; starts_at?: unknown } | null
  return respond(() => addTimeZonePeriod(body?.time_zone, body?.starts_at), 'POST')
}

export async function DELETE(req: NextRequest) {
  return respond(() => removeLatestTimeZonePeriod(req.nextUrl.searchParams.get('starts_at')), 'DELETE')
}
