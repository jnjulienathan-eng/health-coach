// GET /api/oura/sync — daily cron (vercel.json, 11:00 UTC), CRON_SECRET auth.
// Safety net behind the webhook: re-syncs the last 3 local days (sleep and
// workouts), recomputes the last 7 local days' nutrition summaries and scores
// (so meals re-dated by a time zone change correct themselves), then makes sure a webhook subscription exists for every
// (sleep | daily_readiness | workout) × (create | update | delete) combination
// — creating missing ones and renewing any that expire within 7 days.

import { NextRequest, NextResponse } from 'next/server'
import { addDays, localDate } from '@/lib/localTime'
import { recomputeDailySummary } from '@/lib/nutrition'
import { recomputeScores } from '@/lib/scores-server'
import { fetchTimeZonePeriods } from '@/lib/timeZone'
import { describe, ensureWebhookSubscriptions, isAuthorizedCron, syncOuraRecentDays, syncOuraWorkoutsRecentDays } from '@/lib/oura'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

const SUMMARY_DAYS = 7

// Oldest first, because scores read earlier days. Uses fetchTimeZonePeriods,
// which throws: re-dating a week of meals on the Berlin fallback would do harm.
async function recomputeRecentNutrition(): Promise<{ date: string; error?: string }[]> {
  const periods = await fetchTimeZonePeriods()
  const today = localDate(periods)
  const out: { date: string; error?: string }[] = []
  for (let i = SUMMARY_DAYS - 1; i >= 0; i--) {
    const date = addDays(today, -i)
    try {
      await recomputeDailySummary(date, periods)
      await recomputeScores(date, periods)
      out.push({ date })
    } catch (e) {
      console.error(`[oura/sync] nutrition recompute ${date} failed:`, describe(e))
      out.push({ date, error: describe(e) })
    }
  }
  return out
}

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req.headers.get('Authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let sync: unknown
  try {
    sync = await syncOuraRecentDays()
  } catch (e) {
    console.error('[oura/sync] sync failed:', describe(e))
    sync = { error: describe(e) }
  }

  let workouts: unknown
  try {
    workouts = await syncOuraWorkoutsRecentDays()
  } catch (e) {
    console.error('[oura/sync] workout sync failed:', describe(e))
    workouts = { error: describe(e) }
  }

  let nutrition: unknown
  try {
    nutrition = await recomputeRecentNutrition()
  } catch (e) {
    console.error('[oura/sync] nutrition recompute failed:', describe(e))
    nutrition = { error: describe(e) }
  }

  let subscriptions: unknown
  try {
    subscriptions = await ensureWebhookSubscriptions()
  } catch (e) {
    console.error('[oura/sync] subscriptions failed:', describe(e))
    subscriptions = { error: describe(e) }
  }

  console.log('[oura/sync]', JSON.stringify({ sync, workouts, nutrition, subscriptions }))
  return NextResponse.json({ sync, workouts, nutrition, subscriptions })
}
