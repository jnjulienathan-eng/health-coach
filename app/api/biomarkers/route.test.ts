// GET and POST /api/biomarkers against an in-memory database. Nothing here can
// reach Supabase: createClient is replaced.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { addDays } from '@/lib/localTime'
import type { BodyCompositionData } from '@/lib/types'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, fail: false, keys: new Set<string>() }))

vi.mock('@supabase/supabase-js', () => {
  class Query {
    private filters: ((r: Row) => boolean)[] = []
    private write: { kind: 'insert' | 'upsert'; rows: Row[]; conflict?: string } | null = null
    private sort: { col: string; asc: boolean } | null = null
    private max = Infinity
    private single = false
    constructor(private table: string) {}
    select() { return this }
    insert(rows: Row | Row[]) { this.write = { kind: 'insert', rows: [rows].flat() }; return this }
    upsert(rows: Row | Row[], o: { onConflict: string }) { this.write = { kind: 'upsert', rows: [rows].flat(), conflict: o.onConflict }; return this }
    eq(c: string, v: unknown) { this.filters.push(r => r[c] === v); return this }
    gte(c: string, v: string) { this.filters.push(r => (r[c] as string) >= v); return this }
    in(c: string, vs: unknown[]) { this.filters.push(r => vs.includes(r[c])); return this }
    order(col: string, o: { ascending: boolean }) { this.sort = { col, asc: o.ascending }; return this }
    limit(n: number) { this.max = n; return this }
    maybeSingle() { this.single = true; return this }
    private run() {
      const all = db.tables[this.table] ??= []
      if (db.fail && this.table === 'biomarker_readings') return { data: null, error: { message: 'mock failure', code: 'X' } }
      if (this.write) {
        const { kind, rows, conflict } = this.write
        // The table's unique constraint.
        const twin = (r: Row) => all.findIndex(o => ['user_id', 'marker', 'recorded_on'].every(k => o[k] === r[k]))
        if (kind === 'insert') {
          if (rows.some(r => twin(r) >= 0)) return { data: null, error: { message: 'duplicate key value violates unique constraint', code: '23505' } }
          all.push(...rows)
        } else {
          if (conflict !== 'user_id,marker,recorded_on') throw new Error(`onConflict ${conflict}`)
          for (const r of rows) { const i = twin(r); if (i >= 0) all[i] = { ...all[i], ...r }; else all.push(r) }
        }
        return { data: null, error: null }
      }
      const s = this.sort
      const hits = all.filter(r => this.filters.every(f => f(r)))
      if (s) hits.sort((a, b) => ((a[s.col] as string) < (b[s.col] as string) ? -1 : 1) * (s.asc ? 1 : -1))
      const data = hits.slice(0, this.max)
      return { data: this.single ? data[0] ?? null : data, error: null }
    }
    then(resolve: (v: unknown) => void) { resolve(this.run()) }
  }
  return { createClient: (_url: string, key: string) => { db.keys.add(key); return { from: (t: string) => new Query(t) } } }
})
vi.spyOn(console, 'error').mockImplementation(() => {})

vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://mock.invalid')
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key')

const { GET, POST, dynamic } = await import('./route')

// 23:30 on 1 March in Los Angeles is already 2 March in Berlin and in UTC.
const NOW = new Date('2027-03-02T07:30:00Z')
const TODAY = '2027-03-01'

const reading = (marker: string, recorded_on: string, value: number, unit = '') => ({ user_id: 'julie', marker, recorded_on, value, unit })
const FIXTURE = [
  reading('weight', '2026-08-18', 70),            // first weight ever: the anchor
  reading('body_fat_pct', '2026-08-18', 30),      // before the first muscle reading: not the baseline
  reading('smm_kg', '2027-01-10', 25),            // first InBody reading
  reading('body_fat_pct', '2027-01-10', 28),      // no weight that day: not a pair
  reading('weight', '2027-01-15', 66),
  reading('body_fat_pct', '2027-01-15', 25),      // fat baseline: 16.5 kg
  reading('weight', '2027-02-20', 64),
  reading('body_fat_pct', '2027-02-20', 22),      // latest pair: 14.08 kg
  reading('smm_kg', '2027-02-20', 26),
  reading('waist_cm', '2027-02-20', 71),
  reading('weight', '2027-02-28', 63.5),          // latest weight
  reading('vo2_max', '2026-12-30', 34),           // 61 days ago: outside
  reading('vo2_max', '2026-12-31', 35),           // 60 days ago: inside
  reading('vo2_max', '2027-02-01', 36.2),
  reading('vo2_max', '2027-01-20', 35.9),
  { ...reading('vo2_max', '2027-02-02', 99), user_id: 'someone-else' },
]

const get = (part?: string) => GET(new NextRequest(`https://bodycipher.test/api/biomarkers${part === undefined ? '' : `?part=${part}`}`))
const post = (body: unknown) => POST(new NextRequest('https://bodycipher.test/api/biomarkers', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }))
const stored = () => db.tables.biomarker_readings

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  db.fail = false
  db.tables = {
    time_zone_periods: [
      { starts_at: '2020-01-01T00:00:00+00:00', time_zone: 'Europe/Berlin' },
      { starts_at: '2026-12-26T00:00:00+00:00', time_zone: 'America/Los_Angeles' },
    ],
    biomarker_readings: FIXTURE.map(r => ({ ...r })),
  }
})

describe('GET', () => {
  it('is never cached, and uses the service role only', async () => {
    expect(dynamic).toBe('force-dynamic')
    for (const part of ['vo2-sparkline', 'vo2-average', 'body-composition']) {
      expect((await get(part)).headers.get('cache-control')).toBe('no-store')
    }
    expect([...db.keys]).toEqual(['service-key'])
  })

  it('vo2-sparkline: Julie’s readings of the last 60 days, oldest first', async () => {
    const rows = await (await get('vo2-sparkline')).json() as Row[]
    expect(rows.map(r => [r.recorded_on, r.value])).toEqual([['2026-12-31', 35], ['2027-01-20', 35.9], ['2027-02-01', 36.2]])
    expect(rows[0]).toEqual(FIXTURE[12])
  })

  it('vo2-average: the same readings, to one decimal, or null', async () => {
    expect(await (await get('vo2-average')).json()).toBe(35.7)
    db.tables.biomarker_readings = []
    expect(await (await get('vo2-average')).json()).toBeNull()
  })

  it('body-composition: weights, change figures and latest readings', async () => {
    const data = await (await get('body-composition')).json() as BodyCompositionData
    expect(data).toMatchObject({
      currentWeight: 63.5, currentWeightDate: '2027-02-28',
      anchorA: { date: '2026-08-18', value: 70 }, totalDelta: -6.5,
      inbodyBaseline: { date: '2027-01-10' },
      latestMuscle: { value: 26, date: '2027-02-20' },
      latestBodyFatPct: { value: 22, date: '2027-02-20' },
      latestWaist: { value: 71, date: '2027-02-20' },
    })
    expect(data.fatMassChangePct).toBeCloseTo((14.08 / 16.5 - 1) * 100, 10)
    expect(data.smmChangePct).toBeCloseTo(4, 10)
  })

  it('body-composition: 60 days up to local today, gaps left as null', async () => {
    const { chart1, chart2 } = await (await get('body-composition')).json() as BodyCompositionData
    for (const chart of [chart1, chart2]) {
      expect(chart).toHaveLength(60)
      expect([chart[0].date, chart[59].date]).toEqual([addDays(TODAY, -59), TODAY])
    }
    expect(chart1.filter(d => d.fatMass != null || d.smmKg != null)).toEqual([
      { date: '2027-01-10', fatMass: null, smmKg: 25 },
      { date: '2027-01-15', fatMass: 16.5, smmKg: null },
      { date: '2027-02-20', fatMass: 14.08, smmKg: 26 },
    ])
    expect(chart2.filter(d => d.waistCm != null)).toEqual([{ date: '2027-02-20', waistCm: 71 }])
  })

  it('body-composition: empty when nothing is stored', async () => {
    db.tables.biomarker_readings = []
    expect(await (await get('body-composition')).json()).toMatchObject({
      currentWeight: null, anchorA: null, totalDelta: null, inbodyBaseline: null, fatMassChangePct: null, smmChangePct: null, latestMuscle: null,
    })
  })

  it('refuses an unknown part and reports a failed query', async () => {
    for (const part of [undefined, '', 'weight', 'constructor']) expect((await get(part)).status).toBe(400)
    db.fail = true
    for (const part of ['vo2-sparkline', 'vo2-average', 'body-composition']) expect((await get(part)).status).toBe(500)
  })
})

describe('POST', () => {
  it.each([
    [{ vo2_max: 37.4 }, [reading('vo2_max', TODAY, 37.4, 'ml/kg/min')]],
    [{ hdl: 71, ldl: 95 }, [reading('ldl', TODAY, 95, 'mg/dL'), reading('hdl', TODAY, 71, 'mg/dL')]],
    [{ hba1c: 5.1 }, [reading('hba1c', TODAY, 5.1, '%')]],
    [{ smm_kg: 26.4 }, [reading('smm_kg', TODAY, 26.4, 'kg')]],
  ])('saves %j', async (values, rows) => {
    // What the request says about the user or the unit is ignored.
    const res = await post({ date: TODAY, values, user_id: 'someone-else', unit: 'stone' })
    expect(res.status).toBe(200)
    expect(stored().slice(FIXTURE.length)).toEqual(rows)
  })

  it('muscle mass replaces the value of that date', async () => {
    expect((await post({ date: '2027-02-20', values: { smm_kg: 26.8 } })).status).toBe(200)
    expect(stored()).toHaveLength(FIXTURE.length)
    expect(stored().find(r => r.marker === 'smm_kg' && r.recorded_on === '2027-02-20')?.value).toBe(26.8)
  })

  it.each([[{ vo2_max: 37 }], [{ ldl: 95, hdl: 71 }], [{ hba1c: 5.1 }]])('a second %j on one date is refused, and the first stays', async values => {
    await post({ date: '2027-02-10', values })
    const before = structuredClone(stored())
    const second = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v + 1]))
    expect((await post({ date: '2027-02-10', values: second })).status).toBe(409)
    expect(stored()).toEqual(before)
  })

  it.each([
    ['unknown marker', { weight: 60 }], ['unknown marker', { constructor: 5 }], ['two kinds at once', { vo2_max: 37, hba1c: 5 }],
    ['an extra marker', { ldl: 95, hdl: 71, weight: 60 }], ['LDL alone', { ldl: 95 }], ['HDL alone', { hdl: 71 }],
    ['nothing', {}], ['nothing', null], ['a list', [5]], ['text', 'vo2_max'],
    ['zero', { vo2_max: 0 }], ['a negative', { hba1c: -5 }], ['a text value', { smm_kg: '26' }], ['null', { vo2_max: null }],
    ['a list value', { vo2_max: [37] }], ['true', { vo2_max: true }], ['one bad of two', { ldl: 95, hdl: 0 }],
  ])('refuses %s: %j', async (_name, values) => {
    expect((await post({ date: TODAY, values })).status).toBe(400)
    expect(stored()).toHaveLength(FIXTURE.length)
  })

  it('refuses a number too large to be finite, and a body that isn’t JSON', async () => {
    for (const body of [`{"date":"${TODAY}","values":{"vo2_max":1e999}}`, `{"date":"${TODAY}","values":{"vo2_max":NaN}}`, 'x', '', 'null']) {
      expect((await post(body)).status, body).toBe(400)
    }
    expect(stored()).toHaveLength(FIXTURE.length)
  })

  it.each([
    undefined, null, '', 20270301, '2027-02-30', '2027-13-01', '2027-2-3', '01.03.2027', `${TODAY}T10:00`, `${TODAY} `, 'today',
    '2027-03-02', '2028-01-01',   // after local today, though 2 March has begun in Berlin
  ])('refuses the date %j', async date => {
    expect((await post({ date, values: { vo2_max: 37 } })).status).toBe(400)
    expect(stored()).toHaveLength(FIXTURE.length)
  })

  it('reports a failed save', async () => {
    db.fail = true
    expect((await post({ date: TODAY, values: { smm_kg: 26 } })).status).toBe(500)
  })
})
