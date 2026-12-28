'use client'

// Loads the time zone timeline before the app starts and keeps it current.
//
// Children only mount once the first GET /api/time-zone has settled, so no
// component can work out "today", load an entry or save one while the zones
// are still unknown. The list cached in localStorage is only used when that
// request fails or takes too long: rendering from it first could show, and
// save to, the wrong date if the zone was changed on another device.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { parsePeriods, samePeriods, type TimeZonePeriod } from '@/lib/localTime'

const CACHE_KEY = 'bodycipher.timeZonePeriods'
const TIMEOUT_MS = 8000

interface TimeZoneContextValue {
  periods: TimeZonePeriod[]
  // Re-reads the timeline and resolves with the list now in use. Never rejects:
  // if the request fails, that is the last known list.
  refresh: () => Promise<TimeZonePeriod[]>
}

const TimeZoneContext = createContext<TimeZoneContextValue | null>(null)

function readCache(): TimeZonePeriod[] {
  try {
    return parsePeriods(JSON.parse(localStorage.getItem(CACHE_KEY) ?? '[]'))
  } catch {
    return []
  }
}

function writeCache(periods: TimeZonePeriod[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(periods))
  } catch {
    // Storage blocked or full: the app works without the cache.
  }
}

async function requestPeriods(): Promise<TimeZonePeriod[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch('/api/time-zone', { cache: 'no-store', signal: controller.signal })
    if (!res.ok) throw new Error(`status ${res.status}`)
    const periods = parsePeriods((await res.json() as { periods?: unknown }).periods)
    if (periods.length === 0) throw new Error('no usable periods')
    return periods
  } finally {
    clearTimeout(timer)
  }
}

export default function TimeZoneProvider({ children }: { children: React.ReactNode }) {
  const [periods, setPeriods] = useState<TimeZonePeriod[] | null>(null)
  const known = useRef<TimeZonePeriod[] | null>(null)
  const inFlight = useRef<Promise<TimeZonePeriod[]> | null>(null)

  const refresh = useCallback(() => {
    // Regaining focus can fire two events at once; they share one request.
    inFlight.current ??= (async () => {
      let next: TimeZonePeriod[]
      try {
        next = await requestPeriods()
        writeCache(next)
      } catch (e) {
        console.error('Time zone load failed, using the last known list:', e instanceof Error ? e.message : String(e))
        next = known.current ?? readCache()
      }
      // Same content keeps the same array, so nothing re-renders or reloads.
      if (known.current && samePeriods(known.current, next)) next = known.current
      known.current = next
      setPeriods(next)
      inFlight.current = null
      return next
    })()
    return inFlight.current
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  if (periods === null) return null
  return <TimeZoneContext.Provider value={{ periods, refresh }}>{children}</TimeZoneContext.Provider>
}

export function useTimeZone(): TimeZoneContextValue {
  const value = useContext(TimeZoneContext)
  if (!value) throw new Error('useTimeZone must be used inside TimeZoneProvider')
  return value
}
