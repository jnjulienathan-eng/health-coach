import { afterEach, describe, expect, it, vi } from 'vitest'
import { deviceTimeZone, readNotNow, reviewDeviceZone, writeNotNow } from './deviceZone'
import type { TimeZonePeriod } from './localTime'

const BERLIN: TimeZonePeriod[] = [{ starts_at: '2000-01-01T00:00:00.000Z', time_zone: 'Europe/Berlin' }]
const IN_SF: TimeZonePeriod[] = [...BERLIN, { starts_at: '2026-12-26T20:00:00.000Z', time_zone: 'America/Los_Angeles' }]
const now = new Date('2026-12-28T18:00:00Z')

const review = (device: string | null, over: Partial<Parameters<typeof reviewDeviceZone>[0]> = {}) =>
  reviewDeviceZone({ periods: BERLIN, live: true, device, notNow: [], now, ...over })

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('when to ask', () => {
  it.each(['Europe/Vienna', 'Europe/Paris', 'Europe/Berlin'])('%s on Berlin time: no question', zone => {
    expect(review(zone).ask).toBeNull()
  })

  it.each(['America/Los_Angeles', 'Europe/London'])('%s on Berlin time: question', zone => {
    expect(review(zone).ask).toBe(zone)
  })

  it('compares the clocks now, so summer time counts', () => {
    // 20 March 2027: New York is already on summer time, Berlin isn't yet.
    const NY = [...BERLIN, { starts_at: '2027-01-01T00:00:00.000Z', time_zone: 'America/New_York' }]
    expect(review('America/Phoenix', { periods: IN_SF, now: new Date('2027-07-01T12:00:00Z') }).ask).toBeNull()
    expect(review('America/Phoenix', { periods: IN_SF }).ask).toBe('America/Phoenix')
    expect(review('America/Toronto', { periods: NY, now: new Date('2027-03-20T12:00:00Z') }).ask).toBeNull()
  })

  it('stays quiet on a saved or missing list, and forgets nothing', () => {
    const notNow = ['Europe/London']
    expect(review('America/Los_Angeles', { live: false, notNow })).toEqual({ ask: null, notNow })
    expect(review('Europe/Berlin', { live: false, notNow })).toEqual({ ask: null, notNow })
    expect(review('America/Los_Angeles', { periods: [] }).ask).toBeNull()
  })

  it('stays quiet when the device reports no usable zone', () => {
    expect(review(null).ask).toBeNull()
    for (const zone of [undefined, '', 'UTC', 'Etc/Unknown', 'Mars/Olympus']) {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValueOnce({ timeZone: zone } as Intl.ResolvedDateTimeFormatOptions)
      expect(deviceTimeZone()).toBeNull()
    }
  })
})

describe('"Not now"', () => {
  it('stops the question for that zone only, until the clocks have matched', () => {
    let notNow = ['America/Los_Angeles']
    const step = (device: string) => { const r = review(device, { notNow }); notNow = r.notNow; return r.ask }
    expect(step('America/Los_Angeles')).toBeNull()
    expect(step('Europe/London')).toBe('Europe/London')
    expect(step('America/Los_Angeles')).toBeNull()
    expect(step('Europe/Vienna')).toBeNull()                         // clocks match: trip over
    expect(step('America/Los_Angeles')).toBe('America/Los_Angeles')  // next trip
  })

  it('is stored on the device, and blocked storage does no harm', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    })
    writeNotNow(['America/Los_Angeles'])
    expect(readNotNow()).toEqual(['America/Los_Angeles'])
    writeNotNow([])
    expect(store.size).toBe(0)

    const blocked = () => { throw new Error('blocked') }
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked })
    expect(readNotNow()).toEqual([])
    expect(() => writeNotNow(['America/Los_Angeles'])).not.toThrow()
  })
})
