// POST and DELETE /api/time-zone against an in-memory database. Nothing here
// can reach Supabase: createClient is replaced.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { atLocalDate, localDayKey, localHHMM, parsePeriods } from '@/lib/localTime'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, fail: new Set<string>(), beforeInsert: null as null | (() => void) }))
const scored = vi.hoisted(() => [] as string[])

// The few query methods lib/nutrition.ts, lib/timeZone.ts and
// lib/timeZoneChange.ts use. Timestamps compare as instants.
vi.mock('@supabase/supabase-js', () => {
  const val = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : v) as number
  class Query {
    private filters: ((r: Row) => boolean)[] = []
    private action: 'select' | 'insert' | 'upsert' | 'delete' = 'select'
    private rows: Row[] = []
    private sort: { col: string; asc: boolean } | null = null
    constructor(private table: string) {}
    select() { return this }
    insert(row: Row) { this.action = 'insert'; this.rows = [row]; return this }
    upsert(row: Row) { this.action = 'upsert'; this.rows = [row]; return this }
    delete() { this.action = 'delete'; return this }
    eq(c: string, v: unknown) { this.filters.push(r => val(r[c]) === val(v)); return this }
    gte(c: string, v: unknown) { this.filters.push(r => val(r[c]) >= val(v)); return this }
    lt(c: string, v: unknown) { this.filters.push(r => val(r[c]) < val(v)); return this }
    in(c: string, vs: unknown[]) { this.filters.push(r => vs.includes(r[c])); return this }
    order(col: string, o: { ascending: boolean }) { this.sort = { col, asc: o.ascending }; return this }
    private run() {
      if (db.fail.has(`${this.action} ${this.table}`)) return { data: null, error: { message: 'mock failure', code: 'X' } }
      const all = db.tables[this.table] ??= []
      const hit = (r: Row) => this.filters.every(f => f(r))
      if (this.action === 'insert') {
        db.beforeInsert?.()
        if (this.table === 'time_zone_periods' && all.some(r => val(r.starts_at) === val(this.rows[0].starts_at))) {
          return { data: null, error: { message: 'duplicate key', code: '23505' } }
        }
        all.push(...this.rows)
      } else if (this.action === 'upsert') {
        db.tables[this.table] = [...all.filter(r => r.date !== this.rows[0].date), ...this.rows]
      } else if (this.action === 'delete') {
        db.tables[this.table] = all.filter(r => !hit(r))
      } else {
        const data = all.filter(hit)
        const s = this.sort
        if (s) data.sort((a, b) => (val(a[s.col]) - val(b[s.col])) * (s.asc ? 1 : -1))
        return { data, error: null }
      }
      return { data: null, error: null }
    }
    then(resolve: (v: unknown) => void) { resolve(this.run()) }
  }
  return { createClient: () => ({ from: (t: string) => new Query(t) }) }
})
vi.mock('@/lib/scores-server', () => ({ recomputeScores: async (date: string) => { scored.push(date) } }))

vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://mock.invalid')
vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'mock')
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock')
vi.stubEnv('NUTRITION_USER_ID', 'mock-user')

const { POST, DELETE } = await import('./route')

const BERLIN = { starts_at: '2000-01-01T00:00:00+00:00', time_zone: 'Europe/Berlin' }
const LA = { starts_at: '2026-12-26T20:00:00+00:00', time_zone: 'America/Los_Angeles' }

const post = async (body: unknown) => {
  const res = await POST(new NextRequest('http://localhost/api/time-zone', { method: 'POST', body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json() }
}
const undo = async (startsAt?: string) => {
  const res = await DELETE(new NextRequest(`http://localhost/api/time-zone${startsAt ? `?starts_at=${encodeURIComponent(startsAt)}` : ''}`, { method: 'DELETE' }))
  return { status: res.status, body: await res.json() }
}
const setNow = (iso: string) => vi.setSystemTime(new Date(iso))
const zones = () => db.tables.time_zone_periods
const meal = (id: string, loggedAt: string, calories: number) =>
  ({ id, user_id: 'mock-user', logged_at: loggedAt, logged_via: 'photo_estimate', calories, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 })
const calories = () => Object.fromEntries((db.tables.daily_nutrition_summary ?? []).map(r => [r.date, r.calories]))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db.tables = { time_zone_periods: [BERLIN, LA], meal_logs: [], daily_nutrition_summary: [] }
  db.fail.clear()
  db.beforeInsert = null
  scored.length = 0
  setNow('2027-01-08T15:00:00Z')
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('POST refuses', () => {
  it.each([
    ['an unknown zone', { time_zone: 'Mars/Olympus' }],
    ['a plain offset', { time_zone: '+01:00' }],
    ['no zone', {}],
    ['a future start', { time_zone: 'Europe/Berlin', starts_at: '2027-01-08T15:00:01Z' }],
    ['a start before the latest row', { time_zone: 'Europe/Berlin', starts_at: '2026-12-26T19:59:00Z' }],
    ['a start equal to the latest row', { time_zone: 'Europe/Berlin', starts_at: '2026-12-26T20:00:00Z' }],
    ['a start without an offset', { time_zone: 'Europe/Berlin', starts_at: '2027-01-08T10:00' }],
    ['a start that is no timestamp', { time_zone: 'Europe/Berlin', starts_at: 'neverZ' }],
  ])('%s', async (_name, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(res.body.error).toBeTruthy()
    expect(zones()).toEqual([BERLIN, LA])
    expect(scored).toEqual([])
  })
})

describe('POST', () => {
  it('repeating the current zone adds nothing and returns the list', async () => {
    const res = await post({ time_zone: 'America/Los_Angeles', starts_at: '2026-12-20T00:00:00Z' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ changed: false, periods: parsePeriods([BERLIN, LA]) })
    expect(zones()).toHaveLength(2)
  })

  it('starts now when no start is given', async () => {
    const res = await post({ time_zone: 'Europe/Berlin' })
    expect(res.body.periods[2]).toEqual({ starts_at: '2027-01-08T15:00:00.000Z', time_zone: 'Europe/Berlin' })
  })

  it('two devices answering at once leave one row', async () => {
    db.beforeInsert = () => {
      db.beforeInsert = null
      zones().push({ starts_at: '2027-01-08T14:59:59.900Z', time_zone: 'Europe/Berlin' })
    }
    const res = await post({ time_zone: 'Europe/Berlin' })
    expect(res.body.periods).toHaveLength(3)
    expect(res.body.periods[2].starts_at).toBe('2027-01-08T14:59:59.900Z')
  })

  it('flying home leaves San Francisco meals alone; later meals are on Berlin time', async () => {
    const eaten = new Date('2027-01-08T02:49:00Z')   // 7 Jan 18:49 in San Francisco
    const res = await post({ time_zone: 'Europe/Berlin', starts_at: '2027-01-08T10:00:00Z' })
    expect(localHHMM(res.body.periods, eaten)).toBe('18:49')
    expect(localDayKey(res.body.periods, eaten)).toBe('2027-01-07')
    const later = atLocalDate(res.body.periods, '2027-01-08')
    expect(localHHMM(res.body.periods, later)).toBe('16:00')
    expect(localDayKey(res.body.periods, later)).toBe('2027-01-08')
  })

  it('a start 5 hours back re-dates a meal in between and recomputes both days', async () => {
    // Berlin → San Francisco. Logged 05:30 on the 28th by the Berlin clock,
    // which was 20:30 on the 27th where it was eaten.
    db.tables.time_zone_periods = [BERLIN]
    db.tables.meal_logs = [meal('lunch', '2026-12-27T12:00:00Z', 500), meal('dinner', '2026-12-28T04:30:00Z', 700)]
    db.tables.daily_nutrition_summary = [{ user_id: 'mock-user', date: '2026-12-27', calories: 500 }, { user_id: 'mock-user', date: '2026-12-28', calories: 700 }]
    setNow('2026-12-28T07:00:00Z')
    const res = await post({ time_zone: 'America/Los_Angeles', starts_at: '2026-12-28T02:00:00Z' })
    expect(res.body.recomputed.map((r: Row) => r.date)).toEqual(['2026-12-26', '2026-12-27', '2026-12-28'])
    expect(scored).toEqual(['2026-12-26', '2026-12-27', '2026-12-28'])
    expect(calories()).toEqual({ '2026-12-27': 1200 })
  })

  it('recomputes at most 14 days, ending today', async () => {
    db.tables.time_zone_periods = [BERLIN]
    await post({ time_zone: 'America/Los_Angeles', starts_at: '2026-12-01T00:00:00Z' })
    expect(scored).toHaveLength(14)
    expect(scored[0]).toBe('2026-12-26')
    expect(scored[13]).toBe('2027-01-08')
  })

  it('keeps the row and says so when the recompute fails', async () => {
    db.fail.add('select meal_logs')
    const res = await post({ time_zone: 'Europe/Berlin' })
    expect(res.status).toBe(200)
    expect(res.body.recompute_failed).toBe(true)
    expect(res.body.recomputed[0].error).toContain('mock failure')
    expect(zones()).toHaveLength(3)
    expect(console.error).toHaveBeenCalled()
  })

  it('reports a failed insert as an error, with nothing recomputed', async () => {
    db.fail.add('insert time_zone_periods')
    expect((await post({ time_zone: 'Europe/Berlin' })).status).toBe(500)
    expect(zones()).toHaveLength(2)
    expect(scored).toEqual([])
  })
})

describe('DELETE', () => {
  it('undo restores the earlier list and summaries', async () => {
    db.tables.time_zone_periods = [BERLIN]
    db.tables.meal_logs = [meal('lunch', '2026-12-27T12:00:00Z', 500), meal('dinner', '2026-12-28T04:30:00Z', 700)]
    setNow('2026-12-28T07:00:00Z')
    await post({ time_zone: 'America/Los_Angeles', starts_at: '2026-12-28T02:00:00Z' })
    expect(calories()).toEqual({ '2026-12-27': 1200 })
    const res = await undo('2026-12-28T02:00:00.000Z')
    expect(res.body.periods).toEqual(parsePeriods([BERLIN]))
    expect(calories()).toEqual({ '2026-12-27': 500, '2026-12-28': 700 })
  })

  it('removes the latest row only, and refuses the last one left', async () => {
    expect((await undo()).status).toBe(200)
    expect(zones()).toEqual([BERLIN])
    expect((await undo()).status).toBe(409)
    expect(zones()).toEqual([BERLIN])
  })

  it('removes nothing if another device changed the list since', async () => {
    expect((await undo('2026-12-01T00:00:00Z')).status).toBe(409)
    expect(zones()).toEqual([BERLIN, LA])
  })
})
