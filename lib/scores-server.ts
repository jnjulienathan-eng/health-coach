// Server-only: recomputes behavior_score and outcome_score for a given date
// by reading daily_entries + daily_nutrition_summary and writing back the result.
// Import only from API routes and server components — never from client components.

import { rowToEntry, loadSessionsForDates, getHrvRolling28DayMedian, getBedtimeRolling30DayAvg, getSleepDebtRolling7Day, getNearestCgmReading } from './db'
import { supaAdmin, nutritionUserId, getMealPeaksForDate } from './nutrition'
import { behaviorScore, outcomeScore } from './scores'
import type { NutritionSummaryForScore, CgmScoreInput } from './scores'
import type { TimeZonePeriod } from './localTime'

// periods: the time zone timeline, for the waking glucose and meal peak lookups.
export async function recomputeScores(date: string, periods: readonly TimeZonePeriod[]): Promise<void> {
  const adminClient = supaAdmin()
  const nutUserId   = nutritionUserId()

  const [entryResult, nutritionResult, sessionsMap] = await Promise.all([
    adminClient.from('daily_entries').select('*').eq('date', date).maybeSingle(),
    adminClient
      .from('daily_nutrition_summary')
      .select('protein, fiber, meal_count')
      .eq('user_id', nutUserId)
      .eq('date', date)
      .maybeSingle(),
    loadSessionsForDates([date], adminClient),
  ])

  if (entryResult.error || !entryResult.data) return

  const entry = rowToEntry(
    entryResult.data as Record<string, unknown>,
    sessionsMap[date] ?? [],
  )

  let nutritionSummary: NutritionSummaryForScore | null = null
  if (!nutritionResult.error && nutritionResult.data) {
    const nr = nutritionResult.data as Record<string, unknown>
    nutritionSummary = {
      protein:    (nr.protein    as number | null) ?? null,
      fiber:      (nr.fiber      as number | null) ?? null,
      meal_count: (nr.meal_count as number | null) ?? null,
    }
  }

  // Forward-only: bedtime target is the 30-day rolling average as of this date.
  // Historical stored scores are not bulk-backfilled.
  const bedtimeTarget = await getBedtimeRolling30DayAvg(date, adminClient)
  const bScore = behaviorScore(entry, nutritionSummary, bedtimeTarget)
  // Forward-only: baseline is the 28-day rolling median as of this date.
  // Historical stored scores are not bulk-backfilled.
  const hrvBaseline = await getHrvRolling28DayMedian(date, adminClient)
  // Forward-only: sleep debt is the 7-day trailing deficit as of this date.
  const sleepDebt = await getSleepDebtRolling7Day(date, adminClient)

  // CGM component. Fasting: entry.sleep.wake_time is already read via
  // rowToEntry() above — reused here rather than a second daily_entries
  // query, then passed into the same getNearestCgmReading() lookup the
  // Glucose Stability card and Coach use. A lookup failure (or missing
  // wake_time) degrades to fastingMmol = null rather than failing the
  // whole recompute, same as the Coach route's own call to this function.
  let fastingMmol: number | null = null
  if (entry.sleep.wake_time) {
    try {
      const reading = await getNearestCgmReading(date, entry.sleep.wake_time, periods, adminClient)
      fastingMmol = reading?.value_mmol ?? null
    } catch (e) {
      console.error('recomputeScores getNearestCgmReading error:', e instanceof Error ? e.message : JSON.stringify(e))
    }
  }
  let mealPeaks = { peaksLoggedCount: 0, spikeCount: 0, severeSpikeCount: 0 }
  try {
    mealPeaks = await getMealPeaksForDate(date, periods)
  } catch (e) {
    console.error('recomputeScores getMealPeaksForDate error:', e instanceof Error ? e.message : JSON.stringify(e))
  }
  const cgm: CgmScoreInput = { fastingMmol, ...mealPeaks }

  const oScore = outcomeScore(entry, hrvBaseline, sleepDebt, cgm)

  const { error } = await adminClient
    .from('daily_entries')
    .update({ behavior_score: bScore, outcome_score: oScore })
    .eq('date', date)
    .eq('user_id', 'julie')

  if (error) console.error('recomputeScores update error:', JSON.stringify(error))
}
