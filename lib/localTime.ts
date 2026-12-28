// Local wall clock ↔ UTC instants, following Julie's time zone timeline.
// Pure and client-safe. The one place the app converts between local time and
// real instants.
//
// Two levels:
//   - Zone-level functions take one IANA zone. They always go through Intl,
//     never a fixed offset, so both yearly DST changes are handled.
//   - Timeline-level functions take the list of periods from the
//     time_zone_periods table. The zone for any instant is the row with the
//     latest starts_at at or before it. The app should use these.
//
// Nothing here may read the device's own time zone: the result must be the
// same on every device and on the server.

// Used only when the timeline is empty or can't be loaded.
export const FALLBACK_TIME_ZONE = 'Europe/Berlin'

// The app day starts at 05:00 local: a meal at 02:00 belongs to the day before.
export const DAY_START_HOUR = 5

export interface LocalParts { y: number; m: number; d: number; h: number; mi: number; s: number }

// One row of time_zone_periods. starts_at is an ISO timestamp.
export interface TimeZonePeriod { starts_at: string; time_zone: string }

// ─── Zone level ────────────────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    })
    formatters.set(zone, f)
  }
  return f
}

// Whether a value is an IANA zone name this runtime knows. Intl also accepts
// plain offsets ("+02:00"), which have no name and no summer time.
export function isTimeZoneName(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !/^[A-Za-z]/.test(zone)) return false
  try { formatterFor(zone); return true } catch { return false }
}

function pad(n: number): string { return String(n).padStart(2, '0') }

function dateOf(p: LocalParts): string { return `${p.y}-${pad(p.m)}-${pad(p.d)}` }

// Wall-clock parts of an instant in a zone.
export function zoneParts(zone: string, d: Date): LocalParts {
  const parts: Record<string, string> = {}
  for (const p of formatterFor(zone).formatToParts(d)) if (p.type !== 'literal') parts[p.type] = p.value
  return {
    y:  parseInt(parts.year,   10),
    m:  parseInt(parts.month,  10),
    d:  parseInt(parts.day,    10),
    h:  parseInt(parts.hour,   10) % 24,  // en-CA returns "24" at midnight in some envs
    mi: parseInt(parts.minute, 10),
    s:  parseInt(parts.second, 10),
  }
}

// Calendar date (YYYY-MM-DD) of an instant in a zone; defaults to now.
export function zoneDate(zone: string, d: Date = new Date()): string {
  return dateOf(zoneParts(zone, d))
}

// Offset from UTC in minutes at an instant (Berlin: 60 in winter, 120 in summer).
export function zoneOffsetMinutes(zone: string, ms: number): number {
  const p = zoneParts(zone, new Date(ms))
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s)
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000)
}

// Wall clock in a zone (date "YYYY-MM-DD" + time "HH:MM", "HH:MM:SS" or
// "HH:MM:SS.mmm") → the UTC instant it names.
// Tries the offsets in force 12h either side and keeps the one whose local
// rendering round-trips. In the repeated autumn hour the first, summer-time
// occurrence wins. A time in the skipped spring hour doesn't exist; it's read
// with the winter offset, i.e. as the same number of minutes after the jump
// (Berlin 02:30 → 03:30 CEST).
export function zoneWallClockToUtc(zone: string, date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mi, secStr = '0'] = time.split(':')
  const sec = Number(secStr)
  const naiveMs = Date.UTC(y, m - 1, d, Number(hh), Number(mi), Math.floor(sec), Math.round((sec % 1) * 1000))
  const offsets = [...new Set([zoneOffsetMinutes(zone, naiveMs - 12 * 3_600_000), zoneOffsetMinutes(zone, naiveMs + 12 * 3_600_000)])]
    .sort((a, b) => b - a)
  for (const off of offsets) {
    const ms = naiveMs - off * 60_000
    const p = zoneParts(zone, new Date(ms))
    if (p.y === y && p.m === m && p.d === d && p.h === Number(hh) && p.mi === Number(mi)) return new Date(ms)
  }
  return new Date(naiveMs - Math.min(...offsets) * 60_000)
}

// "HH:MM:SS.mmm" on the wall clock of a zone.
function clockTime(zone: string, now: Date): string {
  const p = zoneParts(zone, now)
  return `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}.${String(now.getTime() % 1000).padStart(3, '0')}`
}

// The instant on calendar date `date` at the same wall-clock time as `now`,
// all in one zone. On today's date this is `now` itself.
export function atZoneDate(zone: string, date: string, now: Date = new Date()): Date {
  if (zoneDate(zone, now) === date) return now
  return zoneWallClockToUtc(zone, date, clockTime(zone, now))
}

// ─── Timeline level ────────────────────────────────────────────────────────

const FALLBACK_PERIODS: readonly TimeZonePeriod[] = [{ starts_at: '2000-01-01T00:00:00Z', time_zone: FALLBACK_TIME_ZONE }]
let loggedFallback = false

function timeline(periods: readonly TimeZonePeriod[]): readonly TimeZonePeriod[] {
  if (periods.length > 0) return periods
  if (!loggedFallback) {
    loggedFallback = true
    console.error(`localTime: no time zone periods, falling back to ${FALLBACK_TIME_ZONE}`)
  }
  return FALLBACK_PERIODS
}

// Checks and sorts rows from the database, the API or localStorage. Rows with
// an unreadable start or an unknown zone are dropped and logged, so one bad
// row can't break every date in the app.
export function parsePeriods(raw: unknown): TimeZonePeriod[] {
  if (!Array.isArray(raw)) return []
  const out: TimeZonePeriod[] = []
  for (const r of raw as Partial<TimeZonePeriod>[]) {
    try {
      if (typeof r?.time_zone !== 'string' || !r.time_zone) throw new Error('no time_zone')
      formatterFor(r.time_zone)
      // Normalised, so the same instant always compares equal as a string.
      out.push({ starts_at: new Date(String(r.starts_at)).toISOString(), time_zone: r.time_zone })
    } catch {
      console.error('localTime: ignoring unusable time zone period:', JSON.stringify(r))
    }
  }
  return out.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
}

export function samePeriods(a: readonly TimeZonePeriod[], b: readonly TimeZonePeriod[]): boolean {
  return a.length === b.length && a.every((p, i) => p.starts_at === b[i].starts_at && p.time_zone === b[i].time_zone)
}

// Index of the period in force at an instant. Before the first row, the first
// row's zone applies.
function periodIndexAt(periods: readonly TimeZonePeriod[], ms: number): number {
  let idx = 0
  for (let i = 1; i < periods.length; i++) if (Date.parse(periods[i].starts_at) <= ms) idx = i
  return idx
}

// The IANA zone in force at an instant.
export function timeZoneAt(periods: readonly TimeZonePeriod[], d: Date): string {
  const tl = timeline(periods)
  return tl[periodIndexAt(tl, d.getTime())].time_zone
}

// Local wall-clock parts of an instant.
export function localParts(periods: readonly TimeZonePeriod[], d: Date): LocalParts {
  return zoneParts(timeZoneAt(periods, d), d)
}

// Local calendar date (YYYY-MM-DD) of an instant; defaults to now, i.e. "today".
export function localDate(periods: readonly TimeZonePeriod[], d: Date = new Date()): string {
  return dateOf(localParts(periods, d))
}

// Local "HH:MM" of an instant.
export function localHHMM(periods: readonly TimeZonePeriod[], d: Date): string {
  const p = localParts(periods, d)
  return `${pad(p.h)}:${pad(p.mi)}`
}

// Local wall clock → the UTC instant it names, using the zone whose result
// falls inside its own period.
//   - Two can qualify (hours repeated when travelling west): the earlier wins.
//   - None can qualify (hours skipped when travelling east): the zone being
//     travelled to is used.
export function localWallClockToUtc(periods: readonly TimeZonePeriod[], date: string, time: string): Date {
  const tl = timeline(periods)
  const candidates = tl.map(p => zoneWallClockToUtc(p.time_zone, date, time))
  const fitting = candidates.filter((c, i) => periodIndexAt(tl, c.getTime()) === i)
  if (fitting.length > 0) return fitting.reduce((a, b) => (b.getTime() < a.getTime() ? b : a))
  // Skipped: the later side of the change this wall clock falls into, i.e. the
  // first period that hasn't started yet by its own clock.
  const skipped = candidates.findIndex((c, i) => i > 0 && c.getTime() < Date.parse(tl[i].starts_at))
  return candidates[skipped === -1 ? candidates.length - 1 : skipped]
}

// The instant on local date `date` at the current time of day. Used to log a
// meal on the date being viewed. On today's date this is `now` itself; for an
// earlier date the clock time is read in the zone in force on that date. A date
// after today (still on screen just after switching zone westwards) is also
// `now`: a meal is never logged in the future.
export function atLocalDate(periods: readonly TimeZonePeriod[], date: string, now: Date = new Date()): Date {
  if (date >= localDate(periods, now)) return now
  return localWallClockToUtc(periods, date, clockTime(timeZoneAt(periods, now), now))
}

// The app day (YYYY-MM-DD) an instant belongs to, with the 05:00 local boundary.
export function localDayKey(periods: readonly TimeZonePeriod[], d: Date): string {
  const p = localParts(periods, d)
  return p.h < DAY_START_HOUR ? addDays(dateOf(p), -1) : dateOf(p)
}

// Calendar arithmetic on YYYY-MM-DD strings. No time zone involved.
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
