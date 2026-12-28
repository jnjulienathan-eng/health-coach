import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  atLocalDate, atZoneDate, localDate, localDayKey, localHHMM, localWallClockToUtc, parsePeriods, samePeriods,
  timeZoneAt, zoneDate, zoneParts, zoneWallClockToUtc, type TimeZonePeriod,
} from './localTime'
import { defaultMealName, dayKeyFromTimestamp } from './nutrition'
import { buildExploreSeries, nightBedtime } from './explore/series'
import { emptyEntry } from './types'

// Nothing here may depend on the machine's own zone: `npm test` is also run
// with TZ=Europe/Berlin and TZ=America/Los_Angeles, with identical results.

const BERLIN = 'Europe/Berlin'
const BERLIN_ONLY: TimeZonePeriod[] = [{ starts_at: '2000-01-01T00:00:00Z', time_zone: BERLIN }]

// ─── Berlin only: DST ──────────────────────────────────────────────────────
// DST changes in 2026: Sun 29 Mar 02:00 CET → 03:00 CEST (01:00Z),
// Sun 25 Oct 03:00 CEST → 02:00 CET (01:00Z).

function hhmm(iso: string): string {
  const p = zoneParts(BERLIN, new Date(iso))
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}

describe('zoneParts / zoneDate — UTC instant → Berlin wall clock', () => {
  it.each([
    // October: summer time before, winter time after
    ['2026-10-24T17:44:00Z', '2026-10-24', '19:44'],
    ['2026-10-25T00:59:00Z', '2026-10-25', '02:59'], // last CEST minute
    ['2026-10-25T01:00:00Z', '2026-10-25', '02:00'], // repeated hour, now CET
    ['2026-10-25T18:44:00Z', '2026-10-25', '19:44'],
    ['2026-10-30T18:44:00Z', '2026-10-30', '19:44'], // the reported meal, done right
    // March: winter time before, summer time after
    ['2026-03-28T18:44:00Z', '2026-03-28', '19:44'],
    ['2026-03-29T00:59:00Z', '2026-03-29', '01:59'], // last CET minute
    ['2026-03-29T01:00:00Z', '2026-03-29', '03:00'], // clocks jump
    ['2026-03-29T17:44:00Z', '2026-03-29', '19:44'],
  ])('%s → %s %s', (iso, date, time) => {
    expect(zoneDate(BERLIN, new Date(iso))).toBe(date)
    expect(hhmm(iso)).toBe(time)
  })

  it('just before and after Berlin midnight on both sides of each change', () => {
    expect(zoneDate(BERLIN, new Date('2026-10-24T21:59:00Z'))).toBe('2026-10-24') // 23:59 CEST
    expect(zoneDate(BERLIN, new Date('2026-10-24T22:00:00Z'))).toBe('2026-10-25') // 00:00 CEST
    expect(zoneDate(BERLIN, new Date('2026-10-25T22:59:00Z'))).toBe('2026-10-25') // 23:59 CET
    expect(zoneDate(BERLIN, new Date('2026-10-25T23:00:00Z'))).toBe('2026-10-26') // 00:00 CET
    expect(zoneDate(BERLIN, new Date('2026-03-28T22:59:00Z'))).toBe('2026-03-28') // 23:59 CET
    expect(zoneDate(BERLIN, new Date('2026-03-28T23:00:00Z'))).toBe('2026-03-29') // 00:00 CET
    expect(zoneDate(BERLIN, new Date('2026-03-29T21:59:00Z'))).toBe('2026-03-29') // 23:59 CEST
    expect(zoneDate(BERLIN, new Date('2026-03-29T22:00:00Z'))).toBe('2026-03-30') // 00:00 CEST
  })
})

describe('zoneWallClockToUtc — Berlin wall clock → UTC instant', () => {
  it.each([
    ['2026-10-24', '19:44', '2026-10-24T17:44:00.000Z'],
    ['2026-10-24', '23:55', '2026-10-24T21:55:00.000Z'],
    ['2026-10-25', '19:44', '2026-10-25T18:44:00.000Z'],
    ['2026-10-25', '23:55', '2026-10-25T22:55:00.000Z'],
    ['2026-10-30', '19:44', '2026-10-30T18:44:00.000Z'],
    ['2026-03-28', '19:44', '2026-03-28T18:44:00.000Z'],
    ['2026-03-28', '23:55', '2026-03-28T22:55:00.000Z'],
    ['2026-03-29', '19:44', '2026-03-29T17:44:00.000Z'],
    ['2026-03-29', '23:55', '2026-03-29T21:55:00.000Z'],
    ['2026-03-29', '01:30', '2026-03-29T00:30:00.000Z'], // CET, just before the jump
    ['2026-03-29', '03:30', '2026-03-29T01:30:00.000Z'], // CEST, just after
    ['2026-10-25', '01:30', '2026-10-24T23:30:00.000Z'], // CEST, before the repeat
    ['2026-10-25', '03:30', '2026-10-25T02:30:00.000Z'], // CET, after the repeat
    ['2026-10-25', '00:00', '2026-10-24T22:00:00.000Z'],
    ['2026-10-26', '00:00', '2026-10-25T23:00:00.000Z'],
  ])('%s %s Berlin → %s', (date, time, iso) => {
    expect(zoneWallClockToUtc(BERLIN, date, time).toISOString()).toBe(iso)
  })

  it('repeated October hour resolves to the first (summer-time) occurrence', () => {
    expect(zoneWallClockToUtc(BERLIN, '2026-10-25', '02:30').toISOString()).toBe('2026-10-25T00:30:00.000Z')
  })

  it('skipped March hour is read as minutes after 01:00 CET', () => {
    expect(zoneWallClockToUtc(BERLIN, '2026-03-29', '02:30').toISOString()).toBe('2026-03-29T01:30:00.000Z')
  })

  it('keeps seconds and milliseconds', () => {
    expect(zoneWallClockToUtc(BERLIN, '2026-10-30', '19:44:48.606').toISOString()).toBe('2026-10-30T18:44:48.606Z')
  })

  it('round-trips every 15 minutes across both change days', () => {
    for (const day of ['2026-03-28', '2026-03-29', '2026-03-30', '2026-10-24', '2026-10-25', '2026-10-26']) {
      for (let m = 0; m < 1440; m += 15) {
        const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        if (day === '2026-03-29' && t >= '02:00' && t < '03:00') continue // doesn't exist
        const iso = zoneWallClockToUtc(BERLIN, day, t).toISOString()
        expect(zoneDate(BERLIN, new Date(iso))).toBe(day)
        expect(hhmm(iso)).toBe(t)
      }
    }
  })
})

describe('atZoneDate — logging a meal on the viewed date at the current time', () => {
  it('today returns now unchanged', () => {
    const now = new Date('2026-10-30T18:44:48.606Z')
    expect(atZoneDate(BERLIN, '2026-10-30', now).toISOString()).toBe(now.toISOString())
  })

  it('back-dating across the October change keeps the Berlin clock time', () => {
    // Now 19:44 CET on 30 Oct; logging to 24 Oct (CEST) must be 19:44 CEST.
    const at = atZoneDate(BERLIN, '2026-10-24', new Date('2026-10-30T18:44:48.606Z'))
    expect(at.toISOString()).toBe('2026-10-24T17:44:48.606Z')
    expect(hhmm(at.toISOString())).toBe('19:44')
  })

  it('back-dating across the March change keeps the Berlin clock time', () => {
    // Now 19:44 CEST on 29 Mar; logging to 28 Mar (CET) must be 19:44 CET.
    const at = atZoneDate(BERLIN, '2026-03-28', new Date('2026-03-29T17:44:00Z'))
    expect(at.toISOString()).toBe('2026-03-28T18:44:00.000Z')
  })

  it('just after Berlin midnight stays on the viewed Berlin date', () => {
    // 00:30 CET on 26 Oct is still 25 Oct in UTC; logging to 26 Oct is now.
    const now = new Date('2026-10-25T23:30:00Z')
    expect(atZoneDate(BERLIN, '2026-10-26', now).toISOString()).toBe(now.toISOString())
    // 00:30 CEST on 30 Mar is 29 Mar 22:30 UTC.
    const now2 = new Date('2026-03-29T22:30:00Z')
    expect(atZoneDate(BERLIN, '2026-03-30', now2).toISOString()).toBe(now2.toISOString())
  })
})

describe('meal day and time of day across DST', () => {
  it.each([
    // meal just before Berlin midnight, both sides of both changes
    ['2026-10-24T21:55:00Z', '2026-10-24', '23:55'],
    ['2026-10-25T22:55:00Z', '2026-10-25', '23:55'],
    ['2026-03-28T22:55:00Z', '2026-03-28', '23:55'],
    ['2026-03-29T21:55:00Z', '2026-03-29', '23:55'],
    // after midnight but before 05:00 belongs to the previous app day
    ['2026-10-24T22:30:00Z', '2026-10-24', '00:30'],
    ['2026-10-25T23:30:00Z', '2026-10-25', '00:30'],
    ['2026-03-28T23:30:00Z', '2026-03-28', '00:30'],
    ['2026-03-29T22:30:00Z', '2026-03-29', '00:30'],
    // ordinary evenings
    ['2026-10-24T17:44:00Z', '2026-10-24', '19:44'],
    ['2026-10-30T18:44:00Z', '2026-10-30', '19:44'],
    ['2026-03-28T18:44:00Z', '2026-03-28', '19:44'],
    ['2026-03-29T17:44:00Z', '2026-03-29', '19:44'],
  ])('%s → app day %s at %s', (iso, day, time) => {
    expect(dayKeyFromTimestamp(BERLIN_ONLY, iso)).toBe(day)
    expect(hhmm(iso)).toBe(time)
  })
})

describe('late-eating window across DST', () => {
  const meal = (loggedAt: string, kcal: number) => ({ loggedAt, kcal })
  const night = (wake: string, bedtime: string) => { const e = emptyEntry(wake); e.sleep.bedtime = bedtime; return e }

  it('bedtime instant on both sides of both changes, and after midnight', () => {
    expect(nightBedtime(BERLIN_ONLY, '2026-10-25', '21:30')!.toISOString()).toBe('2026-10-24T19:30:00.000Z') // CEST
    expect(nightBedtime(BERLIN_ONLY, '2026-10-26', '21:30')!.toISOString()).toBe('2026-10-25T20:30:00.000Z') // CET
    expect(nightBedtime(BERLIN_ONLY, '2026-03-29', '21:30')!.toISOString()).toBe('2026-03-28T20:30:00.000Z') // CET
    expect(nightBedtime(BERLIN_ONLY, '2026-03-30', '21:30')!.toISOString()).toBe('2026-03-29T19:30:00.000Z') // CEST
    expect(nightBedtime(BERLIN_ONLY, '2026-10-26', '00:30')!.toISOString()).toBe('2026-10-25T23:30:00.000Z') // after midnight, CET
  })

  it('3-hour window follows the Berlin clock on the night of 24/25 Oct (CEST)', () => {
    const s = buildExploreSeries([night('2026-10-25', '21:30')], [
      meal('2026-10-24T16:20:00Z', 400), // 18:20 CEST, before the window
      meal('2026-10-24T16:40:00Z', 300), // 18:40 CEST, in
      meal('2026-10-24T19:25:00Z', 50),  // 21:25 CEST, in
      meal('2026-10-24T19:30:00Z', 999), // 21:30 CEST, at bedtime, out
    ], BERLIN_ONLY)
    expect(s.late_kcal['2026-10-25']).toBe(350)
  })

  it('3-hour window follows the Berlin clock on the night of 25/26 Oct (CET)', () => {
    const s = buildExploreSeries([night('2026-10-26', '21:30')], [
      meal('2026-10-25T17:20:00Z', 400), // 18:20 CET, out
      meal('2026-10-25T17:40:00Z', 300), // 18:40 CET, in
    ], BERLIN_ONLY)
    expect(s.late_kcal['2026-10-26']).toBe(300)
  })

  it('March: a meal just before midnight counts for a bedtime after midnight', () => {
    // Bedtime 00:30 CEST on 30 Mar; meal 23:55 CEST on 29 Mar.
    const s = buildExploreSeries([night('2026-03-30', '00:30')], [
      meal('2026-03-29T08:00:00Z', 500),
      meal('2026-03-29T21:55:00Z', 250),
    ], BERLIN_ONLY)
    expect(s.late_kcal['2026-03-30']).toBe(250)
  })

  it('March: 28/29 Mar night in CET', () => {
    const s = buildExploreSeries([night('2026-03-29', '22:00')], [
      meal('2026-03-28T18:10:00Z', 600), // 19:10 CET, in
      meal('2026-03-28T17:50:00Z', 100), // 18:50 CET, out
    ], BERLIN_ONLY)
    expect(s.late_kcal['2026-03-29']).toBe(600)
  })
})

// ─── The seeded timeline: Berlin, then San Francisco ───────────────────────
const SEEDED: TimeZonePeriod[] = [
  { starts_at: '2000-01-01T00:00:00.000Z', time_zone: 'Europe/Berlin' },
  { starts_at: '2026-12-26T20:00:00.000Z', time_zone: 'America/Los_Angeles' },
]
// The same, after flying home on 8 Jan (11:00 Berlin, 02:00 San Francisco).
const HOME_AGAIN: TimeZonePeriod[] = [...SEEDED, { starts_at: '2027-01-08T10:00:00.000Z', time_zone: 'Europe/Berlin' }]

describe.each([['seeded', SEEDED], ['home again', HOME_AGAIN]])('in San Francisco (%s timeline)', (_name, tl) => {
  it.each([
    ['15:30', '2026-12-28T23:30:00.000Z'],
    ['18:30', '2026-12-29T02:30:00.000Z'],
    ['20:30', '2026-12-29T04:30:00.000Z'],
  ])('28 Dec %s PST: today is 28 Dec and a meal is logged now, on 28 Dec', (time, iso) => {
    const now = new Date(iso)
    expect(localDate(tl, now)).toBe('2026-12-28')
    expect(localHHMM(tl, now)).toBe(time)
    const loggedAt = atLocalDate(tl, '2026-12-28', now)
    expect(loggedAt.toISOString()).toBe(iso)
    expect(dayKeyFromTimestamp(tl, loggedAt.toISOString())).toBe('2026-12-28')
  })

  it('02:00 PST on 29 Dec still belongs to app day 28 Dec', () => {
    expect(dayKeyFromTimestamp(tl, '2026-12-29T10:00:00Z')).toBe('2026-12-28')
    expect(localDayKey(tl, new Date('2026-12-29T13:00:00Z'))).toBe('2026-12-29') // 05:00
  })

  it('a San Francisco meal shows its own clock time, and editing the time keeps the day', () => {
    const at = new Date('2026-12-28T02:49:00Z')
    expect(localHHMM(tl, at)).toBe('18:49')
    expect(localDayKey(tl, at)).toBe('2026-12-27')
    const edited = localWallClockToUtc(tl, localDate(tl, at), '19:10')
    expect(edited.toISOString()).toBe('2026-12-28T03:10:00.000Z')
    expect(localDayKey(tl, edited)).toBe('2026-12-27')
  })

  it('a meal eaten in Berlin before the flight keeps its Berlin time and day', () => {
    const at = new Date('2026-12-26T14:20:00Z')
    expect(localHHMM(tl, at)).toBe('15:20')
    expect(localDayKey(tl, at)).toBe('2026-12-26')
  })

  it('logging a meal on 24 Dec from San Francisco uses the Berlin clock', () => {
    const at = atLocalDate(tl, '2026-12-24', new Date('2026-12-29T02:30:00Z')) // 18:30 PST
    expect(at.toISOString()).toBe('2026-12-24T17:30:00.000Z')
    expect(localHHMM(tl, at)).toBe('18:30')
    expect(localDayKey(tl, at)).toBe('2026-12-24')
  })

  it('bedtime is read in local time and the 3-hour late window ends there', () => {
    expect(nightBedtime(tl, '2026-12-28', '22:00')!.toISOString()).toBe('2026-12-28T06:00:00.000Z')
    const e = emptyEntry('2026-12-28'); e.sleep.bedtime = '22:00'
    const s = buildExploreSeries([e], [
      { loggedAt: '2026-12-28T02:59:00Z', kcal: 400 }, // 18:59, out
      { loggedAt: '2026-12-28T03:00:00Z', kcal: 100 }, // 19:00, in
      { loggedAt: '2026-12-28T05:59:00Z', kcal: 20 },  // 21:59, in
      { loggedAt: '2026-12-28T06:00:00Z', kcal: 999 }, // at bedtime, out
    ], tl)
    expect(s.late_kcal['2026-12-28']).toBe(120)
  })

  it('names a meal by the local hour', () => {
    expect(defaultMealName(tl, '2026-12-28T16:00:00Z')).toBe('Morning meal') // 08:00 PST
    expect(defaultMealName(tl, '2026-12-26T16:00:00Z')).toBe('Evening meal') // 17:00 Berlin
  })
})

describe('changing zone', () => {
  it('uses the row with the latest start at or before the instant', () => {
    expect(timeZoneAt(SEEDED, new Date('2026-12-26T19:59:59Z'))).toBe('Europe/Berlin')
    expect(timeZoneAt(SEEDED, new Date('2026-12-26T20:00:00Z'))).toBe('America/Los_Angeles')
    expect(timeZoneAt(HOME_AGAIN, new Date('2027-01-08T10:00:00Z'))).toBe('Europe/Berlin')
  })

  it('travelling west: a repeated hour means its first occurrence', () => {
    // 26 Dec 12:00-21:00 happens twice: in Berlin, then in San Francisco.
    expect(localWallClockToUtc(SEEDED, '2026-12-26', '15:20').toISOString()).toBe('2026-12-26T14:20:00.000Z')
    // After 21:00 only San Francisco is left.
    expect(localWallClockToUtc(SEEDED, '2026-12-26', '21:30').toISOString()).toBe('2026-12-27T05:30:00.000Z')
  })

  it('travelling east: a skipped time is read in the zone travelled to', () => {
    // 8 Jan jumps from 02:00 San Francisco to 11:00 Berlin.
    expect(localWallClockToUtc(HOME_AGAIN, '2027-01-08', '01:30').toISOString()).toBe('2027-01-08T09:30:00.000Z')
    expect(localWallClockToUtc(HOME_AGAIN, '2027-01-08', '05:00').toISOString()).toBe('2027-01-08T04:00:00.000Z')
    expect(localWallClockToUtc(HOME_AGAIN, '2027-01-08', '11:30').toISOString()).toBe('2027-01-08T10:30:00.000Z')
    // Still true once a later row exists.
    const later = [...HOME_AGAIN, { starts_at: '2027-03-01T12:00:00.000Z', time_zone: 'Asia/Tokyo' }]
    expect(localWallClockToUtc(later, '2027-01-08', '05:00').toISOString()).toBe('2027-01-08T04:00:00.000Z')
  })
})

describe('loading the timeline', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.resetModules() })

  it('sorts rows, normalises starts and drops unusable ones', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const parsed = parsePeriods([
      { starts_at: '2026-12-26T20:00:00+00:00', time_zone: 'America/Los_Angeles' },
      { starts_at: 'never', time_zone: 'Europe/Berlin' },
      { starts_at: '2026-01-01T00:00:00Z', time_zone: 'Mars/Olympus' },
      { starts_at: '2000-01-01T00:00:00+00:00', time_zone: 'Europe/Berlin' },
    ])
    expect(parsed).toEqual(SEEDED)
    expect(samePeriods(parsed, SEEDED)).toBe(true)
    expect(samePeriods(parsed, HOME_AGAIN)).toBe(false)
    expect(log).toHaveBeenCalledTimes(2)
    expect(parsePeriods(null)).toEqual([])
  })

  it('falls back to Berlin and logs an error when there are no periods', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    const fresh = await import('./localTime')
    expect(fresh.localHHMM([], new Date('2026-12-28T02:49:00Z'))).toBe('03:49')
    expect(log).toHaveBeenCalledOnce()
  })
})
