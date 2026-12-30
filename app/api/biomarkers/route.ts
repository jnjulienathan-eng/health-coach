// GET  /api/biomarkers?part=vo2-sparkline | vo2-average | body-composition
// POST /api/biomarkers  { date, values }
//        values is exactly one of { vo2_max }, { ldl, hdl }, { hba1c }, { smm_kg }
//
// The manual biomarker entries and the readings behind the VO2 Max and Body
// Composition cards. Service role; the sign-in is checked in proxy.ts. "Today"
// comes from the time zone timeline, never from the request.

import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  getBodyCompositionData, getVo2Rolling60DayAvg, getVo2SparklineData,
  saveBodyScanReading, saveCardioReading, saveHba1cReading, saveVo2Reading,
} from '@/lib/db'
import { localDate } from '@/lib/localTime'
import { supaAdmin } from '@/lib/nutrition'
import { describe, loadTimeZonePeriods } from '@/lib/timeZone'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const NO_STORE = { 'Cache-Control': 'no-store' }
const refuse = (error: string) => NextResponse.json({ error }, { status: 400, headers: NO_STORE })

const PARTS = new Map<string | null, (today: string, client: SupabaseClient) => Promise<unknown>>([
  ['vo2-sparkline', getVo2SparklineData],
  ['vo2-average', getVo2Rolling60DayAvg],
  ['body-composition', getBodyCompositionData],
])

// By the markers sent, in alphabetical order. The units are set in lib/db.ts.
const SAVES = new Map<string, (v: Record<string, number>, date: string, client: SupabaseClient) => Promise<void>>([
  ['vo2_max', (v, date, client) => saveVo2Reading(v.vo2_max, date, client)],
  ['hdl,ldl', (v, date, client) => saveCardioReading(v.ldl, v.hdl, date, client)],
  ['hba1c', (v, date, client) => saveHba1cReading(v.hba1c, date, client)],
  ['smm_kg', (v, date, client) => saveBodyScanReading('smm_kg', v.smm_kg, 'kg', date, client)],
])

function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value + 'T00:00:00Z')
  // 30 February parses as 1 or 2 March.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export async function GET(req: NextRequest) {
  const part = req.nextUrl.searchParams.get('part')
  const read = PARTS.get(part)
  if (!read) return refuse(`part must be one of: ${[...PARTS.keys()].join(', ')}`)
  try {
    return NextResponse.json(await read(localDate(await loadTimeZonePeriods()), supaAdmin()), { headers: NO_STORE })
  } catch (e) {
    console.error(`GET /api/biomarkers (${part}) failed:`, describe(e))
    return NextResponse.json({ error: 'Failed to load biomarkers' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { date?: unknown; values?: unknown } | null
  const values = body?.values
  if (!values || typeof values !== 'object') return refuse('values is required')

  const markers = Object.keys(values).sort().join(',')
  const save = SAVES.get(markers)
  if (!save) return refuse('values must be vo2_max, ldl with hdl, hba1c or smm_kg')
  if (!Object.values(values).every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)) {
    return refuse('Every value must be a number above 0')
  }
  if (!isRealDate(body.date)) return refuse('date must be a real date, YYYY-MM-DD')

  try {
    if (body.date > localDate(await loadTimeZonePeriods())) return refuse('date is in the future')
    await save(values as Record<string, number>, body.date, supaAdmin())
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (e) {
    console.error(`POST /api/biomarkers (${markers}) failed:`, describe(e))
    const duplicate = (e as { code?: unknown } | null)?.code === '23505'
    return NextResponse.json(
      { error: duplicate ? 'There is already a reading for that date' : 'Failed to save the reading' },
      { status: duplicate ? 409 : 500, headers: NO_STORE }
    )
  }
}
