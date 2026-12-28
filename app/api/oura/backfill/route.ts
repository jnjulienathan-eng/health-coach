// GET /api/oura/backfill — CRON_SECRET auth. Re-syncs OURA_START_DATE
// (2026-09-17) → today (local date) via syncOuraRange(), then recomputes stored
// scores for EVERY date in that range (not only dates whose inputs changed),
// so stored scores reflect the current scoring model. Dates before
// OURA_START_DATE keep their stored scores (forward-only). Idempotent, so
// safe to re-run any time.
// Also syncs Oura workouts → training_sessions from OURA_WORKOUT_CUTOVER_DATE
// to today (syncOuraWorkouts), before the score recompute.
// Registered in vercel.json on a once-a-year schedule only so it shows up in
// Vercel → Settings → Cron Jobs, where Julie can trigger it with "Run".

import { NextRequest, NextResponse } from 'next/server'
import { describe, isAuthorizedCron, recomputeScoresForRange, syncOuraRange, syncOuraWorkouts } from '@/lib/oura'
import { localDate } from '@/lib/localTime'
import { loadTimeZonePeriods } from '@/lib/timeZone'
import { OURA_START_DATE, OURA_WORKOUT_CUTOVER_DATE } from '@/lib/types'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

const BACKFILL_START = OURA_START_DATE

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req.headers.get('Authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const today = localDate(await loadTimeZonePeriods())
    const workouts = OURA_WORKOUT_CUTOVER_DATE <= today ? await syncOuraWorkouts(OURA_WORKOUT_CUTOVER_DATE, today) : []
    const results = await syncOuraRange(BACKFILL_START, today)
    const done = new Set(results.filter(r => r.scoresRecomputed).map(r => r.date))
    const scores = await recomputeScoresForRange(BACKFILL_START, today, done)
    const scoreFailures = scores.filter(r => !r.recomputed)
    console.log('[oura/backfill]', JSON.stringify({ results, workouts, scoresRecomputed: scores.length - scoreFailures.length, scoreFailures }))
    return NextResponse.json({ range: [BACKFILL_START, today], results, workouts, scoresRecomputed: scores.length - scoreFailures.length, scoreFailures })
  } catch (e) {
    console.error('[oura/backfill] failed:', describe(e))
    return NextResponse.json({ error: describe(e) }, { status: 500 })
  }
}
