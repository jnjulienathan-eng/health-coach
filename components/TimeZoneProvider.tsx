'use client'

// Loads the time zone timeline before the app starts and keeps it current.
//
// Children only mount once the first GET /api/time-zone has settled, so no
// component can work out "today", load an entry or save one while the zones
// are still unknown. The list cached in localStorage is only used when that
// request fails or takes too long: rendering from it first could show, and
// save to, the wrong date if the zone was changed on another device.
//
// A 401 is different from a failed request: the sign-in has ended. The saved
// list is not used then. The app stays as it is, unsaved edits included, under
// a notice to sign in again.
//
// It also works out, each time the list is read, whether to ask about switching
// zone (lib/deviceZone.ts), and makes the switch or the undo.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import SignedOutNotice from '@/components/SignedOutNotice'
import { SIGNED_IN_EVENT, SIGNED_OUT_EVENT } from '@/lib/signedOut'
import { deviceTimeZone, readNotNow, reviewDeviceZone, writeNotNow } from '@/lib/deviceZone'
import { parsePeriods, samePeriods, type TimeZonePeriod } from '@/lib/localTime'

const CACHE_KEY = 'bodycipher.timeZonePeriods'
const TIMEOUT_MS = 8000

interface TimeZoneContextValue {
  periods: TimeZonePeriod[]
  // Re-reads the timeline and resolves with the list now in use. Never rejects:
  // if the request fails, that is the last known list. Null when signed out.
  refresh: () => Promise<TimeZonePeriod[] | null>
  // False when the list is the saved copy or the fallback.
  live: boolean
  // The device's zone, when its clock differs and Julie hasn't said "Not now".
  ask: string | null
  dismissAsk: () => void
  // Both reject with a message to show. byHand: chosen from the list, not from
  // the question. startsAt undefined means now.
  switchZone: (zone: string, startsAt?: string, byHand?: boolean) => Promise<ZoneChange>
  undoZone: () => Promise<ZoneChange>
}

export interface ZoneChange { recomputeFailed: boolean }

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

// Null when signed out. Rejects on any other failure.
async function requestPeriods(): Promise<TimeZonePeriod[] | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch('/api/time-zone', { cache: 'no-store', signal: controller.signal })
    if (res.status === 401) return null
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
  const inFlight = useRef<Promise<TimeZonePeriod[] | null> | null>(null)
  // Raised by every switch or undo, so that a list requested before it can't
  // overwrite the newer one.
  const changes = useRef(0)
  const [live, setLive] = useState(false)
  const [signedOut, setSignedOut] = useState(false)
  const [ask, setAsk] = useState<string | null>(null)
  // Kept here as well as in localStorage, in case storage is blocked.
  const notNow = useRef<string[] | null>(null)

  const rememberNotNow = useCallback((zones: string[]) => {
    notNow.current = zones
    writeNotNow(zones)
  }, [])

  const publish = useCallback((next: TimeZonePeriod[], isLive: boolean): TimeZonePeriod[] => {
    // Same content keeps the same array, so nothing re-renders or reloads.
    const list = known.current && samePeriods(known.current, next) ? known.current : next
    known.current = list
    const before = notNow.current ??= readNotNow()
    const review = reviewDeviceZone({ periods: list, live: isLive, device: deviceTimeZone(), notNow: before, now: new Date() })
    if (review.notNow.length !== before.length) rememberNotNow(review.notNow)
    setPeriods(list)
    setLive(isLive)
    setAsk(review.ask)
    return list
  }, [rememberNotNow])

  const refresh = useCallback(() => {
    // Regaining focus can fire two events at once; they share one request.
    if (inFlight.current) return inFlight.current
    const startedAt = changes.current
    let request: Promise<TimeZonePeriod[] | null> | null = null
    request = (async () => {
      let next: TimeZonePeriod[]
      let isLive = true
      try {
        const loaded = await requestPeriods()
        setSignedOut(loaded === null)
        if (loaded === null) {
          if (inFlight.current === request) inFlight.current = null
          return null
        }
        next = loaded
        if (changes.current === startedAt) writeCache(next)
      } catch (e) {
        isLive = false
        console.error('Time zone load failed, using the last known list:', e instanceof Error ? e.message : String(e))
        next = known.current ?? readCache()
      }
      if (inFlight.current === request) inFlight.current = null
      if (changes.current !== startedAt && known.current) return known.current
      return publish(next, isLive)
    })()
    inFlight.current = request
    return request
  }, [publish])

  const change = useCallback(async (url: string, init: RequestInit): Promise<ZoneChange> => {
    const res = await fetch(url, { ...init, cache: 'no-store' }).catch(() => null)
    if (res?.status === 401) {
      setSignedOut(true)
      throw new Error('You’re signed out. Sign in and try again.')
    }
    const body = await res?.json().catch(() => null) as { periods?: unknown; recompute_failed?: boolean; error?: string } | null | undefined
    const next = res?.ok ? parsePeriods(body?.periods) : []
    if (next.length === 0) throw new Error(body?.error ?? 'No connection. Try again.')
    changes.current++
    inFlight.current = null
    writeCache(next)
    publish(next, true)
    return { recomputeFailed: body?.recompute_failed === true }
  }, [publish])

  const dismissAsk = useCallback(() => {
    const device = deviceTimeZone()
    if (device) rememberNotNow([...new Set([...(notNow.current ?? []), device])])
    setAsk(null)
  }, [rememberNotNow])

  const switchZone = useCallback(async (zone: string, startsAt?: string, byHand = false) => {
    const result = await change('/api/time-zone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ time_zone: zone, starts_at: startsAt }),
    })
    // A zone picked by hand that isn't the device's is an answer too.
    const review = reviewDeviceZone({ periods: known.current ?? [], live: true, device: deviceTimeZone(), notNow: notNow.current ?? [], now: new Date() })
    if (byHand && review.ask) dismissAsk()
    return result
  }, [change, dismissAsk])

  const undoZone = useCallback(async () => {
    const latest = known.current?.[known.current.length - 1]
    return change(`/api/time-zone?starts_at=${encodeURIComponent(latest?.starts_at ?? '')}`, { method: 'DELETE' })
  }, [change])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    const onSignedOut = () => setSignedOut(true)
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut)
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut)
  }, [])

  // Signed in again, perhaps in another tab: the notice goes once a request works.
  useEffect(() => {
    if (!signedOut) return
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [signedOut, refresh])

  return (
    <>
      {signedOut && <SignedOutNotice onSignedIn={() => { void refresh(); window.dispatchEvent(new Event(SIGNED_IN_EVENT)) }} />}
      {periods !== null && (
        <TimeZoneContext.Provider value={{ periods, refresh, live, ask, dismissAsk, switchZone, undoZone }}>{children}</TimeZoneContext.Provider>
      )}
    </>
  )
}

export function useTimeZone(): TimeZoneContextValue {
  const value = useContext(TimeZoneContext)
  if (!value) throw new Error('useTimeZone must be used inside TimeZoneProvider')
  return value
}
