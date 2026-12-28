'use client'

// The two ways to switch time zone, both on the Today tab: the banner that
// asks when the device's clock differs, and the sheet behind the zone label
// under the date. Styles: .tz-* in app/globals.css.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTimeZone } from '@/components/TimeZoneProvider'
import { timeZoneAt } from '@/lib/localTime'
import { cityName, formatInZone, readSince, regionName, searchZones, toInputValue, zoneChoices } from '@/lib/zoneText'

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.')

// "Since now", which opens to an earlier date and time in the new zone.
// value null means now.
function SinceField({ zone, value, onChange, disabled }: {
  zone: string
  value: string | null
  onChange: (value: string | null) => void
  disabled: boolean
}) {
  if (value === null) {
    return (
      <div className="tz-since">
        Since now
        <button type="button" className="tz-link" disabled={disabled} onClick={() => onChange(toInputValue(zone, new Date()))}>
          Change
        </button>
      </div>
    )
  }
  return (
    <div className="tz-since tz-since--open">
      <label className="tz-since__label">
        Since ({cityName(zone)} time)
        <input
          type="datetime-local"
          className="tz-input"
          value={value}
          max={toInputValue(zone, new Date())}
          disabled={disabled}
          onChange={e => onChange(e.target.value)}
        />
      </label>
      <button type="button" className="tz-link" disabled={disabled} onClick={() => onChange(null)}>
        Use now
      </button>
    </div>
  )
}

export function TimeZoneBanner({ zone, onSwitch, onDismiss }: {
  zone: string
  onSwitch: (startsAt?: string) => Promise<void>
  onDismiss: () => void
}) {
  const { periods } = useTimeZone()
  const [since, setSince] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const { startsAt, error: invalid } = readSince(since, zone, periods, new Date())
    if (invalid) { setError(invalid); return }
    setSaving(true)
    setError(null)
    try {
      await onSwitch(startsAt)
    } catch (e) {
      setError(message(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="yesterday-prompt tz-banner" role="region" aria-label="Time zone">
      <div className="tz-banner__text">You&apos;re on {cityName(zone)} time. Switch?</div>
      <SinceField zone={zone} value={since} onChange={v => { setSince(v); setError(null) }} disabled={saving} />
      {error && <div className="tz-error" role="alert">{error}</div>}
      <div className="tz-banner__actions">
        <button type="button" className="tz-button" onClick={submit} disabled={saving}>
          {saving ? 'Switching…' : 'Switch'}
        </button>
        <button type="button" className="tz-button tz-button--quiet" onClick={onDismiss} disabled={saving}>
          Not now
        </button>
      </div>
    </div>
  )
}

export function TimeZoneSheet({ onSwitch, onUndo, onClose }: {
  onSwitch: (zone: string, startsAt?: string) => Promise<void>
  onUndo: () => Promise<void>
  onClose: () => void
}) {
  const { periods, live } = useTimeZone()
  const [picked, setPicked] = useState<string | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [query, setQuery] = useState('')
  const [since, setSince] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)

  const choices = useMemo(() => zoneChoices(periods), [periods])
  const found = useMemo(() => searchZones(choices, query), [choices, query])
  const [now] = useState(() => new Date())
  const current = timeZoneAt(periods, now)
  const latest = periods[periods.length - 1]
  const previous = periods[periods.length - 2]
  const canUndo = live && previous !== undefined

  const close = () => { if (!saving) onClose() }

  useEffect(() => { sheetRef.current?.focus() }, [])

  const back = () => { setPicked(null); setUndoing(false); setSince(null); setError(null) }

  const run = async (action: () => Promise<void>) => {
    setSaving(true)
    setError(null)
    try {
      await action()
      onClose()
    } catch (e) {
      setError(message(e))
      setSaving(false)
    }
  }

  const submit = (zone: string) => {
    const { startsAt, error: invalid } = readSince(since, zone, periods, new Date())
    if (invalid) { setError(invalid); return }
    void run(() => onSwitch(zone, startsAt))
  }

  // One view at a time, chosen by picked / undoing.
  const view = () => {
    if (undoing && previous) {
      return (
        <div className="tz-sheet__body">
          <p className="tz-sheet__text">
            Undo the switch to {cityName(latest.time_zone)} time ({formatInZone(latest.time_zone, new Date(latest.starts_at))})?
          </p>
          <p className="tz-sheet__hint">
            Everything logged since then goes back to {cityName(previous.time_zone)} time, so meals can move to another day. Nothing is deleted.
          </p>
          {error && <div className="tz-error" role="alert">{error}</div>}
          <button type="button" className="btn-primary" disabled={saving} onClick={() => run(onUndo)}>
            {saving ? 'Undoing…' : 'Undo the switch'}
          </button>
          <button type="button" className="btn-secondary" disabled={saving} onClick={back}>Cancel</button>
        </div>
      )
    }
    if (picked) {
      return (
        <div className="tz-sheet__body">
          <p className="tz-sheet__text">Switch to {cityName(picked)} time?</p>
          <SinceField zone={picked} value={since} onChange={v => { setSince(v); setError(null) }} disabled={saving} />
          {error && <div className="tz-error" role="alert">{error}</div>}
          <button type="button" className="btn-primary" disabled={saving} onClick={() => submit(picked)}>
            {saving ? 'Switching…' : 'Switch'}
          </button>
          <button type="button" className="btn-secondary" disabled={saving} onClick={back}>Back</button>
        </div>
      )
    }
    return (
      <>
        <div className="tz-sheet__search">
          <input
            type="search"
            className="tz-input"
            placeholder="Search for a city"
            aria-label="Search for a city"
            autoComplete="off"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
        <div className="tz-sheet__list">
          {found.map(zone => (
            <button key={zone} type="button" className="tz-row" disabled={zone === current} onClick={() => setPicked(zone)}>
              <span className="tz-row__city">{cityName(zone)}</span>
              <span className="tz-row__region">{zone === current ? 'Current' : regionName(zone)}</span>
            </button>
          ))}
          {found.length === 0 && (
            <p className="tz-sheet__empty">No match. Try the nearest big city in the same time zone.</p>
          )}
        </div>
        {canUndo && (
          <div className="tz-sheet__footer">
            <button type="button" className="tz-link" onClick={() => setUndoing(true)}>Undo last change</button>
          </div>
        )}
      </>
    )
  }

  return (
    <div className="tz-overlay" onClick={close}>
      <div
        ref={sheetRef}
        className={`tz-sheet${picked || undoing ? '' : ' tz-sheet--tall'}`}
        role="dialog"
        aria-modal="true"
        aria-label="Time zone"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') close() }}
      >
        <div className="tz-sheet__header">
          <div>
            <h2 className="tz-sheet__title">Time zone</h2>
            <div className="tz-sheet__hint">
              {cityName(current)} time{canUndo && ` since ${formatInZone(latest.time_zone, new Date(latest.starts_at))}`}
            </div>
          </div>
          <button type="button" className="tz-close" aria-label="Close" disabled={saving} onClick={close}>×</button>
        </div>
        {view()}
      </div>
    </div>
  )
}
