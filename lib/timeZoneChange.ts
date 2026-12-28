// Server-only: adds a row to time_zone_periods or removes the latest one, then
// brings the daily nutrition summaries and scores of the affected days up to
// date. Used by POST and DELETE /api/time-zone.

import { supaAdmin, recomputeDailySummary } from './nutrition'
import { recomputeScores } from './scores-server'
import { describe, fetchTimeZonePeriods } from './timeZone'
import { addDays, isTimeZoneName, localDate, parsePeriods, type TimeZonePeriod } from './localTime'

// A request that can't be carried out as asked; nothing was changed.
export class ZoneChangeError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export interface DayResult { date: string; error?: string }

export interface ZoneChangeResult {
  periods: TimeZonePeriod[]
  changed: boolean
  recomputed: DayResult[]
  recompute_failed: boolean   // the change was kept, but some totals are out of date
}

const MAX_RECOMPUTE_DAYS = 14

// Summary and scores for each date, in the order given: oldest first, because
// scores read earlier days. One failing day doesn't stop the rest.
export async function recomputeDays(dates: string[], periods: readonly TimeZonePeriod[]): Promise<DayResult[]> {
  const out: DayResult[] = []
  for (const date of dates) {
    try {
      await recomputeDailySummary(date, periods)
      await recomputeScores(date, periods)
      out.push({ date })
    } catch (e) {
      console.error(`recomputeDays ${date} failed:`, describe(e))
      out.push({ date, error: describe(e) })
    }
  }
  return out
}

// Every local day from the day before the change to today, oldest first, and
// at most the latest 14. The two timelines can disagree about both ends (it may
// be tomorrow already in the zone being left), so the wider range is used:
// otherwise a day that lost its meals would keep its old summary.
export function daysToRecompute(before: readonly TimeZonePeriod[], after: readonly TimeZonePeriod[], changedAt: Date, now: Date): string[] {
  const starts = [localDate(before, changedAt), localDate(after, changedAt)].sort()
  const ends = [localDate(before, now), localDate(after, now)].sort()
  const first = addDays(starts[0], -1)
  const days: string[] = []
  for (let d = ends[1]; d >= first && days.length < MAX_RECOMPUTE_DAYS; d = addDays(d, -1)) days.unshift(d)
  return days
}

// `expected` is the new list as worked out here, used if it can't be read back:
// the change itself has been made by now, so this must not fail.
async function applied(before: TimeZonePeriod[], expected: TimeZonePeriod[], changedAt: Date, now: Date): Promise<ZoneChangeResult> {
  let periods = expected
  try {
    periods = await fetchTimeZonePeriods()
  } catch (e) {
    console.error('time zone: list not re-read after a change:', describe(e))
  }
  const recomputed = await recomputeDays(daysToRecompute(before, periods, changedAt, now), periods)
  return { periods, changed: true, recomputed, recompute_failed: recomputed.some(r => r.error) }
}

function unchanged(periods: TimeZonePeriod[]): ZoneChangeResult {
  return { periods, changed: false, recomputed: [], recompute_failed: false }
}

export async function addTimeZonePeriod(zone: unknown, startsAt: unknown, now: Date = new Date()): Promise<ZoneChangeResult> {
  if (!isTimeZoneName(zone)) throw new ZoneChangeError('Unknown time zone', 400)

  let start = now
  if (startsAt != null) {
    // Without an offset the text would be read in the server's own zone.
    if (typeof startsAt !== 'string' || !/(Z|[+-]\d{2}:?\d{2})$/.test(startsAt)) {
      throw new ZoneChangeError('starts_at must be a timestamp with a UTC offset', 400)
    }
    start = new Date(startsAt)
    if (Number.isNaN(start.getTime())) throw new ZoneChangeError('starts_at is not a valid timestamp', 400)
    if (start.getTime() > now.getTime()) throw new ZoneChangeError('The start is in the future', 400)
  }

  const before = await fetchTimeZonePeriods()
  const latest = before[before.length - 1]
  // A double tap, or two devices answering at once.
  if (latest.time_zone === zone) return unchanged(before)
  if (start.getTime() <= Date.parse(latest.starts_at)) {
    throw new ZoneChangeError('The start must be after the last time zone change', 400)
  }

  const row: TimeZonePeriod = { starts_at: start.toISOString(), time_zone: zone }
  const { error } = await supaAdmin().from('time_zone_periods').insert(row)
  if (error) {
    // Another device may have added the same row in between.
    const current = await fetchTimeZonePeriods()
    if (current[current.length - 1].time_zone === zone) return unchanged(current)
    throw new Error(describe(error))
  }
  await dropRepeat(start, zone).catch(e => console.error('time zone: repeat check failed:', describe(e)))
  return applied(before, [...before, row], start, now)
}

// Two requests that both passed the "already current" check leave two rows for
// one switch, and an undo would then seem to do nothing. Keeps the earlier.
async function dropRepeat(start: Date, zone: string): Promise<void> {
  const list = await fetchTimeZonePeriods()
  const i = list.findIndex(p => Date.parse(p.starts_at) === start.getTime())
  const repeat = [list[i], list[i + 1]].find((p, k) => {
    const prev = list[i + k - 1]
    return p?.time_zone === zone && prev?.time_zone === zone && prev.starts_at !== p.starts_at
  })
  if (!repeat) return
  const { error } = await supaAdmin().from('time_zone_periods').delete().eq('starts_at', repeat.starts_at)
  if (error) console.error('time zone: could not remove a repeated row:', describe(error))
}

// Removes the latest row. `expected` is the start of the row the caller means:
// if another device changed the list since, nothing is removed.
export async function removeLatestTimeZonePeriod(expected: string | null, now: Date = new Date()): Promise<ZoneChangeResult> {
  const before = await fetchTimeZonePeriods()
  // The raw row, because the delete has to match its stored start exactly.
  const { data, error } = await supaAdmin()
    .from('time_zone_periods')
    .select('starts_at, time_zone')
    .order('starts_at', { ascending: false })
  if (error) throw new Error(describe(error))
  const rows = (data ?? []) as TimeZonePeriod[]
  const latest = rows[0]
  if (!latest || parsePeriods(rows.slice(1)).length === 0) {
    throw new ZoneChangeError('There is no time zone change to undo', 409)
  }
  if (expected !== null && Date.parse(expected) !== Date.parse(latest.starts_at)) {
    throw new ZoneChangeError('The time zone was changed on another device. Check it and try again.', 409)
  }

  const { error: delErr } = await supaAdmin().from('time_zone_periods').delete().eq('starts_at', latest.starts_at)
  if (delErr) throw new Error(describe(delErr))
  return applied(before, parsePeriods(rows.slice(1)), new Date(latest.starts_at), now)
}
