// The question "You're on Los Angeles time. Switch?" and what a device
// remembers about it.
//
// deviceTimeZone() is the ONLY place in the app that reads the device's own
// time zone, and only to decide whether to ask. Never derive a date or time
// from it: those come from the timeline in lib/localTime.ts.

import { isTimeZoneName, timeZoneAt, zoneOffsetMinutes, type TimeZonePeriod } from './localTime'

const NOT_NOW_KEY = 'bodycipher.timeZoneNotNow'

// null if the device reports nothing usable. Names without a place ("UTC",
// "Etc/Unknown") are what browsers that hide the zone report.
export function deviceTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return isTimeZoneName(zone) && zone.includes('/') && !zone.startsWith('Etc/') ? zone : null
  } catch {
    return null
  }
}

export interface DeviceZoneReview {
  ask: string | null   // the zone to ask about
  notNow: string[]     // zones answered "Not now" on this device
}

// Compares clocks (current UTC offset), not names, so Vienna is no question on
// Berlin time. `live` is false when the list is the saved copy or the fallback:
// then nothing is asked and nothing forgotten.
export function reviewDeviceZone(
  { periods, live, device, notNow, now }:
  { periods: readonly TimeZonePeriod[]; live: boolean; device: string | null; notNow: string[]; now: Date },
): DeviceZoneReview {
  if (!live || periods.length === 0 || !device) return { ask: null, notNow }
  const offset = (zone: string) => zoneOffsetMinutes(zone, now.getTime())
  // Clocks match: the trip is over, so the next one asks again.
  if (offset(device) === offset(timeZoneAt(periods, now))) return { ask: null, notNow: [] }
  return { ask: notNow.includes(device) ? null : device, notNow }
}

export function readNotNow(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(NOT_NOW_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(z => typeof z === 'string') : []
  } catch {
    return []
  }
}

export function writeNotNow(zones: string[]): void {
  try {
    if (zones.length > 0) localStorage.setItem(NOT_NOW_KEY, JSON.stringify(zones))
    else localStorage.removeItem(NOT_NOW_KEY)
  } catch {
    // Storage blocked: the answer holds until the app is reopened.
  }
}
