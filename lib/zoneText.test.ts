import { describe, expect, it } from 'vitest'
import { cityName, formatInZone, readSince, regionName, searchZones, toInputValue, zoneChoices } from './zoneText'
import type { TimeZonePeriod } from './localTime'

const LA = 'America/Los_Angeles'
const PERIODS: TimeZonePeriod[] = [
  { starts_at: '2000-01-01T00:00:00.000Z', time_zone: 'Europe/Berlin' },
  { starts_at: '2026-12-26T20:00:00.000Z', time_zone: LA },
]

describe('names and search', () => {
  it('uses the city from the zone name', () => {
    expect(cityName(LA)).toBe('Los Angeles')
    expect(cityName('America/Argentina/Buenos_Aires')).toBe('Buenos Aires')
    expect(regionName('America/Argentina/Buenos_Aires')).toBe('America, Argentina')
  })

  it('finds zones by city, region and well-known places', () => {
    const zones = [LA, 'Europe/Berlin', 'America/New_York', 'America/Sao_Paulo']
    expect(searchZones(zones, 'los an')).toEqual([LA])
    expect(searchZones(zones, 'San Francisco')).toEqual([LA])
    expect(searchZones(zones, 'munich')).toEqual(['Europe/Berlin'])
    expect(searchZones(zones, 'São')).toEqual(['America/Sao_Paulo'])
    expect(searchZones(zones, 'zzz')).toEqual([])
    expect(searchZones(zones, ' ')).toEqual(zones)
  })

  it('lists used zones first, once each', () => {
    const choices = zoneChoices([...PERIODS, { starts_at: '2027-01-08T10:00:00.000Z', time_zone: 'Europe/Berlin' }])
    expect(choices.slice(0, 2)).toEqual(['Europe/Berlin', LA])
    expect(new Set(choices).size).toBe(choices.length)
    expect(choices).toContain('Asia/Tokyo')
  })
})

describe('the Since field', () => {
  const now = new Date('2027-01-08T15:00:30Z')
  it('is read in the new zone', () => {
    expect(toInputValue('Europe/Berlin', now)).toBe('2027-01-08T16:00')
    expect(formatInZone('Europe/Berlin', now)).toBe('Fri 8 Jan, 16:00')
    expect(readSince('2027-01-08T11:00', 'Europe/Berlin', PERIODS, now)).toEqual({ startsAt: '2027-01-08T10:00:00.000Z' })
    expect(readSince(null, 'Europe/Berlin', PERIODS, now)).toEqual({})
  })
  it('refuses nothing, the future, and a start before the last change', () => {
    expect(readSince('', 'Europe/Berlin', PERIODS, now).error).toBe('Pick a date and time.')
    expect(readSince('2027-01-08T16:01', 'Europe/Berlin', PERIODS, now).error).toContain('future')
    expect(readSince('2026-12-26T21:00', 'Europe/Berlin', PERIODS, now).error).toContain('Sat 26 Dec, 21:00')
  })
})
