// GET /api/time-zone
// Returns { periods: [{ starts_at, time_zone }] }, oldest first: the timeline
// every local date and time in the app is derived from (lib/localTime.ts).
// 500 if it can't be read, so a device keeps its last known list.

import { NextResponse } from 'next/server'
import { fetchTimeZonePeriods } from '@/lib/timeZone'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  try {
    return NextResponse.json({ periods: await fetchTimeZonePeriods() })
  } catch (e) {
    console.error('GET /api/time-zone failed:', e instanceof Error ? e.message : String(e))
    return NextResponse.json({ error: 'Failed to load time zone periods' }, { status: 500 })
  }
}
