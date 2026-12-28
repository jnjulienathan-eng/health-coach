// Server-only loader for the time zone timeline (table time_zone_periods,
// service role). The date logic itself is in lib/localTime.ts.

import { supaAdmin } from './nutrition'
import { parsePeriods, FALLBACK_TIME_ZONE, type TimeZonePeriod } from './localTime'

// Supabase errors are plain objects; see CLAUDE.md.
export function describe(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object') {
    const obj = e as Record<string, unknown>
    const parts = ['message', 'code', 'details', 'hint']
      .filter(k => typeof obj[k] === 'string')
      .map(k => (k === 'message' ? String(obj[k]) : `${k}=${obj[k]}`))
    return parts.length > 0 ? parts.join(' | ') : JSON.stringify(e)
  }
  return String(e)
}

// Throws if the table can't be read or has no usable rows, so that
// GET /api/time-zone never hands a device the fallback as if it were real.
export async function fetchTimeZonePeriods(): Promise<TimeZonePeriod[]> {
  const { data, error } = await supaAdmin()
    .from('time_zone_periods')
    .select('starts_at, time_zone')
    .order('starts_at', { ascending: true })
  if (error) throw new Error(describe(error))
  const periods = parsePeriods(data)
  if (periods.length === 0) throw new Error('time_zone_periods has no usable rows')
  return periods
}

// For server code that must keep working: an unreadable timeline is logged
// and treated as empty, which lib/localTime.ts reads as Europe/Berlin.
export async function loadTimeZonePeriods(): Promise<TimeZonePeriod[]> {
  try {
    return await fetchTimeZonePeriods()
  } catch (e) {
    console.error(`loadTimeZonePeriods: falling back to ${FALLBACK_TIME_ZONE}:`, describe(e))
    return []
  }
}
