'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { emptyEntry, scoreColor, scoreLabel, OURA_START_DATE } from '@/lib/types'
import type { DailyEntry, GoalsData, BiomarkerReading, HealthAppointment, Glp1Injection, BodyCompositionData, CgmReading } from '@/lib/types'
import { computeTrainingLoad, computeTrainingLoadHistory } from '@/lib/trainingLoad'
import { behaviorScore, outcomeScore } from '@/lib/scores'
import SleepSection from '@/components/sections/SleepSection'
import TrainingSection from '@/components/sections/TrainingSection'
import NutritionSection from '@/components/sections/NutritionSection'
import HydrationSection from '@/components/sections/HydrationSection'
import SupplementsSection from '@/components/sections/SupplementsSection'
import ContextSection from '@/components/sections/ContextSection'
import Glp1Section from '@/components/sections/Glp1Section'
import ExploreTab from '@/components/ExploreTab'
import SplashScreen from '@/components/SplashScreen'
import { enableNotifications, renewSubscription } from '@/components/SwRegister'
import SignOutButton from '@/components/SignOutButton'
import { reportSignedOut, SIGNED_IN_EVENT } from '@/lib/signedOut'
import { Syringe } from 'lucide-react'
import TimeZoneProvider, { useTimeZone, type ZoneChange } from '@/components/TimeZoneProvider'
import { TimeZoneBanner, TimeZoneSheet } from '@/components/TimeZoneSwitch'
import { hasUnsavedEdits, keepUnsavedEdits } from '@/lib/entryEdits'
import { cityName } from '@/lib/zoneText'
import { addDays, localDate, localHHMM, localParts, timeZoneAt, type TimeZonePeriod } from '@/lib/localTime'

// ─── Date utilities ───────────────────────────────────────────────
// "Today" always comes from the time zone timeline (lib/localTime.ts), never
// from the device's clock settings: see todayStr() inside App.

// "today" / "yesterday" / a short date — for the CGM reading's "as of" label.
// Takes a timestamptz string (cgm_readings.recorded_at). Compares local
// calendar dates, NOT the raw UTC date component of the ISO string —
// cgm_readings' daily-average row is stamped to local midnight, which can be
// a different UTC calendar date, so slicing the string once showed today's
// own reading as "yesterday".
function formatAsOf(periods: readonly TimeZonePeriod[], recordedAt: string) {
  const dateOnly = localDate(periods, new Date(recordedAt))
  const today = localDate(periods)
  if (dateOnly === today) return 'today'
  if (dateOnly === addDays(today, -1)) return 'yesterday'
  return new Date(dateOnly + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// Three-colour glucose threshold shared by the Glucose Stability card's
// Waking Glucose and Day Average rows — optimal ≤4.8 / moderate ≤5.6 / low above.
function glucoseColor(value: number): string {
  if (value <= 4.8) return 'var(--color-status-optimal)'
  if (value <= 5.6) return 'var(--color-status-moderate)'
  return 'var(--color-status-low)'
}

function formatDate(dateStr: string, today: string) {
  const d = new Date(dateStr + 'T00:00:00')
  const isThisYear = dateStr.slice(0, 4) === today.slice(0, 4)
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    ...(isThisYear ? {} : { year: 'numeric' }),
  })
}

// ─── Types ────────────────────────────────────────────────────────
type Tab = 'today' | 'calendar' | 'explore' | 'dashboard'

// ─── Icons (all use currentColor — container controls colour) ────
function IconBodyCipher() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="11" cy="11" r="2.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M11 4v3M11 15v3M4 11h3M15 11h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function IconToday() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <rect x="3" y="5" width="16" height="14" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 3v4M15 3v4M3 10h16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function IconCalendar() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <rect x="3" y="5" width="16" height="14" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 3v4M15 3v4M3 10h16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M11 13v-3M9.5 11.5h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function IconExplore() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <path d="M3 15l4-5 4 3 4-6 4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 19h16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function IconDashboard() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <rect x="3" y="13" width="4" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9" y="9"  width="4" height="10" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <rect x="15" y="5" width="4" height="14" rx="1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function IconHistory() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
      <circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="1.5" />
      <path d="M11 7v4l3 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const TABS: { id: Tab; label: string; Icon: React.FC }[] = [
  { id: 'today',    label: 'Today',           Icon: IconToday },
  { id: 'explore',  label: 'Explore',         Icon: IconExplore },
  { id: 'dashboard',label: 'Dashboard',       Icon: IconDashboard },
  { id: 'calendar', label: 'Health Log', Icon: IconCalendar },
]

// ─── Greeting (copied from GoalsTab) ─────────────────────────────

const GREETINGS = {
  wakeup: [
    "Rise and shine, or just rise. We'll take it.",
    "Your HRV is judging your bedtime. Again.",
    "Good morning. Decode responsibly.",
    "Coffee first, biomarkers second.",
    "The body keeps the score. Let's go check it.",
    "Another day, another chance to out-sleep yesterday.",
    "Munich's awake. Your mitochondria, mostly.",
    "Vitals loading. Please stand by.",
    "Good morning to everyone except your bedtime average.",
    "New day, same relentless data collection.",
  ],
  midmorning: [
    "Mid-morning check-in: still human, still tracked.",
    "Somewhere between breakfast and regret.",
    "You've been awake long enough to have opinions about your sleep score.",
    "The dashboard never sleeps. Neither did you, apparently.",
    "Hydration status: probably concerning.",
    "This is your body. It has notes.",
    "Zone 2 called. It misses you.",
    "Prime time for pretending you'll hit your fiber target.",
    "Everything's fine. The data will confirm or deny.",
    "Halfway to lunch, nowhere near your protein goal.",
  ],
  afternoon: [
    "The 3pm slump has entered the chat.",
    "Your cortisol curve called. It's dramatic today.",
    "Afternoon check-in: still decoding, still guessing a little.",
    "Somewhere your RHR is quietly doing its thing.",
    "Peak productivity, or peak procrastination. Hard to say.",
    "You survived the morning. Bold of you.",
    "The body doesn't lie. It just under-communicates.",
    "Halfway through the day, nowhere near halfway through your water.",
    "Afternoon status: caffeinated optimism.",
    "Still time to make today's numbers respectable.",
  ],
  earlyevening: [
    "The sun's setting on your chance to hit today's targets. No pressure.",
    "Evening mode: engaged. Willpower: questionable.",
    "One more walk won't kill you. Might even help the ratio.",
    "The kitchen closes at bedtime, not before. Choose wisely.",
    "Training load says pace yourself. You'll ignore it beautifully.",
    "Almost bedtime-adjacent. Emphasis on almost.",
    "Evening check-in: how's the fiber count holding up?",
    "The day's not over till the supplements are logged.",
    "Wind-down starts now, whether you like it or not.",
    "Last call for anything resembling a vegetable.",
  ],
  endofday: [
    "The day is basically over. Your bedtime target, less so.",
    "21:45 is a suggestion the body takes very seriously.",
    "Last chance to log something before tomorrow-you inherits the blank space.",
    "Nightcap? Water. Always water.",
    "The body's closing its books for the day. Balance them.",
    "Sleep well, or at least log trying to.",
    "Tomorrow's HRV is being decided right now.",
    "End of day. Time to stop optimizing and just rest.",
    "The numbers will still be there tomorrow. Go to bed.",
    "Last light of the day, last chance for good data.",
  ],
}

function getGreeting(hour: number): string {
  let band: keyof typeof GREETINGS
  if (hour < 9) band = 'wakeup'
  else if (hour < 12) band = 'midmorning'
  else if (hour < 17) band = 'afternoon'
  else if (hour < 20) band = 'earlyevening'
  else band = 'endofday'
  const options = GREETINGS[band]
  return options[Math.floor(Math.random() * options.length)]
}

// ─── VO2 Max helpers (copied from GoalsTab) ───────────────────────

const VO2_SCALE_MAX = 50
const VO2_BANDS = [
  { label: 'Poor',      rangeLabel: '<23',   start: 0,  end: 23 },
  { label: 'Fair',      rangeLabel: '23–27', start: 23, end: 28 },
  { label: 'Good',      rangeLabel: '28–32', start: 28, end: 33 },
  { label: 'Excellent', rangeLabel: '33–36', start: 33, end: 37 },
  { label: 'Superior',  rangeLabel: '37–50', start: 37, end: 50 },
]

function vo2NextTier(value: number): string | null {
  if (value < 23) return 'Fair'
  if (value < 28) return 'Good'
  if (value < 33) return 'Excellent'
  if (value < 37) return 'Superior'
  return null
}

// ─── Body Composition helpers ──────────────────────────────────────
function fmtSparkDate(s: string): string {
  return new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function buildVo2Sparkline(readings: BiomarkerReading[]): {
  linePath: string
  fillPath: string
  points: { x: number; y: number; value: number; date: string }[]
} {
  const n = readings.length
  if (n === 0) return { linePath: '', fillPath: '', points: [] }

  // PAD_Y reserves headroom above the plotted line for the tap-to-reveal label
  // (see vo2ActiveIndex rendering below) so the label never collides with the
  // peak dot — CHART_H is unchanged, the whole curve just sits lower in the SVG.
  const PAD_X = 22, PAD_Y = 32, W = 280, CHART_H = 48
  const xOf = (i: number) => n === 1 ? PAD_X : PAD_X + (i / (n - 1)) * (W - 2 * PAD_X)
  const vals = readings.map(r => r.value)
  const minVal = Math.min(...vals), maxVal = Math.max(...vals)
  const range = maxVal - minVal || 1
  const yOf = (v: number) => PAD_Y + CHART_H * (1 - (v - minVal) / range)

  const points = readings.map((r, i) => ({
    x: xOf(i), y: yOf(r.value), value: r.value, date: r.recorded_on,
  }))

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const bottom = PAD_Y + CHART_H
  const fillPath = n >= 2
    ? `${linePath} L${points[n - 1].x.toFixed(1)},${bottom} L${points[0].x.toFixed(1)},${bottom} Z`
    : ''

  return { linePath, fillPath, points }
}

// ─── Body Composition v3 helpers ───────────────────────────────────
// Fixed reference targets shown as "→ X" context on their tiles/chart — not
// biomarkers, not colour-coded pass/fail, just a number to read against.
const WAIST_TARGET_CM = 79
const BODY_FAT_TARGET_PCT = 24
// Muscle band thresholds are ESTIMATES read off the InBody unit's own
// on-screen band positions, which carry no numeric scale of their own —
// see BODYCIPHER.md.
const MUSCLE_BAND_LOW = 22
const MUSCLE_BAND_HIGH = 26

function muscleBand(value: number): { label: string; color: string } {
  if (value < MUSCLE_BAND_LOW) return { label: 'Below normal', color: 'var(--color-danger)' }
  if (value <= MUSCLE_BAND_HIGH) return { label: 'Normal', color: 'var(--color-navy)' }
  return { label: 'Above normal', color: 'var(--color-navy)' }
}

function fmtSignedKg(v: number): string {
  if (v > 0) return `+${v.toFixed(1)} kg`
  if (v < 0) return `−${Math.abs(v).toFixed(1)} kg`
  return '0.0 kg'
}

function fmtSignedPct(v: number): string {
  if (v >= 0.05) return `+${v.toFixed(1)}%`
  if (v <= -0.05) return `−${Math.abs(v).toFixed(1)}%`
  return '0.0%'
}

// Shared chart shell params — both v3 charts are 60-day, full-density
// (one x-slot per calendar day, gaps left as null) sparkline-style SVGs,
// index-positioned rather than date-scaled like buildVo2Sparkline above.
const BC_CHART_W = 280, BC_CHART_PAD_X = 22, BC_CHART_PAD_Y = 32, BC_CHART_H = 48

// Chart 1 — fat mass (navy) + skeletal muscle mass (amber) on one shared kg
// axis. Each line is segmented around its own null gaps rather than
// connecting across them.
function BodyCompFatMuscleChart({
  data, activeIndex, onActiveChange,
}: {
  data: { date: string; fatMass: number | null; smmKg: number | null }[]
  activeIndex: number | null
  onActiveChange: (i: number | null) => void
}) {
  const n = data.length
  const xOf = (i: number) => n <= 1 ? BC_CHART_PAD_X : BC_CHART_PAD_X + (i / (n - 1)) * (BC_CHART_W - 2 * BC_CHART_PAD_X)

  const allVals = data.flatMap(d => [d.fatMass, d.smmKg]).filter((v): v is number => v != null)
  if (allVals.length === 0) {
    return (
      <div style={{ height: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 12, color: 'var(--color-text-dim)' }}>No data yet</span>
      </div>
    )
  }
  const rawMin = Math.min(...allVals), rawMax = Math.max(...allVals)
  const pad = Math.max((rawMax - rawMin) * 0.15, 0.5)
  const minV = rawMin - pad, maxV = rawMax + pad
  const range = maxV - minV || 1
  const yOf = (v: number) => BC_CHART_PAD_Y + BC_CHART_H * (1 - (v - minV) / range)

  // Connect each series' own actual readings directly, in date order,
  // regardless of how many empty calendar days separate them — `data` is a
  // dense 60-slot-per-day array, but a day with no reading for a series
  // isn't a gap to render around, it's simply not a point on that series'
  // line. (Breaking on every null here — i.e. on every empty calendar day —
  // was the bug: real readings are rarely on literally adjacent days, so
  // almost every pair landed in its own 1-point segment, and a polyline
  // with one coordinate renders nothing. A series with exactly one reading
  // still correctly renders as a single dot with no line — nothing to
  // connect it to.)
  const buildLine = (values: (number | null)[]): string =>
    values
      .map((v, i) => (v == null ? null : `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`))
      .filter((p): p is string => p != null)
      .join(' ')
  const fatLine = buildLine(data.map(d => d.fatMass))
  const smmLine = buildLine(data.map(d => d.smmKg))

  const labelStep = Math.ceil(n / 5) || 1
  const active = activeIndex !== null ? data[activeIndex] : null
  const activeX = activeIndex !== null ? xOf(activeIndex) : 0
  const colWidth = n > 0 ? (BC_CHART_W - 2 * BC_CHART_PAD_X) / n : 0

  return (
    <svg viewBox={`0 0 ${BC_CHART_W} 100`} width="100%" style={{ display: 'block' }}>
      <rect x="0" y="0" width={BC_CHART_W} height="100" fill="transparent" pointerEvents="all" onClick={() => onActiveChange(null)} />
      <polyline points={fatLine} fill="none" stroke="var(--color-navy)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <polyline points={smmLine} fill="none" stroke="var(--color-amber)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      {data.map((d, i) => d.fatMass != null && (
        <circle key={`fd${i}`} cx={xOf(i)} cy={yOf(d.fatMass)} r={i === activeIndex ? 5 : 2.5} fill="var(--color-navy)" />
      ))}
      {data.map((d, i) => d.smmKg != null && (
        <circle key={`md${i}`} cx={xOf(i)} cy={yOf(d.smmKg)} r={i === activeIndex ? 5 : 2.5} fill="var(--color-amber)" />
      ))}
      {data.map((d, i) => {
        if (i % labelStep !== 0 && i !== n - 1) return null
        const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
        const [mon, day] = fmtSparkDate(d.date).split(' ')
        return (
          <g key={`l${i}`}>
            <text x={xOf(i)} y="90" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>{mon}</text>
            <text x={xOf(i)} y="99" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>{day}</text>
          </g>
        )
      })}
      {data.map((d, i) => {
        if (d.fatMass == null && d.smmKg == null) return null
        const left = Math.max(0, Math.min(BC_CHART_W - colWidth, xOf(i) - colWidth / 2))
        return (
          <rect key={`h${i}`} x={left} y="0" width={colWidth} height="100" fill="transparent" pointerEvents="all"
            onClick={() => onActiveChange(activeIndex === i ? null : i)} />
        )
      })}
      {active && (() => {
        const nearLeft = activeX < 50
        const nearRight = activeX > BC_CHART_W - 50
        const anchor = nearLeft ? 'start' : nearRight ? 'end' : 'middle'
        const parts = [
          active.fatMass != null ? active.fatMass.toFixed(1) : '—',
          active.smmKg != null ? active.smmKg.toFixed(1) : '—',
        ]
        return (
          <g pointerEvents="none">
            <text x={activeX} y="12" textAnchor={anchor} fontSize="10" fontWeight="700" style={{ fill: 'var(--color-text-primary)', fontFamily: 'var(--font-mono)' }}>
              {parts.join(' / ')}
            </text>
            <text x={activeX} y="21" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>
              {fmtSparkDate(active.date)}
            </text>
          </g>
        )
      })()}
    </svg>
  )
}

// Chart 2 — waist (navy), with a dashed amber target line at WAIST_TARGET_CM
// (amber dashed threshold line + navy tick matches the app-wide target
// convention — e.g. the VO2 Max spectrum bar's target tick — not the
// fat/waist-vs-muscle/lean data-colour rule, which only governs the series).
function BodyCompWaistChart({
  data, activeIndex, onActiveChange,
}: {
  data: { date: string; waistCm: number | null }[]
  activeIndex: number | null
  onActiveChange: (i: number | null) => void
}) {
  const n = data.length
  const xOf = (i: number) => n <= 1 ? BC_CHART_PAD_X : BC_CHART_PAD_X + (i / (n - 1)) * (BC_CHART_W - 2 * BC_CHART_PAD_X)

  const vals = data.map(d => d.waistCm).filter((v): v is number => v != null)
  if (vals.length === 0) {
    return (
      <div style={{ height: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 12, color: 'var(--color-text-dim)' }}>No data yet</span>
      </div>
    )
  }
  const rawMin = Math.min(...vals, WAIST_TARGET_CM)
  const rawMax = Math.max(...vals, WAIST_TARGET_CM)
  const pad = Math.max((rawMax - rawMin) * 0.15, 0.5)
  const minV = rawMin - pad, maxV = rawMax + pad
  const range = maxV - minV || 1
  const yOf = (v: number) => BC_CHART_PAD_Y + BC_CHART_H * (1 - (v - minV) / range)

  // Connect the series' own actual readings directly, in date order — see
  // buildLine's comment in BodyCompFatMuscleChart above for why this isn't
  // gap-segmented against the dense 60-day array.
  const waistLine = data
    .map((d, i) => (d.waistCm == null ? null : `${xOf(i).toFixed(1)},${yOf(d.waistCm).toFixed(1)}`))
    .filter((p): p is string => p != null)
    .join(' ')

  const labelStep = Math.ceil(n / 5) || 1
  const active = activeIndex !== null ? data[activeIndex] : null
  const activeX = activeIndex !== null ? xOf(activeIndex) : 0
  const targetY = yOf(WAIST_TARGET_CM)
  const colWidth = n > 0 ? (BC_CHART_W - 2 * BC_CHART_PAD_X) / n : 0

  return (
    <svg viewBox={`0 0 ${BC_CHART_W} 100`} width="100%" style={{ display: 'block' }}>
      <rect x="0" y="0" width={BC_CHART_W} height="100" fill="transparent" pointerEvents="all" onClick={() => onActiveChange(null)} />
      {/* The "target 79" text sits in the fixed top-left headroom, decoupled
          from the dashed line's actual y (real waist readings cluster close
          to target, so a label drawn AT that height/x would sit on top of
          real dots), so it's pinned in fixed screen space rather than at
          the line's own y. */}
      <line x1={BC_CHART_PAD_X} y1={targetY} x2={BC_CHART_W - BC_CHART_PAD_X} y2={targetY} stroke="var(--color-amber)" strokeOpacity="0.7" strokeWidth="1.5" strokeDasharray="4 4" />
      <line x1={BC_CHART_W - BC_CHART_PAD_X} y1={targetY - 5} x2={BC_CHART_W - BC_CHART_PAD_X} y2={targetY + 5} stroke="var(--color-navy)" strokeWidth="2" />
      <text x={BC_CHART_PAD_X} y="12" textAnchor="start" fontSize="8" style={{ fill: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)' }}>target {WAIST_TARGET_CM}</text>
      <polyline points={waistLine} fill="none" stroke="var(--color-navy)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      {data.map((d, i) => d.waistCm != null && (
        <circle key={i} cx={xOf(i)} cy={yOf(d.waistCm)} r={i === activeIndex ? 5 : 2.5} fill="var(--color-navy)" />
      ))}
      {data.map((d, i) => {
        if (i % labelStep !== 0 && i !== n - 1) return null
        const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
        const [mon, day] = fmtSparkDate(d.date).split(' ')
        return (
          <g key={`l${i}`}>
            <text x={xOf(i)} y="90" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>{mon}</text>
            <text x={xOf(i)} y="99" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>{day}</text>
          </g>
        )
      })}
      {data.map((d, i) => {
        if (d.waistCm == null) return null
        const left = Math.max(0, Math.min(BC_CHART_W - colWidth, xOf(i) - colWidth / 2))
        return (
          <rect key={`h${i}`} x={left} y="0" width={colWidth} height="100" fill="transparent" pointerEvents="all"
            onClick={() => onActiveChange(activeIndex === i ? null : i)} />
        )
      })}
      {active && active.waistCm != null && (() => {
        const nearLeft = activeX < 50
        const nearRight = activeX > BC_CHART_W - 50
        const anchor = nearLeft ? 'start' : nearRight ? 'end' : 'middle'
        return (
          <g pointerEvents="none">
            <text x={activeX} y="12" textAnchor={anchor} fontSize="10" fontWeight="700" style={{ fill: 'var(--color-text-primary)', fontFamily: 'var(--font-mono)' }}>
              {active.waistCm.toFixed(1)}
            </text>
            <text x={activeX} y="21" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>
              {fmtSparkDate(active.date)}
            </text>
          </g>
        )
      })()}
    </svg>
  )
}

// ─── Cardiovascular helpers (copied from GoalsTab) ────────────────

const LDL_SCALE_MAX = 200
const LDL_BANDS = [
  { label: 'Optimal',      rangeLabel: '<100',    start: 0,   end: 100 },
  { label: 'Near optimal', rangeLabel: '100–129', start: 100, end: 130 },
  { label: 'Borderline',   rangeLabel: '130–159', start: 130, end: 160 },
  { label: 'High',         rangeLabel: '160+',    start: 160, end: 200 },
]
const LDL_BAND_COLORS = [
  'var(--color-success)',
  'var(--color-amber)',
  'var(--color-amber)',
  'var(--color-danger)',
]
const HDL_SCALE_MAX = 100
const HDL_BANDS = [
  { label: 'Low',        rangeLabel: '<40',   start: 0,  end: 40  },
  { label: 'Acceptable', rangeLabel: '40–59', start: 40, end: 60  },
  { label: 'Protective', rangeLabel: '60+',   start: 60, end: 100 },
]
const HDL_BAND_COLORS = [
  'var(--color-danger)',
  'var(--color-amber)',
  'var(--color-success)',
]
const RATIO_SCALE_MAX = 5
const RATIO_THRESHOLD = 3.5

function ldlBandIndex(v: number): number {
  if (v < 100) return 0
  if (v < 130) return 1
  if (v < 160) return 2
  return 3
}

function hdlBandIndex(v: number): number {
  if (v < 40) return 0
  if (v < 60) return 1
  return 2
}

function ratioClass(r: number): { label: string; color: string } {
  if (r < 2.5) return { label: 'Optimal',    color: 'var(--color-success)' }
  if (r < 3.5) return { label: 'Good',       color: 'var(--color-success)' }
  if (r < 5)   return { label: 'Borderline', color: 'var(--color-amber)'   }
  return         { label: 'High Risk',  color: 'var(--color-danger)'  }
}

function pairCardioHistory(all: BiomarkerReading[]): { date: string; ratio: number }[] {
  const ldls = all.filter(b => b.marker === 'ldl').sort((a, b) => a.recorded_on.localeCompare(b.recorded_on))
  const hdls = all.filter(b => b.marker === 'hdl')
  if (ldls.length === 0 || hdls.length === 0) return []

  const used = new Set<string>()
  const pairs: { date: string; ratio: number }[] = []
  for (const ldl of ldls) {
    const t = new Date(ldl.recorded_on + 'T00:00:00').getTime()
    let best: BiomarkerReading | null = null
    let bestDiff = Infinity
    for (const h of hdls) {
      if (used.has(h.id)) continue
      const d = Math.abs(new Date(h.recorded_on + 'T00:00:00').getTime() - t)
      if (d < bestDiff) { bestDiff = d; best = h }
    }
    if (best) {
      used.add(best.id)
      pairs.push({ date: ldl.recorded_on, ratio: Number((ldl.value / best.value).toFixed(2)) })
    }
  }
  return pairs
}

function monthsSince(dateStr: string, todayStr: string): number {
  const d = new Date(dateStr + 'T00:00:00')
  const now = new Date(todayStr + 'T00:00:00')
  return (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth())
}

function fmtMonthYear(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

// ─── Health Calendar helpers (copied from GoalsTab) ──────────────

const APPT_LABELS: Record<string, string> = {
  dentist:          'Dentist',
  dermatologist:    'Dermatologist',
  gynaecologist:    'Gynaecologist',
  full_bloodwork:   'Full Bloodwork',
  breast_scan:      'Breast Scan',
  thyroid_scan:     'Thyroid Scan',
  bone_density_scan: 'Bone Density Scan',
  colonoscopy:      'Colonoscopy',
  eye_optometrist:  'Eye & Optometrist',
}

const VACC_LABELS: Record<string, string> = {
  fsme:          'FSME / Tick-borne encephalitis',
  shingrix:      'Shingrix (Shingles)',
  flu:           'Flu',
  covid_booster: 'COVID Booster',
  hepatitis_b:   'Hepatitis B',
  tetanus:       'Tetanus / Tdap',
  typhoid:       'Typhoid',
}

function vaccinationStatus(appt: import('@/lib/types').HealthAppointment, todayStr: string): { label: string; color: string } {
  const today = new Date(todayStr + 'T00:00:00')
  const month = today.getMonth() + 1

  // 1. Seasonal suppression for flu and covid_booster (months 4–9)
  if ((appt.appointment_type === 'flu' || appt.appointment_type === 'covid_booster') && month >= 4 && month <= 9) {
    return { label: `Next: Oct ${today.getFullYear()}`, color: 'var(--color-text-muted)' }
  }

  if (appt.next_due_date) {
    const due = new Date(appt.next_due_date.includes('T') ? appt.next_due_date : appt.next_due_date + 'T00:00:00')
    const diffDays = Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))

    // 2. Overdue
    if (diffDays < 0) return { label: 'Overdue', color: 'var(--color-status-low)' }

    // 3. Upcoming — within 42 days
    if (diffDays <= 42) {
      const label = due.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      return { label, color: 'var(--color-amber)' }
    }

    // 4. Future scheduled
    const monYear = due.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    return { label: `Next: ${monYear}`, color: 'var(--color-text-muted)' }
  }

  // 5. Protected: single-dose / booster type with last_completed_date and interval
  if (appt.doses_in_series == null && appt.last_completed_date && appt.interval_months != null) {
    const base = new Date(appt.last_completed_date.includes('T') ? appt.last_completed_date : appt.last_completed_date + 'T00:00:00')
    base.setMonth(base.getMonth() + appt.interval_months)
    if (base > today) return { label: 'Protected', color: 'var(--color-status-optimal)' }
  }

  // 6. Fallback
  return { label: 'Not scheduled', color: 'var(--color-text-muted)' }
}

function addMonths(dateStr: string, months: number): string {
  const d = new Date(dateStr + 'T00:00:00')
  d.setMonth(d.getMonth() + months)
  const y  = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const dy = String(d.getDate()).padStart(2, '0')
  return `${y}-${mo}-${dy}T00:00`
}

function nextDueDateFromLast(lastCompleted: string | null, intervalMonths: number | null): Date | null {
  if (!lastCompleted || intervalMonths == null) return null
  const d = new Date(lastCompleted + 'T00:00:00')
  d.setMonth(d.getMonth() + intervalMonths)
  return d
}

function fmtDueDate(rawStr: string | null, d: Date): string {
  const datePart = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  if (rawStr && rawStr.includes('T')) {
    const timePart = rawStr.slice(11, 16)
    if (timePart && timePart !== '00:00') return `${datePart}, ${timePart}`
  }
  return datePart
}

function fmtDate(s: string | null): string {
  if (!s) return 'Not set'
  return new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function fmtApptDate(s: string | null): string {
  if (!s) return 'Never completed'
  const d = new Date(s.includes('T') ? s : s + 'T00:00:00')
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

function formatHeroDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
}

function calcDaysRemaining(todayStr: string, dueDate: Date): number {
  const today = new Date(todayStr + 'T00:00:00')
  const due = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate())
  return Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
}

function ApptIcon({ type, color = 'var(--color-amber)', size = 28 }: { type: string; color?: string; size?: number }) {
  const s: React.SVGProps<SVGSVGElement> = {
    width: size, height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }
  switch (type) {
    case 'dentist':
      return (
        <svg {...s}>
          <circle cx="12" cy="12" r="10" />
          <path d="M8 14s1.5 2 4 2 4-2 4-2" />
          <line x1="9" y1="9" x2="9.01" y2="9" />
          <line x1="15" y1="9" x2="15.01" y2="9" />
        </svg>
      )
    case 'dermatologist':
    case 'breast_scan':
    case 'thyroid_scan':
      return (
        <svg {...s}>
          <path d="M3 7V5a2 2 0 0 1 2-2h2" />
          <path d="M17 3h2a2 2 0 0 1 2 2v2" />
          <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
          <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
        </svg>
      )
    case 'gynaecologist':
      return (
        <svg {...s}>
          <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
        </svg>
      )
    case 'full_bloodwork':
      return (
        <svg {...s}>
          <path d="M6 18h8" />
          <path d="M3 22h18" />
          <path d="M14 22a7 7 0 1 0 0-14h-1" />
          <path d="M9 14h2" />
          <path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z" />
          <path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3" />
        </svg>
      )
    case 'bone_density':
    case 'bone_density_scan':
      return (
        <svg {...s}>
          <path d="M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z" />
        </svg>
      )
    case 'colonoscopy':
      return (
        <svg {...s}>
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      )
    case 'eye_optometrist':
      return (
        <svg {...s}>
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )
    default:
      return (
        <svg {...s}>
          <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      )
  }
}

// ─── Score card helpers (copied from DashboardTab) ────────────────

interface TodayScored {
  behavior_score: number | null
  outcome_score:  number | null
  nutrition: { protein: number | null; fiber: number | null; meal_count: number | null } | null
}

function getBehaviorBullets(
  entry: DailyEntry,
  nutrition?: TodayScored['nutrition'],
  bedtimeTarget: string = '21:45',
): { text: string; ok: boolean }[] {
  const bullets: { text: string; ok: boolean }[] = []
  const sup = entry.supplements
  const isSick = entry.context.is_sick === true

  const suppLogged = sup.morning_stack_taken || sup.evening_stack_taken || sup.progesterone_taken || sup.estradiol_am_taken || sup.testosterone_taken
  if (suppLogged) {
    const parts = [
      sup.morning_stack_taken && 'AM',
      sup.evening_stack_taken && 'PM',
      sup.progesterone_taken && 'Prog',
      sup.estradiol_am_taken && 'E2',
      sup.testosterone_taken && 'T',
    ].filter(Boolean).join(', ')
    bullets.push({ text: `Supplements taken (${parts})`, ok: true })
  } else {
    bullets.push({ text: 'Supplements not logged', ok: false })
  }

  // Sick day: bedtime-consistency and nutrition are excluded from Behavior
  // Score (behaviorScore() in lib/scores.ts) — collapse both bullets into
  // one "not scored" line instead of showing a stale on/off-target verdict
  // for a component that isn't being scored. Matches the sick-day pattern
  // already used for the Outcome Score sleep bullet.
  if (isSick) {
    bullets.push({ text: 'Nutrition and bedtime — not scored (sick day)', ok: true })
  } else {
    if (entry.sleep.bedtime) {
      const [h, m]   = entry.sleep.bedtime.split(':').map(Number)
      const [th, tm] = bedtimeTarget.split(':').map(Number)
      const diff = Math.abs(h * 60 + m - (th * 60 + tm))
      // Normalise to HH:MM — entry.sleep.bedtime can come back with seconds
      // ("22:04:00") from the DB; h/m are already parsed above.
      const bedtimeDisplay = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
      if (diff <= 30) {
        bullets.push({ text: `Bedtime on target (${bedtimeDisplay}, target ${bedtimeTarget})`, ok: true })
      } else {
        bullets.push({ text: `Bedtime off target (${bedtimeDisplay}, target ${bedtimeTarget})`, ok: false })
      }
    } else {
      bullets.push({ text: 'Bedtime not logged', ok: false })
    }

    if (nutrition != null && (nutrition.meal_count ?? 0) > 0) {
      const p = nutrition.protein
      const f = nutrition.fiber
      const parts = [
        p != null && `${Math.round(p)}g protein`,
        f != null && `${Math.round(f)}g fiber`,
      ].filter(Boolean).join(', ')
      const ok = (p == null || p >= 130) && (f == null || f >= 30)
      bullets.push({ text: `Nutrition: ${parts || 'logged'}`, ok })
    } else {
      bullets.push({ text: 'Nutrition not logged', ok: false })
    }
  }

  return bullets
}

// Client-side HRV baseline: median of non-null hrv across the recent
// (30-day) window in dashEntries. Mirrors getHrvRolling28DayMedian in
// lib/db.ts — falls back to 45 when fewer than 14 readings are present.
// Only dates on/after OURA_START_DATE count (pre-Oura waking HRV runs higher).
function hrvBaselineFromEntries(entries: DailyEntry[]): number {
  const values = entries
    .filter(e => e.date >= OURA_START_DATE)
    .map(e => e.sleep.hrv)
    .filter((v): v is number => v != null)
    .sort((a, b) => a - b)
  if (values.length < 14) return 45
  const mid = Math.floor(values.length / 2)
  return values.length % 2 !== 0 ? values[mid] : (values[mid - 1] + values[mid]) / 2
}

// Client-side bedtime target: 30-day circular average of non-null bedtime
// across the recent (30-day) window in dashEntries. Mirrors
// getBedtimeRolling30DayAvg in lib/db.ts — falls back to '21:45' when no
// bedtimes are present. Minutes are shifted -720 (centred on noon) before
// averaging so bedtimes spanning midnight don't wrap incorrectly.
function bedtimeTargetFromEntries(entries: DailyEntry[]): string {
  const values = entries
    .map(e => e.sleep.bedtime)
    .filter((v): v is string => v != null)
  if (values.length === 0) return '21:45'
  const shifted = values.map(bedtime => {
    const [h, m] = bedtime.split(':').map(Number)
    return ((h * 60 + m) - 720 + 1440) % 1440
  })
  const avgShifted = shifted.reduce((a, b) => a + b, 0) / shifted.length
  const unshifted  = (Math.round(avgShifted) + 720) % 1440
  const h = Math.floor(unshifted / 60)
  const m = unshifted % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// Client-side sleep debt: mirrors getSleepDebtRolling7Day in lib/db.ts —
// 7 days strictly before asOfDate, skipping null-duration or sick days,
// summing max(0, 450 - effectiveDur). Returns 0 if fewer than 3 qualifying
// days exist in the window.
function sleepDebtFromEntries(entries: DailyEntry[], asOfDate: string): number {
  const windowEnd = new Date(asOfDate + 'T00:00:00Z')
  windowEnd.setUTCDate(windowEnd.getUTCDate() - 1)
  const windowEndStr = windowEnd.toISOString().split('T')[0]
  const windowStart = new Date(asOfDate + 'T00:00:00Z')
  windowStart.setUTCDate(windowStart.getUTCDate() - 7)
  const windowStartStr = windowStart.toISOString().split('T')[0]

  const qualifying = entries.filter(e =>
    e.date >= windowStartStr && e.date <= windowEndStr &&
    e.sleep.duration_min != null && e.context.is_sick !== true
  )
  if (qualifying.length < 3) return 0

  return qualifying.reduce((sum, e) => {
    const effectiveDur = (e.sleep.duration_min ?? 0) + (e.sleep.nap_minutes ?? 0)
    return sum + Math.max(0, 450 - effectiveDur)
  }, 0)
}

function getOutcomeBullets(entry: DailyEntry, hrvBaseline: number = 45, sleepDebtMinutes: number = 0): { text: string; ok: boolean }[] {
  const bullets: { text: string; ok: boolean }[] = []

  if (entry.sleep.hrv != null) {
    const hrv = entry.sleep.hrv
    bullets.push({ text: `HRV ${hrv}ms — ${hrv >= hrvBaseline ? 'above baseline' : 'below baseline'}`, ok: hrv >= hrvBaseline })
  }

  if (entry.sleep.duration_min != null) {
    if (entry.context.is_sick) {
      bullets.push({ text: 'Sleep — not scored (sick day)', ok: true })
    } else {
      const nap = entry.sleep.nap_minutes ?? 0
      const effectiveDur = entry.sleep.duration_min + nap
      const h = Math.floor(effectiveDur / 60)
      const m = effectiveDur % 60
      const napSuffix = nap > 0 ? ` (incl. ${nap}m nap)` : ''

      let verdict: string
      let ok: boolean
      if (effectiveDur >= 450 && effectiveDur <= 510) {
        verdict = 'on target'
        ok = true
      } else if (effectiveDur < 450) {
        verdict = 'below target'
        ok = false
      } else {
        // Mirrors the forgivenessFloor logic in outcomeScore() (lib/scores.ts):
        // overage beyond 570min floors at 570 — no amount of debt reaches the
        // full/optimal band once raw sleep is that far over. No debt → no
        // forgiveness possible, so skip straight to 'over target'.
        const forgivenessFloor = effectiveDur > 570 ? 570 : 510
        const adjustedDur = sleepDebtMinutes > 0
          ? Math.min(570, Math.max(forgivenessFloor, effectiveDur - sleepDebtMinutes))
          : effectiveDur
        const forgiven = adjustedDur <= 510
        verdict = forgiven ? "on target (offsetting this week's deficit)" : 'over target'
        ok = forgiven
      }
      bullets.push({ text: `Sleep ${h}h ${m}m — ${verdict}${napSuffix}`, ok })
    }
  }

  if (entry.sleep.rested != null) {
    bullets.push({ text: `Rested ${entry.sleep.rested}/5`, ok: entry.sleep.rested >= 4 })
  }

  return bullets
}

function ScoreCard({ label, score, bullets }: { label: string; score: number; bullets?: { text: string; ok: boolean }[] }) {
  const color = scoreColor(score)
  const word  = scoreLabel(score)
  return (
    <div
      style={{
        flex: 1,
        padding: '14px 10px 12px',
        background: 'var(--color-surface)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: 'var(--shadow-card)',
      }}
    >
      <div style={{ fontSize: 'var(--fs-display)', fontWeight: 'var(--fw-bold)', color: score >= 80 ? 'var(--color-status-optimal)' : score >= 65 ? 'var(--color-status-good)' : 'var(--color-status-moderate)', lineHeight: 1, textAlign: 'center' }}>
        {score}
      </div>
      <div style={{ fontSize: 13, fontWeight: 500, color, marginTop: 4, textAlign: 'center' }}>{word}</div>
      <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginTop: 4, textAlign: 'center' }}>
        {label}
      </div>
      {bullets && bullets.length > 0 && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--color-border-subtle)', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {bullets.map((b, i) => (
            <div key={i} style={{ fontSize: 10, lineHeight: 1.4, color: b.ok ? 'var(--color-text-secondary)' : 'var(--color-text-muted)', display: 'flex', gap: 4 }}>
              <span style={{ flexShrink: 0 }}>{b.ok ? '✓' : '✗'}</span>
              <span style={{ minWidth: 0 }}>{b.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function TrainingLoadCard({ status, colour, acute, chronic, ratio, daysOfData }: {
  status: string
  colour: string
  acute: number | null
  chronic: number | null
  ratio: number | null
  daysOfData: number
}) {
  const isBaseline = status === 'Establishing baseline'
  return (
    <div style={{
      flex: 1,
      textAlign: 'center',
      padding: '14px 8px 12px',
      background: 'var(--color-surface)',
      borderRadius: 'var(--radius-lg)',
      boxShadow: 'var(--shadow-card)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
        <div style={{ width: 10, height: 10, borderRadius: '50%', background: colour }} />
      </div>
      <div style={{ fontSize: 10, fontWeight: 600, color: colour, lineHeight: 1.3 }}>{status}</div>
      <div style={{ fontSize: 9, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-dim)', marginTop: 3 }}>
        Training Load
      </div>
      <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--color-border)', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {isBaseline ? (
          <div style={{ fontSize: 10, lineHeight: 1.4, color: 'var(--color-text-dim)' }}>
            Building baseline — check back in {Math.max(0, 28 - daysOfData)} days
          </div>
        ) : (
          <>
            <div style={{ fontSize: 10, lineHeight: 1.4, color: 'var(--color-text-secondary)' }}>· Acute (7d): {acute} TSU</div>
            <div style={{ fontSize: 10, lineHeight: 1.4, color: 'var(--color-text-secondary)' }}>· Chronic (28d): {chronic} TSU</div>
            <div style={{ fontSize: 10, lineHeight: 1.4, color: 'var(--color-text-secondary)' }}>· Ratio: {ratio?.toFixed(2) ?? '—'}</div>
          </>
        )}
      </div>
    </div>
  )
}

// ─── Dashboard chart helpers (copied from DashboardTab) ──────────

function chartDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })
}

function durationToH(min: number | null): number | null {
  if (min == null) return null
  return Math.round((min / 60) * 10) / 10
}


function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        padding: 'var(--space-md)',
        background: 'var(--color-surface)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: 'var(--shadow-card)',
      }}
    >
      <div
        style={{
          fontSize: 18,
          fontWeight: 700,
          color: 'var(--color-text-primary)',
          marginBottom: 'var(--space-sm)',
        }}
      >
        {title}
      </div>
      {children}
    </div>
  )
}

// ─── Inline SVG chart helpers ──────────────────────────────────────

const SVG_VW = 300
const SVG_PAD_L = 32
const SVG_PAD_R = 4
const SVG_PAD_T = 8
const SVG_PAD_B = 18
const svgCW = SVG_VW - SVG_PAD_L - SVG_PAD_R

interface Bar2TData { date: string; value: number | null }
function BarChart2T({ data, target, targetLabel }: { data: Bar2TData[]; target: number; targetLabel: string }) {
  const VH = 120
  const ch = VH - SVG_PAD_T - SVG_PAD_B
  const nonNull = data.map(d => d.value).filter(v => v != null) as number[]
  if (nonNull.length === 0) {
    return (
      <div style={{ height: VH, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>No data yet</span>
      </div>
    )
  }
  const maxV = Math.max(...nonNull, target * 1.25)
  const yOf  = (v: number) => SVG_PAD_T + ch * (1 - v / maxV)
  const barTotal = svgCW / data.length
  const barW  = Math.max(barTotal - 1.5, 2)
  const gap   = barTotal - barW
  const yVals = [0, target, Math.round(maxV)]
  return (
    <svg width="100%" viewBox={`0 0 ${SVG_VW} ${VH}`} style={{ display: 'block', overflow: 'visible' }}>
      {/* Baseline rule at y=0 */}
      <line x1={SVG_PAD_L} x2={SVG_PAD_L + svgCW} y1={yOf(0)} y2={yOf(0)}
        stroke="var(--color-border-subtle)" strokeWidth="1" />
      {/* Target dashed line */}
      <line x1={SVG_PAD_L} x2={SVG_PAD_L + svgCW} y1={yOf(target)} y2={yOf(target)}
        stroke="var(--color-amber)" strokeOpacity="0.6" strokeWidth="1" strokeDasharray="4 4" />
      {/* Bars */}
      {data.map((d, i) => {
        if (d.value == null) return null
        const x = SVG_PAD_L + i * barTotal + gap / 2
        const val = d.value
        const bottomY = yOf(0)
        if (val >= target) {
          const navyH = Math.max(bottomY - yOf(target), 0)
          const amberH = Math.max(yOf(target) - yOf(val), 0)
          return (
            <g key={i}>
              <rect x={x} y={yOf(target)} width={barW} height={navyH} fill="var(--color-navy)" rx="4" />
              <rect x={x} y={yOf(val)} width={barW} height={amberH} fill="var(--color-amber)" rx="4" />
            </g>
          )
        }
        const navyH = Math.max(bottomY - yOf(val), 0)
        return <rect key={i} x={x} y={yOf(val)} width={barW} height={navyH} fill="var(--color-navy)" rx="4" />
      })}
      {/* X-axis */}
      <text x={SVG_PAD_L} y={VH - 3} textAnchor="middle" fontSize="12" fill="var(--color-text-muted)">1</text>
      <text x={SVG_PAD_L + svgCW} y={VH - 3} textAnchor="middle" fontSize="12" fill="var(--color-text-muted)">30</text>
      {/* Y-axis */}
      {yVals.map(v => (
        <text key={v} x={SVG_PAD_L - 4} y={yOf(v) + 4} textAnchor="end" fontSize="12" fill="var(--color-text-muted)">{v}</text>
      ))}
    </svg>
  )
}

// ─── History helpers (copied from HistoryTab) ─────────────────────

function historyFormatDate(dateStr: string, today: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  const isThisYear = dateStr.slice(0, 4) === today.slice(0, 4)
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month:   'short',
    day:     'numeric',
    ...(isThisYear ? {} : { year: 'numeric' }),
  })
}

function activityEmoji(type: string): string {
  switch (type.toLowerCase()) {
    case 'run': case 'running': case 'outdoor run': case 'indoor run':
      return '🏃'
    case 'walk': case 'outdoor walk': case 'indoor walk':
      return '🚶'
    case 'cycling': case 'outdoor cycling': case 'indoor cycling':
      return '🚴'
    case 'swim': case 'swimming': case 'pool swimming': case 'open water swimming':
      return '🏊'
    case 'strength': case 'egym': case 'strength training': case 'functional strength training':
      return '🏋️'
    case 'rowing':    return '🚣'
    case 'elliptical': return '〇'
    case 'yoga': case 'pilates': return '🧘'
    case 'hiking':    return '🥾'
    case 'hiit':      return '⚡'
    default:          return '🏅'
  }
}

function durationStr(min: number | null): string {
  if (min == null) return '?'
  const h = Math.floor(min / 60)
  const m = min % 60
  return h > 0 ? `${h}h${m > 0 ? `${m}m` : ''}` : `${m}m`
}

function scoreDisplayColor(score: number | null): string {
  if (score == null) return 'var(--color-text-muted)'
  if (score >= 80)   return 'var(--color-status-optimal)'
  if (score >= 65)   return 'var(--color-status-moderate)'
  return 'var(--color-status-low)'
}

function zoneDisplayColor(ratio: number | null): string {
  if (ratio == null) return '#FFFFFF'
  if (ratio > 1.5)   return 'var(--color-status-low)'
  if (ratio >= 1.3)  return 'var(--color-amber)'
  if (ratio >= 0.8)  return 'var(--color-status-optimal)'
  if (ratio >= 0.6)  return '#6DBF8A'
  return 'var(--color-amber)'
}

function ScorePill({ score, label }: { score: number; label: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 48 }}>
      <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>
        {label}
      </span>
      <span style={{ fontSize: 24, fontWeight: 700, color: scoreDisplayColor(score), lineHeight: 1.2 }}>
        {score}
      </span>
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <span style={{ minWidth: 100, fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', paddingTop: 1, flexShrink: 0 }}>
        {label}
      </span>
      <span style={{ fontSize: 16, color: 'var(--color-text-primary)', lineHeight: 1.4 }}>{value}</span>
    </div>
  )
}

function EntryDetail({ entry }: { entry: DailyEntry }) {
  const s   = entry.sleep
  const t   = entry.training
  const n   = entry.nutrition
  const sup = entry.supplements
  const c   = entry.context

  const sleepParts = [
    s.duration_min != null ? durationStr(s.duration_min) : null,
    s.hrv    != null ? `HRV ${s.hrv}ms`        : null,
    s.rhr    != null ? `RHR ${s.rhr}bpm`       : null,
    s.rested != null ? `Rested ${s.rested}/5`  : null,
    s.bedtime        ? `Bed ${s.bedtime}`       : null,
  ].filter(Boolean).join(' · ')

  const trainParts = t.sessions.length > 0
    ? t.sessions.map(sess =>
        `${activityEmoji(sess.activity_type)} ${sess.activity_type} ${sess.duration_min}min${sess.zone3_plus_minutes != null ? ` z3+:${sess.zone3_plus_minutes}m` : ''}`
      ).join('  ')
    : null

  const nutParts = [
    n.total_protein  != null ? `Protein ${Math.round(n.total_protein)}g`   : null,
    n.total_fiber    != null ? `Fiber ${Math.round(n.total_fiber)}g`       : null,
    n.total_fat      != null ? `Fat ${Math.round(n.total_fat)}g`           : null,
    n.total_carbs    != null ? `Carbs ${Math.round(n.total_carbs)}g`       : null,
    n.total_calories != null ? `${Math.round(n.total_calories)}kcal`       : null,
  ].filter(Boolean).join(' · ')

  const supParts = [
    sup.morning_stack_taken ? 'AM ✓'   : null,
    sup.evening_stack_taken ? 'PM ✓'   : null,
    sup.progesterone_taken  ? 'Prog ✓' : null,
    sup.estradiol_am_taken ? 'E2 ✓' : null,
    sup.testosterone_taken  ? 'T ✓'    : null,
  ].filter(Boolean).join(' · ')

  const ctxParts = [
    (c as unknown as Record<string,unknown>).cycle_day != null
      ? `Day ${(c as unknown as Record<string,unknown>).cycle_day}`
      : null,
    c.symptoms.length > 0 ? c.symptoms.join(', ') : null,
    c.travelling           ? 'Travelling'          : null,
  ].filter(Boolean).join(' · ')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 'var(--space-md) var(--space-lg)', background: 'var(--color-surface)', borderTop: '1px solid var(--color-border-subtle)' }}>
      <DetailRow label="Sleep"    value={sleepParts || null} />
      <DetailRow label="Training" value={trainParts || (t.cycled_today ? '🚴 Cycled' : 'Rest day')} />
      <DetailRow label="Nutrition"    value={nutParts || null} />
      {supParts && <DetailRow label="Supplements" value={supParts} />}
      {ctxParts && <DetailRow label="Context"     value={ctxParts} />}
      {c.notes   && <DetailRow label="Notes"      value={`"${c.notes}"`} />}
    </div>
  )
}

function HistoryRow({ entry, onSelectDate }: { entry: DailyEntry; onSelectDate: (date: string) => void }) {
  const { periods } = useTimeZone()
  const [expanded, setExpanded] = useState(false)

  const bScore = behaviorScore(entry)
  const oScore = outcomeScore(entry)
  const hasSleep = entry.sleep.hrv != null || entry.sleep.duration_min != null

  const sessionIcons = entry.training.sessions.map(s => activityEmoji(s.activity_type))
  if (entry.training.cycled_today && !sessionIcons.includes('🚴')) sessionIcons.push('🚴')

  return (
    <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        style={{ display: 'flex', alignItems: 'center', width: '100%', minHeight: 72, padding: 'var(--space-md) var(--space-lg)', background: 'none', border: 'none', cursor: 'pointer', gap: 12, textAlign: 'left' }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)', lineHeight: 1.2 }}>
            {historyFormatDate(entry.date, localDate(periods))}
          </div>
          {sessionIcons.length > 0 && (
            <div style={{ fontSize: 16, marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
              {sessionIcons.slice(0, 4).map((e, i) => <span key={i}>{e}</span>)}
              {sessionIcons.length > 4 && (
                <span
                  style={{
                    fontSize: 11,
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-full)',
                    background: 'var(--color-border-subtle)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  +{sessionIcons.length - 4}
                </span>
              )}
            </div>
          )}
        </div>
        {hasSleep ? (
          <div style={{ display: 'flex', gap: 16, flexShrink: 0 }}>
            <ScorePill score={bScore} label="BEHAV" />
            <ScorePill score={oScore} label="OUTC"  />
          </div>
        ) : (
          <span style={{ fontSize: 14, color: 'var(--color-text-muted)', flexShrink: 0 }}>No sleep logged</span>
        )}
        {!expanded && (
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}>
            <path d="M5 7l4 4 4-4" stroke="var(--color-text-muted)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
      {expanded && <EntryDetail entry={entry} />}
      {expanded && (
        <div style={{ padding: 'var(--space-sm) var(--space-lg)', background: 'var(--color-surface)', display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--color-border-subtle)' }}>
          <button
            type="button"
            onClick={() => onSelectDate(entry.date)}
            style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-amber)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'none', padding: 0 }}
          >
            Edit this day →
          </button>
        </div>
      )}
    </div>
  )
}

// ─── Entries / Goals API fetch helpers ─────────────────────────────
// daily_entries + training_sessions (via app/api/entries/*) and
// daily_entries + biomarker_readings + health_appointments (via
// app/api/goals) now go through server routes (service-role client)
// instead of a direct browser Supabase call. RLS fix, session 2 — see
// BODYCIPHER.md.
async function fetchEntry(date: string): Promise<DailyEntry> {
  const res = await fetch(`/api/entries?date=${encodeURIComponent(date)}`, { cache: 'no-store' })
  if (res.status === 401) reportSignedOut()
  if (!res.ok) throw new Error(`Failed to load entry: ${res.status}`)
  return res.json()
}

async function fetchRecentEntries(days: number): Promise<DailyEntry[]> {
  const res = await fetch(`/api/entries?days=${days}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load recent entries: ${res.status}`)
  return res.json()
}

async function fetchAllEntries(): Promise<DailyEntry[]> {
  const res = await fetch('/api/entries?all=true', { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load all entries: ${res.status}`)
  return res.json()
}

async function postEntry(entry: DailyEntry): Promise<void> {
  const res = await fetch('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
    cache: 'no-store',
  })
  if (res.status === 401) reportSignedOut()
  if (!res.ok) throw new Error(`Failed to save entry: ${res.status}`)
}

async function fetchSleepLogged(date: string): Promise<boolean> {
  const res = await fetch(`/api/entries/sleep-logged?date=${encodeURIComponent(date)}`, { cache: 'no-store' })
  if (!res.ok) return false
  const { logged } = await res.json() as { logged: boolean }
  return logged
}

async function fetchDeriveCycleDay(): Promise<number | null> {
  const res = await fetch('/api/entries/cycle-day', { cache: 'no-store' })
  if (!res.ok) return null
  const { cycleDay } = await res.json() as { cycleDay: number | null }
  return cycleDay
}

async function fetchGoalsData(): Promise<GoalsData> {
  const res = await fetch('/api/goals', { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load goals data: ${res.status}`)
  return res.json()
}

// biomarker_readings — /api/biomarkers. The server decides what "today" is.
async function fetchBiomarkers<T>(part: 'vo2-sparkline' | 'vo2-average' | 'body-composition'): Promise<T> {
  const res = await fetch(`/api/biomarkers?part=${part}`, { cache: 'no-store' })
  if (res.status === 401) reportSignedOut()
  if (!res.ok) throw new Error(`Failed to load ${part}: ${res.status}`)
  return res.json()
}
const fetchVo2Sparkline    = () => fetchBiomarkers<BiomarkerReading[]>('vo2-sparkline')
const fetchVo2Average      = () => fetchBiomarkers<number | null>('vo2-average')
const fetchBodyComposition = () => fetchBiomarkers<BodyCompositionData>('body-composition')

// The message is what the HbA1c form shows, whatever went wrong.
async function postBiomarkers(
  date: string,
  values: { vo2_max: number } | { ldl: number; hdl: number } | { hba1c: number } | { smm_kg: number }
): Promise<void> {
  const res = await fetch('/api/biomarkers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, values }),
    cache: 'no-store',
  }).catch(() => null)
  if (res?.status === 401) reportSignedOut()
  if (!res?.ok) throw new Error('Save failed')
}

// cgm_readings — read-only, service-role via /api/cgm. Optional `source`
// filters to that source (e.g. 'GlucosePhone', the HAE daily-average feed) —
// see BODYCIPHER.md.
async function fetchLatestCgmReading(source?: string): Promise<CgmReading | null> {
  const url = source ? `/api/cgm?source=${encodeURIComponent(source)}` : '/api/cgm'
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load CGM reading: ${res.status}`)
  return res.json()
}

// Wearing CGM toggle (Glucose Stability card) — persisted on user_profiles.wearing_cgm,
// not daily_entries (sensor wear is a ~14-day cycle, not a per-date thing). See
// BODYCIPHER.md DATA MODEL → user_profiles.
async function fetchWearingCgm(): Promise<boolean> {
  const res = await fetch('/api/user-profile', { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load user profile: ${res.status}`)
  const data = await res.json() as { wearing_cgm: boolean }
  return data.wearing_cgm
}

async function patchWearingCgm(wearingCgm: boolean): Promise<void> {
  const res = await fetch('/api/user-profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wearing_cgm: wearingCgm }),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Failed to save wearing CGM: ${res.status}`)
}

// Waking Glucose (Glucose Stability card) — the LibreView reading nearest to
// that date's daily_entries.wake_time, or null when there's no wake_time
// logged or nothing within the 120-minute match cap (see /api/cgm/waking,
// lib/db.ts → getNearestCgmReading). The card shows a "No CGM data" empty
// state in either null case — no manual-entry fallback (Sept 12, 2026,
// fasting-glucose-consolidation session).
async function fetchWakingCgmReading(date: string): Promise<CgmReading | null> {
  const res = await fetch(`/api/cgm/waking?date=${date}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load waking CGM reading: ${res.status}`)
  const data = await res.json() as { wakeTime: string | null; reading: CgmReading | null }
  return data.reading
}

// Low Events Today (Glucose Stability card) — real "today" (05:00
// local boundary), not the currently-navigated date. See
// /api/cgm/low-events-today, lib/db.ts → getLowEventsToday.
async function fetchLowEventsToday(): Promise<number> {
  const res = await fetch('/api/cgm/low-events-today', { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load low events today: ${res.status}`)
  const data = await res.json() as { count: number }
  return data.count
}

// Meal Spikes Today (Glucose Stability card) — count of today's (05:00
// local boundary) logged meals with peak_glucose_mmol > 7.5. Reuses the
// existing /api/nutrition/day?date= route rather than a new query.
async function fetchMealSpikesToday(today: string): Promise<number> {
  const res = await fetch(`/api/nutrition/day?date=${today}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load today's meals: ${res.status}`)
  const data = await res.json() as { meals: Array<{ peak_glucose_mmol: number | null }> }
  return data.meals.filter(m => m.peak_glucose_mmol != null && m.peak_glucose_mmol > 7.5).length
}

// health_appointments — RLS fix session 3. Goes through /api/health-appointments
// (service-role) rather than a direct browser Supabase call — see BODYCIPHER.md.
async function fetchHealthAppointments(): Promise<HealthAppointment[]> {
  const res = await fetch('/api/health-appointments', { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load health appointments: ${res.status}`)
  return res.json()
}

async function seedDefaultAppointments(): Promise<void> {
  const res = await fetch('/api/health-appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seed: true }),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Failed to seed appointments: ${res.status}`)
}

async function saveHealthAppointment(data: {
  id: string
  last_completed_date?: string | null
  next_due_date?: string | null
  notes?: string | null
}): Promise<void> {
  const res = await fetch('/api/health-appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Failed to save appointment: ${res.status}`)
}

// ─── Main app ─────────────────────────────────────────────────────
// The splash sits outside TimeZoneProvider, so it shows at once while the time
// zones load behind it; App only mounts when they're known.
export default function Page() {
  const [showSplash, setShowSplash] = useState(true)
  return (
    <>
      {showSplash && <SplashScreen onDismiss={() => setShowSplash(false)} />}
      <TimeZoneProvider>
        <App />
      </TimeZoneProvider>
    </>
  )
}

function App() {
  const { periods, refresh: refreshTimeZone, ask: askZone, dismissAsk, switchZone, undoZone } = useTimeZone()
  const todayStr = useCallback(() => localDate(periods), [periods])
  const [activeTab,     setActiveTab]     = useState<Tab>('today')
  const [currentDate,   setCurrentDate]   = useState(todayStr)
  const [entry,         setEntry]         = useState<DailyEntry>(() => emptyEntry(todayStr()))
  const [loading,       setLoading]       = useState(false)
  const [saving,        setSaving]        = useState(false)
  const [savedSection,  setSavedSection]  = useState<string | null>(null)
  const [cycleDay,      setCycleDay]      = useState<number | null>(null)
  const [showYesterday, setShowYesterday] = useState(false)
  const [skipYesterday, setSkipYesterday] = useState(false)
  // The local date the app last took to be today. Compared on focus to spot a
  // new day, or a time zone change, since then.
  const [knownToday,    setKnownToday]    = useState(todayStr)
  const knownTodayRef = useRef(knownToday)
  const loadedDateRef = useRef<string | null>(null)
  // Tracks the date the most recent loadDay() call was asked to load — lets a
  // slow, out-of-order response for an earlier navigation detect that a newer
  // one has since superseded it and bail out instead of overwriting fresher
  // state. See BODYCIPHER.md RLS fix session 2 bugfix note.
  const latestEntryDateRef = useRef<string | null>(null)

  // ── Unsaved edits ───────────────────────────────────────────────
  // The entry as last loaded or saved. What differs from it isn't saved yet.
  const savedEntryRef  = useRef<DailyEntry | null>(entry)
  const entryRef       = useRef(entry)
  const cycleEditedRef = useRef(false)
  // Forms open inside a section (meal logger, custom session): their contents
  // aren't in `entry`.
  const openDraftsRef  = useRef(new Set<string>())
  useEffect(() => { entryRef.current = entry }, [entry])
  const onDraftOpen = useCallback((name: string, open: boolean) => {
    if (open) openDraftsRef.current.add(name)
    else openDraftsRef.current.delete(name)
  }, [])
  // The date kept on screen, because of unsaved edits, when today moved on.
  const [heldDate,      setHeldDate]      = useState<string | null>(null)
  const [heldError,     setHeldError]     = useState(false)
  const [zoneSheetOpen, setZoneSheetOpen] = useState(false)
  const [totalsNotice,  setTotalsNotice]  = useState(false)

  // ── Score cards state (from DashboardTab) ───────────────────────
  const [todayScored,  setTodayScored]  = useState<TodayScored | null>(null)
  const [dashEntries,  setDashEntries]  = useState<DailyEntry[]>([])

  // ── GLP-1 injections state ────────────────────────────────────────
  const [glp1Injections, setGlp1Injections] = useState<Glp1Injection[]>([])

  // ── Goals data + VO2 state (from GoalsTab) ───────────────────────
  const seededAppointmentsRef = useRef(false)
  const [goalsData,            setGoalsData]            = useState<GoalsData | null>(null)
  const [greeting]                                       = useState(() => getGreeting(localParts(periods, new Date()).h))
  const [vo2RollingAvg,        setVo2RollingAvg]        = useState<number | null>(null)
  const [vo2Expanded,          setVo2Expanded]          = useState(false)
  const [vo2Sparkline,         setVo2Sparkline]         = useState<BiomarkerReading[]>([])
  const [vo2SparklineLoaded,   setVo2SparklineLoaded]   = useState(false)
  const [vo2ActiveIndex,       setVo2ActiveIndex]       = useState<number | null>(null)
  const [vo2EntryOpen,         setVo2EntryOpen]         = useState(false)
  const [vo2EntryValue,        setVo2EntryValue]        = useState('')
  const [vo2EntryDate,         setVo2EntryDate]         = useState('')
  const [vo2Saving,            setVo2Saving]            = useState(false)

  // ── Body Composition state ────────────────────────────────────────
  const [bodyCompExpanded,     setBodyCompExpanded]     = useState(false)
  const [bodyComp,             setBodyComp]             = useState<BodyCompositionData | null>(null)
  const [bodyCompLoaded,       setBodyCompLoaded]       = useState(false)
  const [chart1ActiveIndex,    setChart1ActiveIndex]    = useState<number | null>(null)
  const [chart2ActiveIndex,    setChart2ActiveIndex]    = useState<number | null>(null)
  const [muscleEditOpen,       setMuscleEditOpen]       = useState(false)
  const [muscleEditValue,      setMuscleEditValue]      = useState('')
  const [muscleEditDate,       setMuscleEditDate]       = useState('')
  const [muscleSaving,         setMuscleSaving]         = useState(false)
  const [muscleError,          setMuscleError]          = useState<string | null>(null)
  // Most recent plotted value per chart series, shown beside each legend entry
  // so the current figure is visible without tapping the chart.
  const lastOf = (vals: (number | null)[]) => vals.filter((v): v is number => v != null).pop() ?? null
  const latestFatMass = lastOf((bodyComp?.chart1 ?? []).map(d => d.fatMass))
  const latestSmm     = lastOf((bodyComp?.chart1 ?? []).map(d => d.smmKg))
  const latestWaistCm = lastOf((bodyComp?.chart2 ?? []).map(d => d.waistCm))

  // ── Cardio state (from GoalsTab) ─────────────────────────────────
  const [cardioExpanded,  setCardioExpanded]  = useState(false)

  // ── Glucose Stability state ───────────────────────────────────────
  const [glucoseExpanded,   setGlucoseExpanded]   = useState(false)
  const [cgmEnabled,        setCgmEnabled]        = useState(false)
  const [cgmEnabledLoaded,  setCgmEnabledLoaded]  = useState(false)
  const [cgmToggleError,    setCgmToggleError]    = useState<string | null>(null)
  const [dayAverageReading, setDayAverageReading] = useState<CgmReading | null>(null)
  const [wakingCgmReading,  setWakingCgmReading]  = useState<CgmReading | null>(null)
  const [mealSpikesToday,   setMealSpikesToday]   = useState<number | null>(null)
  const [lowEventsToday,    setLowEventsToday]    = useState<number | null>(null)
  const [hba1cEntryOpen,  setHba1cEntryOpen]  = useState(false)
  const [hba1cValueInput, setHba1cValueInput] = useState('')
  const [hba1cDateInput,  setHba1cDateInput]  = useState('')
  const [hba1cSaving,     setHba1cSaving]     = useState(false)
  const [hba1cError,      setHba1cError]      = useState<string | null>(null)
  const [cardioEntryOpen, setCardioEntryOpen] = useState(false)
  const [cardioLdlValue,  setCardioLdlValue]  = useState('')
  const [cardioHdlValue,  setCardioHdlValue]  = useState('')
  const [cardioEntryDate, setCardioEntryDate] = useState('')
  const [cardioSaving,    setCardioSaving]    = useState(false)

  // ── Health Calendar state (from GoalsTab) ─────────────────────────
  const [editingId,         setEditingId]         = useState<string | null>(null)
  const [editLastCompleted, setEditLastCompleted] = useState('')
  const [editNextDue,       setEditNextDue]       = useState('')
  const [editNotes,         setEditNotes]         = useState('')
  const [apptSaving,        setApptSaving]        = useState(false)

  // ── Dashboard + History state ──────────────────────────────────────
  const [dashTlExpanded,      setDashTlExpanded]      = useState(false)
  const [trainingLoadExpanded, setTrainingLoadExpanded] = useState(false)
  const [historyEntries,      setHistoryEntries]      = useState<DailyEntry[]>([])
  const [historyLoading,      setHistoryLoading]      = useState(true)
  const [historyError,        setHistoryError]        = useState<string | null>(null)
  // Keyed by YYYY-MM-DD — sourced from daily_nutrition_summary via /api/nutrition/chart.
  // Never derived from legacy daily_entries nutrition columns.
  const [nutritionSummaries,  setNutritionSummaries]  = useState<Record<string, { protein: number | null; fiber: number | null }>>({})

  // null = not yet determined (SSR / before mount). Checked client-side only.
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | null>(null)
  useEffect(() => {
    if ('Notification' in window) setNotifPerm(Notification.permission)
    // Here and not in the root layout: App only mounts when signed in.
    void renewSubscription()
  }, [])

  const isToday = currentDate === todayStr()

  // Load entry for the current date.
  // Shows the loading spinner only when switching to a date not yet loaded —
  // silent re-fetches (same date, on focus, on tab re-select) keep existing
  // session data visible until the fresh data arrives.
  const loadDay = useCallback(async (date: string) => {
    latestEntryDateRef.current = date
    const isNewDate = loadedDateRef.current !== date
    if (isNewDate) { setLoading(true); setHeldDate(null) }
    try {
      const data = await fetchEntry(date)
      // A newer loadDay() call has since been made (rapid date-picker
      // navigation) — this response is stale, discard it rather than
      // overwrite state a later request already set.
      if (latestEntryDateRef.current !== date) return
      // A stored cycle_day always wins. Only auto-derive (yesterday + 1) for
      // today when nothing is stored yet — the old `notes === ''` proxy for
      // "not stored" discarded a saved Day 1 reset on reload.
      const cd = (data.context as unknown as Record<string, unknown>).cycle_day
      if (isNewDate) cycleEditedRef.current = false
      if (cycleEditedRef.current) {
        // Edited and not saved yet: keep it.
      } else if (typeof cd === 'number') {
        setCycleDay(cd)
      } else if (date === todayStr()) {
        const derived = await fetchDeriveCycleDay()
        if (latestEntryDateRef.current !== date) return
        if (derived != null && !cycleEditedRef.current) setCycleDay(derived)
      }
      loadedDateRef.current = date
      // The same date again: sections edited but not saved stay as they are.
      const saved = isNewDate ? null : savedEntryRef.current
      savedEntryRef.current = data
      setEntry(prev => keepUnsavedEdits(saved, prev, data))
    } catch (e) {
      console.error('Failed to load entry:', e)
    } finally {
      if (isNewDate) setLoading(false)
    }
  }, [todayStr])

  useEffect(() => {
    loadDay(currentDate)
  }, [currentDate, loadDay])

  // When the browser tab / app regains focus: re-read the time zones first,
  // then move to the new today if the app was showing today and the local date
  // has changed. A date Julie navigated to is left alone.
  // Becoming visible also re-fetches the entry silently (no spinner). A plain
  // window focus doesn't. Also run after a time zone switch or undo.
  // Unsaved edits are never dropped: the app then stays on their date and says
  // so (heldDate), instead of moving to the new today.
  const hasUnsaved = useCallback(() =>
    cycleEditedRef.current || openDraftsRef.current.size > 0
      || hasUnsavedEdits(savedEntryRef.current, entryRef.current), [])

  const checkToday = useCallback(async (reload: boolean) => {
    const zones = await refreshTimeZone()
    if (zones === null) return   // signed out: leave everything as it is
    const today = localDate(zones)
    const before = knownTodayRef.current
    const shown = latestEntryDateRef.current   // the date on screen
    if (today !== before) {
      knownTodayRef.current = today
      setKnownToday(today)
      if (shown === before) {
        if (hasUnsaved()) { setHeldError(false); setHeldDate(before) }
        else setCurrentDate(d => (d === before ? today : d))
        return   // the date change loads the new day
      }
    }
    if (reload && shown) loadDay(shown)
  }, [loadDay, refreshTimeZone, hasUnsaved])

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void checkToday(true) }
    const onWindowFocus = () => void checkToday(false)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onWindowFocus)
    window.addEventListener(SIGNED_IN_EVENT, onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onWindowFocus)
      window.removeEventListener(SIGNED_IN_EVENT, onVisible)
    }
  }, [checkToday])

  // Runs a switch or undo, then the same check as on focus. The check also runs
  // after an error, because the change may have been made all the same.
  const changeTimeZone = async (change: () => Promise<ZoneChange>) => {
    try {
      const { recomputeFailed } = await change()
      setTotalsNotice(recomputeFailed)
    } finally {
      await checkToday(false)
    }
  }

  // Check if yesterday's sleep needs completing
  useEffect(() => {
    if (skipYesterday) return
    const yesterday = addDays(todayStr(), -1)
    fetchSleepLogged(yesterday).then((logged) => {
      setShowYesterday(!logged)
    })
  }, [skipYesterday, savedSection, todayStr, knownToday])

  // Load recent entries + scores for Today tab score cards (from DashboardTab)
  useEffect(() => {
    // Rapid date-picker navigation can fire this effect faster than the
    // in-flight requests resolve, and responses can land out of order. The
    // `cancelled` flag (set by the cleanup below when currentDate changes
    // again before this resolves) stops a stale response for a previous
    // date from overwriting todayScored/dashEntries with the wrong date's
    // data — this is what was showing inconsistent Behavior Score values
    // for the same date across successive loads. See BODYCIPHER.md RLS fix
    // session 2 bugfix note.
    let cancelled = false
    Promise.all([
      fetchRecentEntries(30),
      fetch(`/api/scores?date=${currentDate}`, { cache: 'no-store' }).then(r => r.json() as Promise<TodayScored>),
      fetch('/api/nutrition/chart?days=31', { cache: 'no-store' }).then(r => r.json() as Promise<Array<{ date: string; protein: number | null; fiber: number | null }>>),
    ])
      .then(([recent, scored, nutRows]) => {
        if (cancelled) return
        setDashEntries(recent)
        setTodayScored(scored)
        // Build a map keyed by plain YYYY-MM-DD string — no new Date() conversion so
        // there is no timezone shift on the most-recent entries.
        const nutMap: Record<string, { protein: number | null; fiber: number | null }> = {}
        for (const row of nutRows) {
          nutMap[row.date.slice(0, 10)] = { protein: row.protein, fiber: row.fiber }
        }
        setNutritionSummaries(nutMap)
      })
      .catch(e => { if (!cancelled) console.error(e) })
    return () => { cancelled = true }
  }, [currentDate, periods])

  // Load goals data for long-term goals + health calendar (from GoalsTab)
  useEffect(() => {
    fetchVo2Average().then(setVo2RollingAvg).catch(console.error)
    fetchGoalsData()
      .then(async d => {
        if (d.appointments.length === 0 && !seededAppointmentsRef.current) {
          seededAppointmentsRef.current = true
          try {
            await seedDefaultAppointments()
            const fresh = await fetchHealthAppointments()
            d = { ...d, appointments: fresh }
          } catch (e) {
            console.error('Seed/fetch appointments error:', JSON.stringify(e))
          }
        }
        setGoalsData(d)
      })
      .catch(e => console.error('Goals data load error:', e))
  }, [todayStr, knownToday])

  // Glucose rows that always show the real today: reloaded on a new local day.
  useEffect(() => {
    fetchLatestCgmReading('GlucosePhone').then(setDayAverageReading).catch(e => console.error('CGM reading load error:', e))
    fetchMealSpikesToday(todayStr()).then(setMealSpikesToday).catch(e => console.error('Meal spikes load error:', e))
    fetchLowEventsToday().then(setLowEventsToday).catch(e => console.error('Low events load error:', e))
  }, [todayStr, knownToday])

  // Wearing CGM toggle (Glucose Stability card) — persisted on
  // user_profiles.wearing_cgm. Loaded once on mount; cgmEnabledLoaded gates
  // the toggle UI so it doesn't flash the wrong default before the real
  // value arrives. See fetchWearingCgm/patchWearingCgm above.
  useEffect(() => {
    fetchWearingCgm()
      .then(value => setCgmEnabled(value))
      .catch(e => console.error('Wearing CGM load error:', e))
      .finally(() => setCgmEnabledLoaded(true))
  }, [])

  const handleToggleWearingCgm = useCallback(async (checked: boolean) => {
    const previous = cgmEnabled
    setCgmEnabled(checked)
    setCgmToggleError(null)
    try {
      await patchWearingCgm(checked)
    } catch (e) {
      console.error('Wearing CGM save error:', e)
      setCgmEnabled(previous)
      setCgmToggleError('Could not save — try again')
    }
  }, [cgmEnabled])

  // Waking Glucose (Glucose Stability card) — date-navigated, unlike Day
  // Average/Low Events Today. Respects the Wearing CGM toggle: when off,
  // skip the lookup entirely and let the row fall back to its "No CGM data"
  // empty state, same as the toggle already gates the other CGM-sourced rows.
  useEffect(() => {
    if (!cgmEnabled) {
      setWakingCgmReading(null)
      return
    }
    let cancelled = false
    fetchWakingCgmReading(currentDate)
      .then(reading => { if (!cancelled) setWakingCgmReading(reading) })
      .catch(e => {
        console.error('Waking CGM reading load error:', e)
        if (!cancelled) setWakingCgmReading(null)
      })
    return () => { cancelled = true }
  }, [currentDate, cgmEnabled])

  // Load all entries for History section in Dashboard tab (from HistoryTab)
  useEffect(() => {
    fetchAllEntries()
      .then(setHistoryEntries)
      .catch(e => setHistoryError(e instanceof Error ? e.message : 'Failed to load history'))
      .finally(() => setHistoryLoading(false))
  }, [])

  // Load GLP-1 injections — not date-navigable, always reflects "today"
  // regardless of which day is selected on the Today tab.
  // Goes through /api/glp1 (service-role) rather than a direct browser
  // Supabase call — see BODYCIPHER.md RLS section.
  const loadGlp1 = useCallback(() => {
    fetch('/api/glp1', { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error(`GLP-1 load failed: ${r.status}`); return r.json() })
      .then(setGlp1Injections)
      .catch(e => console.error('GLP-1 load error:', JSON.stringify(e)))
  }, [])
  useEffect(() => { loadGlp1() }, [loadGlp1])

  const handleLogGlp1 = async (params: { date: string; dose_mg?: number }) => {
    const res = await fetch('/api/glp1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`GLP-1 log failed: ${res.status}`)
    await loadGlp1()
  }

  // Save a section of the entry — always merges cycleDay into context JSONB
  const save = async (sectionName: string) => {
    setSaving(true)
    try {
      // If the new day failed to load, `entry` is still the previous one.
      if (entry.date !== currentDate) throw new Error(`entry for ${currentDate} is not loaded`)
      const entryToSave: DailyEntry = {
        ...entry,
        context: {
          ...entry.context,
          // Persist cycle day alongside other context fields
          ...( cycleDay != null ? { cycle_day: cycleDay } as Record<string, unknown> : {} ),
        } as DailyEntry['context'],
      }
      await postEntry(entryToSave)
      savedEntryRef.current = entry
      cycleEditedRef.current = false
      // Recompute scores server-side (reads daily_nutrition_summary via service-role).
      fetch('/api/scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: entryToSave.date }),
        cache: 'no-store',
      }).catch(console.error)
      setSavedSection(sectionName)
      setTimeout(() => setSavedSection(null), 2000)
    } catch (e) {
      console.error('Failed to save:', e instanceof Error ? e.message : JSON.stringify(e))
      throw e
    } finally {
      setSaving(false)
    }
  }

  // From the notice about unsaved edits: save them on their date, then move on.
  const saveAndGoToToday = async () => {
    setHeldError(false)
    try {
      await save('held')
      setCurrentDate(todayStr())
    } catch {
      setHeldError(true)
    }
  }

  const update = (patch: Partial<DailyEntry>) => {
    setEntry((prev) => ({ ...prev, ...patch }))
  }

  // ── Today tab — score card derived values (from DashboardTab) ───
  const scoreAllEntries = (() => {
    const without = dashEntries.filter(e => e.date !== currentDate)
    return [entry, ...without].sort((a, b) => (a.date < b.date ? 1 : -1))
  })()
  const todayBehavior = todayScored?.behavior_score ?? 0
  const todayOutcome  = todayScored?.outcome_score  ?? 0
  // Personal HRV baseline (rolling 28-day median, fallback 45) — computed once,
  // reused by the Outcome Score bullet and the HRV chart's dashed baseline line.
  const hrvBaseline   = hrvBaselineFromEntries(dashEntries)
  // Personal bedtime target (rolling 30-day circular average, fallback 21:45) —
  // reused by the Behavior Score bullet, matching the server-computed score.
  const bedtimeTarget = bedtimeTargetFromEntries(dashEntries)
  // 7-day trailing sleep debt (as of currentDate) — reused by the Outcome
  // Score bullet's forgiveness check, matching the server-computed score.
  const sleepDebt = sleepDebtFromEntries(dashEntries, currentDate)
  const scoreTlResult = computeTrainingLoad(scoreAllEntries)

  // ── Today tab — long-term goals derived values (from GoalsTab) ───
  const goalsLatestBiomarker = (marker: string) =>
    goalsData?.biomarkers.find(b => b.marker === marker) ?? null
  const vo2Max     = goalsLatestBiomarker('vo2_max')
  const ldl        = goalsLatestBiomarker('ldl')
  const hdl        = goalsLatestBiomarker('hdl')
  const hba1c      = goalsLatestBiomarker('hba1c')

  // Body Composition v3 card sources its own data via fetchBodyComposition()
  // (bodyComp state, loaded in handleBodyCompToggle below) rather than
  // goalsData.biomarkers — see lib/db.ts.

  // ── VO2 Max card handlers (from GoalsTab) ─────────────────────────
  async function handleVo2Toggle() {
    if (vo2Expanded) {
      setVo2Expanded(false)
      setVo2EntryOpen(false)
      setVo2ActiveIndex(null)
      return
    }
    setVo2Expanded(true)
    if (!vo2SparklineLoaded) {
      try {
        const sparkline = await fetchVo2Sparkline()
        setVo2Sparkline(sparkline)
        setVo2SparklineLoaded(true)
      } catch (e) {
        console.error('VO2 sparkline load error:', e)
      }
    }
  }

  function openVo2Entry(e: React.MouseEvent) {
    e.stopPropagation()
    setVo2EntryValue(vo2Max ? String(vo2Max.value) : '')
    setVo2EntryDate(todayStr())
    setVo2EntryOpen(true)
  }

  async function handleSaveVo2(e: React.MouseEvent) {
    e.stopPropagation()
    const val = parseFloat(vo2EntryValue)
    if (isNaN(val)) return
    setVo2Saving(true)
    try {
      await postBiomarkers(vo2EntryDate, { vo2_max: val })
      const [fresh, sparkline] = await Promise.all([
        fetchGoalsData(),
        fetchVo2Sparkline(),
      ])
      setGoalsData(fresh)
      setVo2Sparkline(sparkline)
      setVo2SparklineLoaded(true)
      setVo2ActiveIndex(null)
      setVo2EntryOpen(false)
    } catch (err) {
      console.error('Save VO2 reading error:', err)
    } finally {
      setVo2Saving(false)
    }
  }

  // ── Body Composition card handlers ────────────────────────────────
  async function handleBodyCompToggle() {
    if (bodyCompExpanded) {
      setBodyCompExpanded(false)
      setChart1ActiveIndex(null)
      setChart2ActiveIndex(null)
      setMuscleEditOpen(false)
      return
    }
    setBodyCompExpanded(true)
    if (!bodyCompLoaded) {
      try {
        const data = await fetchBodyComposition()
        setBodyComp(data)
        setBodyCompLoaded(true)
      } catch (e) {
        console.error('Body composition load error:', e)
      }
    }
  }

  function openMuscleEntry(e: React.MouseEvent) {
    e.stopPropagation()
    setMuscleEditValue(bodyComp?.latestMuscle ? String(bodyComp.latestMuscle.value) : '')
    setMuscleEditDate(todayStr())
    setMuscleError(null)
    setMuscleEditOpen(v => !v)
  }

  async function handleSaveMuscle() {
    const val = parseFloat(muscleEditValue)
    if (isNaN(val)) return
    const d = muscleEditDate || todayStr()
    setMuscleSaving(true)
    setMuscleError(null)
    try {
      await postBiomarkers(d, { smm_kg: val })
      const fresh = await fetchBodyComposition()
      setBodyComp(fresh)
      setMuscleEditOpen(false)
      setMuscleEditValue('')
      setMuscleEditDate('')
    } catch {
      setMuscleError('Save failed')
    } finally {
      setMuscleSaving(false)
    }
  }

  // ── Cardiovascular card handlers (from GoalsTab) ──────────────────
  function handleCardioToggle() {
    setCardioExpanded(prev => {
      if (prev) setCardioEntryOpen(false)
      return !prev
    })
  }

  function openCardioEntry(e: React.MouseEvent) {
    e.stopPropagation()
    setCardioLdlValue(ldl ? String(ldl.value) : '')
    setCardioHdlValue(hdl ? String(hdl.value) : '')
    setCardioEntryDate(todayStr())
    setCardioEntryOpen(true)
    setCardioExpanded(true)
  }

  async function handleSaveCardio(e: React.MouseEvent) {
    e.stopPropagation()
    const ldlN = parseFloat(cardioLdlValue)
    const hdlN = parseFloat(cardioHdlValue)
    if (isNaN(ldlN) || isNaN(hdlN) || !cardioEntryDate) return
    setCardioSaving(true)
    try {
      await postBiomarkers(cardioEntryDate, { ldl: ldlN, hdl: hdlN })
      const fresh = await fetchGoalsData()
      setGoalsData(fresh)
      setCardioEntryOpen(false)
    } catch (err) {
      console.error('Save cardio reading error:', err)
    } finally {
      setCardioSaving(false)
    }
  }

  // ── HbA1c save handler ───────────────────────────────────────────
  async function saveHba1c() {
    const val = parseFloat(hba1cValueInput)
    if (!Number.isFinite(val) || val <= 0) return
    const date = hba1cDateInput || todayStr()
    setHba1cSaving(true)
    setHba1cError(null)
    try {
      await postBiomarkers(date, { hba1c: val })
      setHba1cEntryOpen(false)
      setHba1cValueInput('')
      setHba1cDateInput('')
      const fresh = await fetchGoalsData()
      setGoalsData(fresh)
    } catch (e) {
      setHba1cError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setHba1cSaving(false)
    }
  }

  // ── Health Calendar derived values (from GoalsTab) ───────────────
  const fourMonthsOut = new Date(todayStr() + 'T00:00:00')
  fourMonthsOut.setMonth(fourMonthsOut.getMonth() + 4)

  const allAppts = [...(goalsData?.appointments ?? [])]
    .filter(a => a.category !== 'vaccination')
    .sort((a, b) => {
      if (!a.next_due_date && !b.next_due_date) return 0
      if (!a.next_due_date) return 1
      if (!b.next_due_date) return -1
      return a.next_due_date < b.next_due_date ? -1 : 1
    })

  const vaccList = [...(goalsData?.appointments ?? [])]
    .filter(a => a.category === 'vaccination')

  function isApptDimmed(appt: HealthAppointment): boolean {
    if ((appt.interval_months ?? 0) <= 6) return false
    if (!appt.last_completed_date) return false
    if (!appt.next_due_date) return true
    return new Date(appt.next_due_date + 'T00:00:00') > fourMonthsOut
  }

  // ── Health Calendar handlers (from GoalsTab) ──────────────────────
  function startEdit(appt: HealthAppointment) {
    setEditingId(appt.id)
    setEditLastCompleted(appt.last_completed_date ?? '')
    const nd = appt.next_due_date ?? ''
    setEditNextDue(nd ? (nd.includes('T') ? nd.slice(0, 16) : nd + 'T00:00') : '')
    setEditNotes(appt.notes ?? '')
  }

  async function handleMarkDone(appt: HealthAppointment) {
    const today = todayStr()
    const nextDue = appt.interval_months != null ? addMonths(today, appt.interval_months) : null
    setApptSaving(true)
    try {
      await saveHealthAppointment({ id: appt.id, last_completed_date: today, next_due_date: nextDue })
      const fresh = await fetchHealthAppointments()
      setGoalsData(prev => prev ? { ...prev, appointments: fresh } : prev)
      setEditingId(null)
    } catch (e) {
      console.error('Mark done error:', e)
    } finally {
      setApptSaving(false)
    }
  }

  async function handleSaveAppt(appt: HealthAppointment) {
    setApptSaving(true)
    try {
      const nextDue = editNextDue || (editLastCompleted && appt.interval_months != null ? addMonths(editLastCompleted, appt.interval_months) : null)
      await saveHealthAppointment({
        id: appt.id,
        last_completed_date: editLastCompleted || null,
        next_due_date: nextDue,
        notes: editNotes || null,
      })
      const fresh = await fetchHealthAppointments()
      setGoalsData(prev => prev ? { ...prev, appointments: fresh } : prev)
      setEditingId(null)
    } catch (e) {
      console.error('Save appointment error:', e)
    } finally {
      setApptSaving(false)
    }
  }

  const resetCycleDay = async () => {
    if (entry.date !== currentDate) return   // not loaded, as in save()
    cycleEditedRef.current = true
    setCycleDay(1)
    const updated = { ...entry, context: { ...entry.context } }
    ;(updated.context as Record<string, unknown>).cycle_day = 1
    setEntry(updated as DailyEntry)
    try {
      await postEntry(updated as DailyEntry)
      savedEntryRef.current = updated as DailyEntry
      cycleEditedRef.current = false
    } catch (e) {
      console.error('Failed to save cycle reset:', e)
    }
  }

  return (
    <div
      className="min-h-screen"
      style={{ background: 'var(--color-bg)', paddingBottom: 'calc(72px + env(safe-area-inset-bottom))' }}
    >
      {/* ── Content ────────────────────────────────────────────── */}
      <main
        className="mx-auto w-full"
        style={{ maxWidth: '480px', padding: '20px 20px 0', isolation: 'isolate' }}
      >

        {/* ── TODAY TAB ────────────────────────────────────────── */}
        {activeTab === 'today' && (
          <>
            {/* Hero: solid navy + BodyCipher mark + date navigator + greeting */}
            <div style={{
              position: 'relative',
              minHeight: 200,
              marginLeft: -20,
              marginRight: -20,
              marginTop: -20,
              overflow: 'hidden',
              background: 'var(--color-navy)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              paddingBottom: 'var(--space-lg)',
            }}>
              {/* BodyCipher mark — small solid icon, same paths as SplashScreen.tsx / generate-icon.mjs
                  (amber dots dropped for a clean single-colour mark). Its own row above the date
                  navigator so it can't collide with the '›' chevron on the row below. */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 20px 0' }}>
                <svg
                  width="30"
                  height="34"
                  viewBox="220 36 220 250"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path d="M 249,90 C 244,108 238,126 241,162" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
                  <path d="M 242,200 C 240,222 242,252 245,272" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
                  <path d="M 264,46 C 276,44 285,56 285,72 C 285,84 276,90 272,94 C 270,98 268,106 272,116 C 276,122 288,122 292,128 C 294,134 280,150 258,160 C 258,167 274,177 278,188 C 282,197 284,207 278,222 C 274,232 264,252 256,277 C 254,252 250,234 249,220 C 248,208 249,197 250,188 C 251,178 251,168 251,160 C 251,150 249,138 238,128 C 238,120 242,114 252,106 C 254,100 256,92 252,88 C 250,82 244,70 244,60 C 246,50 254,44 264,46 Z" fill="white" />
                  <polyline points="260,160 294,160 300,124 308,190 314,148 325,160 428,160" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>

              {/* Date navigator */}
              <div
                className="flex items-center justify-between"
                style={{ minHeight: '48px', position: 'relative', zIndex: 1, padding: '4px 20px 0' }}
              >
                <button
                  type="button"
                  onClick={() => setCurrentDate(addDays(currentDate, -1))}
                  aria-label="Previous day"
                  style={{
                    width: 36, height: 36,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: 'white',
                    background: 'none', border: 'none', cursor: 'pointer',
                    fontSize: 20,
                  }}
                >
                  ‹
                </button>

                <div className="text-center flex-1">
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 500,
                      color: 'white',
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {formatDate(currentDate, todayStr())}
                  </div>
                  {!isToday && (
                    <button
                      type="button"
                      onClick={() => setCurrentDate(todayStr())}
                      style={{
                        fontSize: 11,
                        color: 'white',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        marginTop: 2,
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      → today
                    </button>
                  )}
                  <div>
                    <button type="button" className="tz-label" onClick={() => setZoneSheetOpen(true)}>
                      {cityName(timeZoneAt(periods, new Date()))} time
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentDate(addDays(currentDate, 1))}
                  disabled={currentDate >= todayStr()}
                  aria-label="Next day"
                  style={{
                    width: 36, height: 36,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: currentDate >= todayStr() ? 'rgba(255,255,255,0.35)' : 'white',
                    background: 'none', border: 'none',
                    cursor: currentDate >= todayStr() ? 'default' : 'pointer',
                    fontSize: 20,
                  }}
                >
                  ›
                </button>
              </div>

              {/* Greeting — primary visual element of the hero now that the photo is gone */}
              <div style={{
                position: 'relative',
                zIndex: 1,
                padding: '20px 20px 0',
                fontSize: 'clamp(2rem, 7vw, var(--fs-score-display))',
                fontWeight: 'var(--fw-score-display)',
                color: 'white',
                lineHeight: 1.2,
                maxWidth: '90%',
              }}>
                {greeting}
              </div>
            </div>

            {/* Time zone: the question, and what a switch left to say */}
            {askZone && (
              <TimeZoneBanner
                key={askZone}
                zone={askZone}
                onSwitch={startsAt => changeTimeZone(() => switchZone(askZone, startsAt))}
                onDismiss={dismissAsk}
              />
            )}
            {heldDate === currentDate && !isToday && (
              <div className="yesterday-prompt tz-banner" role="status">
                <div className="tz-banner__text">Today is now {formatDate(todayStr(), todayStr())}</div>
                <div className="tz-sheet__hint">
                  You&apos;re still on {formatDate(currentDate, todayStr())}, because it has changes you haven&apos;t saved.
                </div>
                {heldError && <div className="tz-error" role="alert">Couldn&apos;t save. Try again.</div>}
                <div className="tz-banner__actions">
                  <button type="button" className="tz-button" onClick={saveAndGoToToday} disabled={saving}>
                    {saving ? 'Saving…' : 'Save and go to today'}
                  </button>
                  <button type="button" className="tz-button tz-button--quiet" onClick={() => setHeldDate(null)} disabled={saving}>
                    Stay here
                  </button>
                </div>
              </div>
            )}
            {totalsNotice && (
              <div className="yesterday-prompt tz-banner" role="status">
                <div className="tz-banner__text">Time zone changed, but some daily totals couldn&apos;t be updated</div>
                <div className="tz-sheet__hint">The last 7 days are recalculated once a day, so recent totals will correct themselves.</div>
                <div className="tz-banner__actions">
                  <button type="button" className="tz-button tz-button--quiet" onClick={() => setTotalsNotice(false)}>OK</button>
                </div>
              </div>
            )}
            {zoneSheetOpen && (
              <TimeZoneSheet
                onSwitch={(zone, startsAt) => changeTimeZone(() => switchZone(zone, startsAt, true))}
                onUndo={() => changeTimeZone(undoZone)}
                onClose={() => setZoneSheetOpen(false)}
              />
            )}

            {/* Yesterday sleep banner */}
            {showYesterday && !skipYesterday && (
              <div className="yesterday-prompt" style={{ marginTop: 16 }}>
                <div>
                  <div className="section-label" style={{ color: 'var(--color-primary)' }}>
                    Complete yesterday&apos;s sleep
                  </div>
                  <div className="text-hint" style={{ marginTop: 2 }}>
                    Log last night&apos;s data to close out {formatDate(addDays(todayStr(), -1), todayStr())}
                  </div>
                </div>
                <div className="flex items-center gap-2" style={{ flexShrink: 0, marginLeft: 12 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentDate(addDays(todayStr(), -1))
                    }}
                    style={{
                      padding: '6px 14px',
                      background: 'var(--color-primary)',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 8,
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    Log
                  </button>
                  <button
                    type="button"
                    onClick={() => setSkipYesterday(true)}
                    aria-label="Dismiss"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--color-text-dim)',
                      cursor: 'pointer',
                      fontSize: 18,
                      lineHeight: 1,
                      padding: '2px 4px',
                    }}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            {/* Score cards (from DashboardTab) */}
            <div style={{ display: 'flex', gap: 'var(--space-md)', alignItems: 'flex-start', marginTop: 16, marginBottom: 16 }}>
              <ScoreCard label="Behavior" score={todayBehavior} bullets={getBehaviorBullets(entry, todayScored?.nutrition, bedtimeTarget)} />
              <ScoreCard label="Outcome"  score={todayOutcome}  bullets={getOutcomeBullets(entry, hrvBaseline, sleepDebt)} />
              <button
                type="button"
                onClick={() => { setActiveTab('dashboard'); setTrainingLoadExpanded(true) }}
                style={{ flex: 1, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
              >
                <TrainingLoadCard
                  status={scoreTlResult.status}
                  colour={scoreTlResult.colour}
                  acute={scoreTlResult.acute}
                  chronic={scoreTlResult.chronic}
                  ratio={scoreTlResult.ratio}
                  daysOfData={scoreAllEntries.length}
                />
              </button>
            </div>

            {/* Sections */}
            {loading ? (
              <div
                className="animate-pulse"
                style={{
                  paddingTop: 80,
                  textAlign: 'center',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  letterSpacing: '0.2em',
                  color: 'var(--color-text-dim)',
                }}
              >
                LOADING
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <SleepSection
                  data={entry.sleep}
                  onChange={(sleep) => update({ sleep })}
                  onSave={() => save('sleep')}
                  saving={saving}
                />
                <TrainingSection
                  data={entry.training}
                  onChange={(training) => update({ training })}
                  onSave={() => save('training')}
                  onDraftOpen={onDraftOpen}
                  saving={saving}
                  basalCalories={entry.basal_calories}
                  activeCalories={entry.active_calories}
                />
                <NutritionSection
                  currentDate={currentDate}
                  onDraftOpen={onDraftOpen}
                  sessions={entry.training.sessions}
                  basalCalories={entry.basal_calories}
                  activeCalories={entry.active_calories}
                />
                <HydrationSection
                  data={entry.hydration_ml}
                  sessions={entry.training.sessions}
                  onChange={(hydration_ml) => update({ hydration_ml })}
                  onSave={() => save('hydration')}
                  saving={saving}
                />
                <SupplementsSection
                  data={entry.supplements}
                  onChange={(supplements) => update({ supplements })}
                  onSave={() => save('supplements')}
                  saving={saving}
                />
                <Glp1Section
                  injections={glp1Injections}
                  onLog={handleLogGlp1}
                />
                <ContextSection
                  data={entry.context}
                  cycleDay={cycleDay}
                  onChange={(context) => update({ context })}
                  onSave={() => save('context')}
                  onResetCycle={resetCycleDay}
                  onCycleDayChange={d => { cycleEditedRef.current = true; setCycleDay(d) }}
                  saving={saving}
                  restingHrDaytime={entry.resting_hr_daytime}
                  walkingHrAvg={entry.walking_hr_avg}
                  walkingRunningKm={entry.walking_running_km}
                />
              </div>
            )}

            {/* Long-term Goals (from GoalsTab — VO2 Max, Cardiovascular, Glucose Stability) */}
            <div style={{ paddingLeft: 4, marginTop: 24, marginBottom: 4, fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
              Long-term Goals
            </div>

            {/* VO2 Max card */}
            <div
              style={{
                background: 'var(--color-surface)',
                borderRadius: 'var(--radius-lg)',
                boxShadow: 'var(--shadow-card)',
                marginTop: 8,
                overflow: 'hidden',
                ...(vo2Expanded ? { borderLeft: '3px solid var(--color-amber)' } : {}),
              }}
            >
              <button
                type="button"
                onClick={handleVo2Toggle}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 16,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 64,
                }}
              >
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-navy)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  color: '#fff',
                }}>
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                    <path d="M9 3v8M5 7C3 7.5 2 9 2 11a3 3 0 003 3h2V7M13 7c2 .5 3 2 3 4a3 3 0 01-3 3h-2V7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-navy)', flex: 1 }}>
                  VO₂ Max
                </span>
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                  {vo2RollingAvg !== null ? `${vo2RollingAvg} ml/kg/min` : 'Not yet logged'}
                </span>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className={`chevron${vo2Expanded ? ' open' : ''}`} style={{ flexShrink: 0, color: 'var(--color-text-muted)' }}>
                  <path d="M3 5l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {vo2Expanded && (
                <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--color-border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-dim)', marginBottom: 4 }}>
                        VO₂ max
                      </div>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                        <button
                          type="button"
                          onClick={openVo2Entry}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: 0,
                            fontFamily: 'var(--font-mono)',
                            fontSize: vo2RollingAvg !== null ? 36 : 15,
                            fontWeight: 700,
                            lineHeight: 1,
                            color: vo2RollingAvg !== null ? 'var(--color-text-primary)' : 'var(--color-text-dim)',
                          }}
                        >
                          {vo2RollingAvg !== null ? vo2RollingAvg : 'Not yet logged'}
                        </button>
                        {vo2RollingAvg !== null && <span style={{ fontSize: 13, color: 'var(--color-text-dim)' }}>ml/kg/min</span>}
                      </div>
                    </div>
                    {vo2RollingAvg !== null && vo2NextTier(vo2RollingAvg) && (
                      <div style={{
                        background: 'var(--color-amber)',
                        color: 'var(--color-navy)',
                        borderRadius: 'var(--radius-full)',
                        padding: 'var(--space-xs) var(--space-sm)',
                        fontSize: 'var(--fs-label)',
                        fontWeight: 'var(--fw-bold)',
                        textTransform: 'uppercase',
                        marginTop: 4,
                        flexShrink: 0,
                      }}>
                        {vo2NextTier(vo2RollingAvg)}
                      </div>
                    )}
                  </div>

                  {vo2EntryOpen && (
                    <div style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <div>
                          <div className="section-label" style={{ marginBottom: 4 }}>Value (ml/kg/min)</div>
                          <input
                            type="number"
                            value={vo2EntryValue}
                            onChange={e => setVo2EntryValue(e.target.value)}
                            placeholder="e.g. 36"
                            onClick={e => e.stopPropagation()}
                            style={{ width: '100%', padding: '8px 10px' }}
                          />
                        </div>
                        <div>
                          <div className="section-label" style={{ marginBottom: 4 }}>Date</div>
                          <input
                            type="date"
                            value={vo2EntryDate}
                            onChange={e => setVo2EntryDate(e.target.value)}
                            onClick={e => e.stopPropagation()}
                            style={{ width: '100%', padding: '8px 10px' }}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={handleSaveVo2}
                          disabled={vo2Saving}
                          style={{ flex: 1, height: 40, fontSize: 13 }}
                        >
                          {vo2Saving ? 'Saving…' : 'Save'}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={e => { e.stopPropagation(); setVo2EntryOpen(false) }}
                          style={{ flex: 1, height: 40, fontSize: 13 }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  <div style={{ paddingRight: 8 }}>
                    <svg viewBox="0 0 280 50" width="100%" style={{ display: 'block', overflow: 'visible' }}>
                      <rect x="0" y="22" width="280" height="10" rx="5" fill="var(--color-border)" />
                      {vo2RollingAvg !== null && (() => {
                        const cx = Math.min(vo2RollingAvg, VO2_SCALE_MAX) / VO2_SCALE_MAX * 280
                        return <rect x="0" y="22" width={cx} height="10" rx="5" fill="var(--color-amber)" />
                      })()}
                      {(() => {
                        const cx = (40 / VO2_SCALE_MAX) * 280
                        return (
                          <>
                            <line x1={cx} y1="18" x2={cx} y2="36" stroke="var(--color-navy)" strokeWidth="2" />
                            <text x={cx} y="44" textAnchor="middle" fontSize="8" style={{ fill: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)' }}>
                              target
                            </text>
                          </>
                        )
                      })()}
                      {vo2RollingAvg !== null && (() => {
                        const cx = Math.min(vo2RollingAvg, VO2_SCALE_MAX) / VO2_SCALE_MAX * 280
                        return (
                          <>
                            <text x={cx} y="11" textAnchor="middle" fontSize="8" fontWeight="600" style={{ fill: 'var(--color-navy)', fontFamily: 'var(--font-mono)' }}>
                              {vo2RollingAvg}
                            </text>
                            <line x1={cx} y1="14" x2={cx} y2="32" stroke="var(--color-navy)" strokeWidth="2" />
                          </>
                        )
                      })()}
                    </svg>
                    <div style={{ display: 'flex', marginTop: 4 }}>
                      {VO2_BANDS.map((band, i) => {
                        const widthPct = ((band.end - band.start) / VO2_SCALE_MAX) * 100
                        const isLast = i === VO2_BANDS.length - 1
                        return (
                          <div key={band.label} style={{ flex: `0 0 ${widthPct}%`, minWidth: 0, textAlign: isLast ? 'right' : 'left' }}>
                            <div style={{ fontSize: 'var(--fs-label)', color: 'var(--color-text-secondary)' }}>
                              {band.label}
                            </div>
                            <div style={{ fontSize: 'var(--fs-label)', color: 'var(--color-text-secondary)', marginTop: 1 }}>
                              {band.rangeLabel}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <div style={{ marginTop: 16 }}>
                    <div className="section-label" style={{ marginBottom: 8 }}>Recent readings</div>
                    {(() => {
                      const { linePath, fillPath, points } = buildVo2Sparkline(vo2Sparkline)
                      const labelStep = Math.ceil(points.length / 5) || 1
                      const SPARK_W = 280, SPARK_PLOT_X0 = 22, SPARK_PLOT_X1 = 258
                      const colWidth = points.length > 0 ? (SPARK_PLOT_X1 - SPARK_PLOT_X0) / points.length : 0
                      const active = vo2ActiveIndex !== null ? points[vo2ActiveIndex] : null
                      return (
                        <svg viewBox="0 0 280 100" width="100%" style={{ display: 'block' }}>
                          <defs>
                            <filter id="vo2Glow" x="-30%" y="-80%" width="160%" height="260%">
                              <feGaussianBlur in="SourceGraphic" stdDeviation="3.5" result="blur" />
                              <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                              </feMerge>
                            </filter>
                            <linearGradient id="vo2FillGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%"   style={{ stopColor: 'var(--color-navy)', stopOpacity: 0.2 }} />
                              <stop offset="100%" style={{ stopColor: 'var(--color-navy)', stopOpacity: 0 }} />
                            </linearGradient>
                          </defs>
                          <rect
                            x="0" y="0" width={SPARK_W} height="100"
                            fill="transparent"
                            pointerEvents="all"
                            onClick={() => setVo2ActiveIndex(null)}
                          />
                          {points.length >= 2 && (
                            <>
                              <path d={fillPath} fill="url(#vo2FillGrad)" />
                              <path d={linePath} fill="none" stroke="var(--color-navy)" strokeWidth="4" opacity="0.55" filter="url(#vo2Glow)" />
                              <path d={linePath} fill="none" stroke="var(--color-navy)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
                            </>
                          )}
                          {points.map((p, i) => (
                            <circle key={i} cx={p.x} cy={p.y} r={i === vo2ActiveIndex ? 5 : 3} fill="var(--color-navy)" />
                          ))}
                          {points.map((p, i) => {
                            if (i % labelStep !== 0 && i !== points.length - 1) return null
                            const anchor = i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'
                            const [mon, day] = fmtSparkDate(p.date).split(' ')
                            return (
                              <g key={i}>
                                <text x={p.x} y="87" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>{mon}</text>
                                <text x={p.x} y="97" textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>{day}</text>
                              </g>
                            )
                          })}
                          {points.map((p, i) => {
                            const left = Math.max(0, Math.min(SPARK_W - colWidth, p.x - colWidth / 2))
                            return (
                              <rect
                                key={i}
                                x={left} y="0" width={colWidth} height="100"
                                fill="transparent"
                                pointerEvents="all"
                                onClick={() => setVo2ActiveIndex(vo2ActiveIndex === i ? null : i)}
                              />
                            )
                          })}
                          {active && (() => {
                            const nearLeft  = active.x < 50
                            const nearRight = active.x > SPARK_W - 50
                            const anchor = nearLeft ? 'start' : nearRight ? 'end' : 'middle'
                            // Fixed position inside the PAD_Y=32 headroom band, which the
                            // plotted line never enters — independent of active.y so a local
                            // dip's label can't drop into the curve/fill below it.
                            const valueY = 12
                            const dateY  = 21
                            return (
                              <g pointerEvents="none">
                                <text x={active.x} y={valueY} textAnchor={anchor} fontSize="10" fontWeight="700" style={{ fill: 'var(--color-navy)', fontFamily: 'var(--font-mono)' }}>
                                  {active.value.toFixed(1)}
                                </text>
                                <text x={active.x} y={dateY} textAnchor={anchor} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>
                                  {fmtSparkDate(active.date)}
                                </text>
                              </g>
                            )
                          })()}
                        </svg>
                      )
                    })()}
                  </div>
                </div>
              )}
            </div>

            {/* Body Composition card */}
            <div
              style={{
                background: 'var(--color-surface)',
                borderRadius: 'var(--radius-lg)',
                boxShadow: 'var(--shadow-card)',
                marginTop: 8,
                overflow: 'hidden',
                ...(bodyCompExpanded ? { borderLeft: '3px solid var(--color-amber)' } : {}),
              }}
            >
              <button
                type="button"
                onClick={handleBodyCompToggle}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 16,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 64,
                }}
              >
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-navy)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  color: '#fff',
                }}>
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                    <rect x="2" y="7" width="14" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M9 7V3M6 3h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    <circle cx="9" cy="11" r="1.5" stroke="currentColor" strokeWidth="1.4" />
                  </svg>
                </div>
                <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-navy)', flex: 1 }}>
                  Body Composition
                </span>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className={`chevron${bodyCompExpanded ? ' open' : ''}`} style={{ flexShrink: 0, color: 'var(--color-text-muted)' }}>
                  <path d="M3 5l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {bodyCompExpanded && (
                <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--color-border-subtle)' }}>
                  {/* Hero — current weight */}
                  <div style={{ marginTop: 16, marginBottom: 16 }}>
                    <div style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-dim)', marginBottom: 4 }}>
                      Current weight
                    </div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                      <span style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: bodyComp?.currentWeight != null ? 36 : 15,
                        fontWeight: 700,
                        lineHeight: 1,
                        color: bodyComp?.currentWeight != null ? 'var(--color-text-primary)' : 'var(--color-text-dim)',
                      }}>
                        {bodyComp?.currentWeight != null ? bodyComp.currentWeight : 'Not yet logged'}
                      </span>
                      {bodyComp?.currentWeight != null && <span style={{ fontSize: 13, color: 'var(--color-text-dim)' }}>kg</span>}
                    </div>
                  </div>

                  {/* Tinted container — total change + fat mass / muscle % change */}
                  <div style={{ background: 'var(--color-navy-tint)', borderRadius: 'var(--radius-md)', padding: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 24, fontWeight: 700, lineHeight: 1, color: 'var(--color-text-primary)' }}>
                        {bodyComp?.totalDelta != null ? fmtSignedKg(bodyComp.totalDelta) : '—'}
                      </span>
                      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-dim)' }}>
                        {bodyComp?.anchorA != null
                          ? `Since ${fmtSparkDate(bodyComp.anchorA.date)} · ${bodyComp.anchorA.value} kg`
                          : 'No weight history yet'}
                      </span>
                    </div>

                    <div style={{ borderTop: '1px solid var(--color-border)', margin: '12px 0 11px' }} />

                    {/* Fat mass + muscle % change since the first InBody reading */}
                    {bodyComp?.inbodyBaseline == null ? (
                      <p style={{ fontSize: 11.5, color: 'var(--color-text-secondary)', margin: 0 }}>
                        Log your muscle mass to start tracking fat and muscle change.
                      </p>
                    ) : (
                      <>
                        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-dim)', marginBottom: 8 }}>
                          Since {fmtSparkDate(bodyComp.inbodyBaseline.date)}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                          {[
                            { label: 'Fat mass', color: 'var(--color-navy)', pct: bodyComp.fatMassChangePct },
                            { label: 'Muscle', color: 'var(--color-amber)', pct: bodyComp.smmChangePct },
                          ].map(f => (
                            <div key={f.label} style={{ borderLeft: `3px solid ${f.color}`, paddingLeft: 10 }}>
                              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 3 }}>{f.label}</div>
                              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, lineHeight: 1, color: 'var(--color-text-primary)' }}>
                                {f.pct != null ? fmtSignedPct(f.pct) : '—'}
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Tiles — Muscle (tappable) · Body fat · Waist */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 14 }}>
                    <button
                      type="button"
                      onClick={openMuscleEntry}
                      style={{
                        background: 'var(--color-amber-tint)', borderRadius: 'var(--radius-md)', padding: '11px 10px',
                        border: 'none', textAlign: 'left', cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 3 }}>Muscle</div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, lineHeight: 1, color: 'var(--color-text-primary)' }}>
                        {bodyComp?.latestMuscle != null ? bodyComp.latestMuscle.value : '—'}
                        {bodyComp?.latestMuscle != null && <em style={{ fontSize: 10, fontStyle: 'normal', color: 'var(--color-text-secondary)', marginLeft: 1 }}>kg</em>}
                      </div>
                      {bodyComp?.latestMuscle != null && (() => {
                        const band = muscleBand(bodyComp.latestMuscle!.value)
                        return (
                          <span style={{
                            display: 'inline-block', fontSize: 8.5, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase',
                            padding: '3px 6px', borderRadius: 'var(--radius-full)', background: band.color, color: '#fff', marginTop: 5,
                          }}>
                            {band.label}
                          </span>
                        )
                      })()}
                    </button>

                    <div style={{ background: 'var(--color-navy-tint)', borderRadius: 'var(--radius-md)', padding: '11px 10px' }}>
                      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 3 }}>Body fat</div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, lineHeight: 1, color: 'var(--color-text-primary)' }}>
                        {bodyComp?.latestBodyFatPct != null ? bodyComp.latestBodyFatPct.value : '—'}
                        {bodyComp?.latestBodyFatPct != null && <em style={{ fontSize: 10, fontStyle: 'normal', color: 'var(--color-text-secondary)', marginLeft: 1 }}>%</em>}
                      </div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--color-text-dim)', marginTop: 5 }}>→ {BODY_FAT_TARGET_PCT}%</div>
                    </div>

                    <div style={{ background: 'var(--color-navy-tint)', borderRadius: 'var(--radius-md)', padding: '11px 10px' }}>
                      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 3 }}>Waist</div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, lineHeight: 1, color: 'var(--color-text-primary)' }}>
                        {bodyComp?.latestWaist != null ? bodyComp.latestWaist.value : '—'}
                        {bodyComp?.latestWaist != null && <em style={{ fontSize: 10, fontStyle: 'normal', color: 'var(--color-text-secondary)', marginLeft: 1 }}>cm</em>}
                      </div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--color-text-dim)', marginTop: 5 }}>→ {WAIST_TARGET_CM} cm</div>
                    </div>
                  </div>

                  {/* Muscle inline entry form — opened by the Muscle tile or the footer's Log muscle action */}
                  {muscleEditOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, marginTop: 12, background: 'var(--color-bg)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)' }}>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>Muscle mass (kg)</div>
                          <input
                            type="number"
                            step="0.1"
                            value={muscleEditValue}
                            onChange={e => setMuscleEditValue(e.target.value)}
                            style={{ width: '100%', minHeight: 48, padding: 'var(--space-sm) var(--space-md)', fontSize: 'var(--fs-body)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', boxSizing: 'border-box' }}
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>Date</div>
                          <input
                            type="date"
                            value={muscleEditDate}
                            onChange={e => setMuscleEditDate(e.target.value)}
                            style={{ width: '100%', minHeight: 48, padding: 'var(--space-sm) var(--space-md)', fontSize: 'var(--fs-body)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', boxSizing: 'border-box' }}
                          />
                        </div>
                      </div>
                      {muscleError && <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>{muscleError}</div>}
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={handleSaveMuscle}
                        disabled={muscleSaving || !muscleEditValue}
                        style={{ height: 52, opacity: muscleSaving ? 0.6 : 1 }}
                      >
                        {muscleSaving ? 'Saving…' : 'Save Muscle Mass'}
                      </button>
                    </div>
                  )}

                  {/* Chart 1 — fat mass + skeletal muscle mass, shared kg axis */}
                  <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--color-border-subtle)' }}>
                    <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 6, fontSize: 11, color: 'var(--color-text-secondary)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 13, height: 3, borderRadius: 2, background: 'var(--color-navy)', display: 'inline-block' }} /> Fat mass
                        {latestFatMass != null && <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)', fontWeight: 700 }}>{latestFatMass.toFixed(1)}</b>}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 13, height: 3, borderRadius: 2, background: 'var(--color-amber)', display: 'inline-block' }} /> Muscle
                        {latestSmm != null && <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)', fontWeight: 700 }}>{latestSmm.toFixed(1)}</b>}
                      </span>
                      <span style={{ marginLeft: 'auto', color: 'var(--color-text-dim)' }}>2 months, kg</span>
                    </div>
                    <BodyCompFatMuscleChart data={bodyComp?.chart1 ?? []} activeIndex={chart1ActiveIndex} onActiveChange={setChart1ActiveIndex} />
                  </div>

                  {/* Chart 2 — waist, dashed target line */}
                  <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--color-border-subtle)' }}>
                    <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 6, fontSize: 11, color: 'var(--color-text-secondary)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 13, height: 3, borderRadius: 2, background: 'var(--color-navy)', display: 'inline-block' }} /> Waist
                        {latestWaistCm != null && <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-text-primary)', fontWeight: 700 }}>{latestWaistCm.toFixed(1)}</b>}
                      </span>
                      <span style={{ marginLeft: 'auto', color: 'var(--color-text-dim)' }}>2 months, cm</span>
                    </div>
                    <BodyCompWaistChart data={bodyComp?.chart2 ?? []} activeIndex={chart2ActiveIndex} onActiveChange={setChart2ActiveIndex} />
                  </div>

                  {/* Footer — provenance + Log muscle action */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--color-text-dim)' }}>
                    <span>
                      Synced from Apple Health{bodyComp?.currentWeightDate ? ` · ${fmtSparkDate(bodyComp.currentWeightDate)}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={openMuscleEntry}
                      style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--color-amber)', fontFamily: 'var(--font-sans)', fontSize: 13, fontWeight: 700, cursor: 'pointer', padding: 0, whiteSpace: 'nowrap' }}
                    >
                      Log muscle
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Cardiovascular health card */}
            {(() => {
              const ratio      = (ldl && hdl) ? ldl.value / hdl.value : null
              const rc         = ratio != null ? ratioClass(ratio) : null
              const ldlBandI   = ldl ? ldlBandIndex(ldl.value) : -1
              const hdlBandI   = hdl ? hdlBandIndex(hdl.value) : -1
              const ldlMarker  = ldlBandI >= 0 ? LDL_BAND_COLORS[ldlBandI] : 'var(--color-text-dim)'
              const hdlMarker  = hdlBandI >= 0 ? HDL_BAND_COLORS[hdlBandI] : 'var(--color-text-dim)'
              const dates      = [ldl?.recorded_on, hdl?.recorded_on].filter((d): d is string => !!d).sort()
              const mostRecent = dates.length ? dates[dates.length - 1] : null
              const overdue    = mostRecent ? monthsSince(mostRecent, todayStr()) > 6 : false
              const ratioHistory = pairCardioHistory(goalsData?.biomarkers ?? [])

              return (
                <div
                  style={{
                    background: 'var(--color-surface)',
                    borderRadius: 'var(--radius-lg)',
                    boxShadow: 'var(--shadow-card)',
                    marginTop: 8,
                    overflow: 'hidden',
                    ...(cardioExpanded ? { borderLeft: '3px solid var(--color-amber)' } : {}),
                  }}
                >
                  <button
                    type="button"
                    onClick={handleCardioToggle}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: 16,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      minHeight: 64,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flex: 1, minWidth: 0 }}>
                      <div style={{
                        width: 36,
                        height: 36,
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--color-navy)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        color: '#fff',
                      }}>
                        <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                          <path d="M9 15S2 10.5 2 6a4 4 0 018 0 4 4 0 018 0c0 4.5-7 9-7 9z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-navy)' }}>
                          Cardiovascular Health
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                          {(ldl && hdl)
                            ? `LDL ${parseFloat(ldl.value.toFixed(1))} · HDL ${parseFloat(hdl.value.toFixed(1))} mg/dL`
                            : 'Not yet logged'}
                        </div>
                      </div>
                    </div>
                    {ratio != null && rc && (
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ fontSize: 10, color: 'var(--color-text-dim)' }}>LDL:HDL ratio</div>
                        <div style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 28,
                          fontWeight: 700,
                          lineHeight: 1,
                          letterSpacing: '-0.06em',
                          color: rc.color,
                          marginTop: 2,
                        }}>
                          {ratio.toFixed(1)}
                        </div>
                        <div style={{ fontSize: 11, color: rc.color, marginTop: 2 }}>
                          {rc.label}
                        </div>
                      </div>
                    )}
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className={`chevron${cardioExpanded ? ' open' : ''}`} style={{ flexShrink: 0, color: 'var(--color-text-muted)' }}>
                      <path d="M3 5l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>

                  {cardioExpanded && (
                    <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--color-border-subtle)' }}>
                      {cardioEntryOpen && (
                        <div style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                            <div>
                              <div className="section-label" style={{ marginBottom: 4 }}>LDL (mg/dL)</div>
                              <input
                                type="number"
                                value={cardioLdlValue}
                                onChange={e => setCardioLdlValue(e.target.value)}
                                placeholder="e.g. 124"
                                onClick={e => e.stopPropagation()}
                                style={{ width: '100%', padding: '8px 10px' }}
                              />
                            </div>
                            <div>
                              <div className="section-label" style={{ marginBottom: 4 }}>HDL (mg/dL)</div>
                              <input
                                type="number"
                                value={cardioHdlValue}
                                onChange={e => setCardioHdlValue(e.target.value)}
                                placeholder="e.g. 50"
                                onClick={e => e.stopPropagation()}
                                style={{ width: '100%', padding: '8px 10px' }}
                              />
                            </div>
                            <div>
                              <div className="section-label" style={{ marginBottom: 4 }}>Date</div>
                              <input
                                type="date"
                                value={cardioEntryDate}
                                onChange={e => setCardioEntryDate(e.target.value)}
                                onClick={e => e.stopPropagation()}
                                style={{ width: '100%', padding: '8px 10px' }}
                              />
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              type="button"
                              className="btn-primary"
                              onClick={handleSaveCardio}
                              disabled={cardioSaving}
                              style={{ flex: 1, height: 40, fontSize: 13 }}
                            >
                              {cardioSaving ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={e => { e.stopPropagation(); setCardioEntryOpen(false) }}
                              style={{ flex: 1, height: 40, fontSize: 13 }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      <div style={{ paddingRight: 8 }}>
                        <button
                          type="button"
                          onClick={openCardioEntry}
                          style={{
                            width: '100%',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'baseline',
                            marginBottom: 8,
                            background: 'none',
                            border: 'none',
                            padding: '4px 0',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>LDL</span>
                          <span style={{ fontSize: 12, color: 'var(--color-text-dim)' }}>
                            {ldl ? `${parseFloat(ldl.value.toFixed(1))} mg/dL · target <100` : 'Tap to log · target <100'}
                          </span>
                        </button>
                        <svg viewBox="0 0 280 38" width="100%" style={{ display: 'block', overflow: 'visible' }}>
                          <rect x="0" y="22" width="280" height="10" rx="5" fill="var(--color-border)" />
                          {ldl && (() => {
                            const cx = Math.min(ldl.value, LDL_SCALE_MAX) / LDL_SCALE_MAX * 280
                            return (
                              <>
                                <rect x="0" y="22" width={cx} height="10" rx="5" fill="var(--color-amber)" />
                                <line x1={cx} y1="16" x2={cx} y2="22" stroke={ldlMarker} strokeWidth="1.5" />
                                <circle cx={cx} cy="9" r="8" fill="var(--color-surface)" stroke={ldlMarker} strokeWidth="1.5" />
                                <text x={cx} y="12.5" textAnchor="middle" fontSize="8" fontWeight="600" style={{ fill: ldlMarker, fontFamily: 'var(--font-mono)' }}>
                                  {parseFloat(ldl.value.toFixed(1))}
                                </text>
                              </>
                            )
                          })()}
                        </svg>
                        <div style={{ display: 'flex', marginTop: 4 }}>
                          {LDL_BANDS.map((band, i) => {
                            const widthPct = ((band.end - band.start) / LDL_SCALE_MAX) * 100
                            const isLast = i === LDL_BANDS.length - 1
                            const active = i === ldlBandI
                            return (
                              <div key={band.label} style={{ flex: `0 0 ${widthPct}%`, minWidth: 0, textAlign: isLast ? 'right' : 'left' }}>
                                <div style={{
                                  fontSize: 'var(--fs-label)',
                                  fontWeight: active ? 'var(--fw-bold)' : 'var(--fw-label-sm)',
                                  color: active ? 'var(--color-amber)' : 'var(--color-text-secondary)',
                                }}>
                                  {band.label}
                                </div>
                                <div style={{ fontSize: 'var(--fs-label)', color: 'var(--color-text-secondary)', marginTop: 1 }}>
                                  {band.rangeLabel}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>

                      <div style={{ borderTop: '1px solid var(--color-border)', margin: '16px 0' }} />

                      <div style={{ paddingRight: 8 }}>
                        <button
                          type="button"
                          onClick={openCardioEntry}
                          style={{
                            width: '100%',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'baseline',
                            marginBottom: 8,
                            background: 'none',
                            border: 'none',
                            padding: '4px 0',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>HDL</span>
                          <span style={{ fontSize: 12, color: 'var(--color-text-dim)' }}>
                            {hdl ? `${parseFloat(hdl.value.toFixed(1))} mg/dL · target >60` : 'Tap to log · target >60'}
                          </span>
                        </button>
                        <svg viewBox="0 0 280 38" width="100%" style={{ display: 'block', overflow: 'visible' }}>
                          <rect x="0" y="22" width="280" height="10" rx="5" fill="var(--color-border)" />
                          {hdl && (() => {
                            const cx = Math.min(hdl.value, HDL_SCALE_MAX) / HDL_SCALE_MAX * 280
                            return (
                              <>
                                <rect x="0" y="22" width={cx} height="10" rx="5" fill="var(--color-amber)" />
                                <line x1={cx} y1="16" x2={cx} y2="22" stroke={hdlMarker} strokeWidth="1.5" />
                                <circle cx={cx} cy="9" r="8" fill="var(--color-surface)" stroke={hdlMarker} strokeWidth="1.5" />
                                <text x={cx} y="12.5" textAnchor="middle" fontSize="8" fontWeight="600" style={{ fill: hdlMarker, fontFamily: 'var(--font-mono)' }}>
                                  {parseFloat(hdl.value.toFixed(1))}
                                </text>
                              </>
                            )
                          })()}
                        </svg>
                        <div style={{ display: 'flex', marginTop: 4 }}>
                          {HDL_BANDS.map((band, i) => {
                            const widthPct = ((band.end - band.start) / HDL_SCALE_MAX) * 100
                            const isLast = i === HDL_BANDS.length - 1
                            const active = i === hdlBandI
                            return (
                              <div key={band.label} style={{ flex: `0 0 ${widthPct}%`, minWidth: 0, textAlign: isLast ? 'right' : 'left' }}>
                                <div style={{
                                  fontSize: 'var(--fs-label)',
                                  fontWeight: active ? 'var(--fw-bold)' : 'var(--fw-label-sm)',
                                  color: active ? 'var(--color-amber)' : 'var(--color-text-secondary)',
                                }}>
                                  {band.label}
                                </div>
                                <div style={{ fontSize: 'var(--fs-label)', color: 'var(--color-text-secondary)', marginTop: 1 }}>
                                  {band.rangeLabel}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>

                      <div style={{ borderTop: '1px solid var(--color-border)', margin: '16px 0' }} />

                      <div>
                        <div className="section-label" style={{ marginBottom: 8 }}>Ratio trend</div>
                        {(() => {
                          const PAD_X = 22, PAD_Y = 12, W = 280, CHART_H = 48
                          const thresholdY = PAD_Y + CHART_H * (1 - RATIO_THRESHOLD / RATIO_SCALE_MAX)
                          const n = ratioHistory.length
                          const points = ratioHistory.map((p, i) => ({
                            x: n === 1 ? PAD_X : PAD_X + (i / Math.max(1, n - 1)) * (W - 2 * PAD_X),
                            y: PAD_Y + CHART_H * (1 - Math.min(p.ratio, RATIO_SCALE_MAX) / RATIO_SCALE_MAX),
                            ratio: p.ratio,
                            date: p.date,
                          }))
                          const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
                          const bottom = PAD_Y + CHART_H
                          const fillPath = n >= 2
                            ? `${linePath} L${points[n - 1].x.toFixed(1)},${bottom} L${points[0].x.toFixed(1)},${bottom} Z`
                            : ''
                          return (
                            <svg viewBox="0 0 280 76" width="100%" style={{ display: 'block', overflow: 'visible' }}>
                              <defs>
                                <filter id="ratioGlow" x="-30%" y="-80%" width="160%" height="260%">
                                  <feGaussianBlur in="SourceGraphic" stdDeviation="3.5" result="blur" />
                                  <feMerge>
                                    <feMergeNode in="blur" />
                                    <feMergeNode in="SourceGraphic" />
                                  </feMerge>
                                </filter>
                                <linearGradient id="ratioFillGrad" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%"   style={{ stopColor: 'var(--color-primary)', stopOpacity: 0.2 }} />
                                  <stop offset="100%" style={{ stopColor: 'var(--color-primary)', stopOpacity: 0 }} />
                                </linearGradient>
                              </defs>
                              <line
                                x1={PAD_X} y1={thresholdY} x2={W - PAD_X} y2={thresholdY}
                                stroke="var(--color-text-dim)" strokeWidth="1" strokeDasharray="3 3"
                              />
                              <text x={W - PAD_X} y={thresholdY - 3} textAnchor="end" fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>
                                3.5 risk threshold
                              </text>
                              {n >= 2 && (
                                <>
                                  <path d={fillPath} fill="url(#ratioFillGrad)" />
                                  <path d={linePath} fill="none" stroke="var(--color-primary)" strokeWidth="4" opacity="0.55" filter="url(#ratioGlow)" />
                                  <path d={linePath} fill="none" stroke="var(--color-primary)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
                                </>
                              )}
                              {points.map((p, i) => (
                                <g key={i}>
                                  <circle cx={p.x} cy={p.y} r="3" fill="var(--color-primary)" />
                                  <text x={p.x} y={p.y - 6} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} fontSize="10" fontWeight="600" style={{ fill: 'var(--color-primary)', fontFamily: 'var(--font-mono)', letterSpacing: '-0.06em' }}>
                                    {p.ratio.toFixed(2)}
                                  </text>
                                  <text x={p.x} y="72" textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} fontSize="8" style={{ fill: 'var(--color-text-dim)', fontFamily: 'var(--font-mono)' }}>
                                    {fmtSparkDate(p.date)}
                                  </text>
                                </g>
                              ))}
                              {n === 1 && (
                                <text x={W - PAD_X} y="66" textAnchor="end" fontSize="9" fontStyle="italic" style={{ fill: 'var(--color-text-dim)' }}>
                                  next reading?
                                </text>
                              )}
                            </svg>
                          )
                        })()}
                      </div>

                      <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--color-border)', textAlign: 'center', fontSize: 12, color: 'var(--color-text-dim)' }}>
                        {mostRecent ? (
                          <>
                            Last tested {fmtMonthYear(new Date(mostRecent + 'T00:00:00'))}
                            {overdue && (
                              <> · <span style={{ color: 'var(--color-amber)', fontWeight: 'var(--fw-bold)', fontSize: 'var(--fs-label)', textTransform: 'uppercase' }}>bloodwork overdue</span></>
                            )}
                          </>
                        ) : (
                          'Not yet tested'
                        )}
                      </div>

                      {!cardioEntryOpen && (
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={openCardioEntry}
                          style={{ marginTop: 12, height: 52, width: '100%' }}
                        >
                          Log bloodwork
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })()}

            {/* Glucose Stability card */}
            <div
              style={{
                background: 'var(--color-surface)',
                borderRadius: 'var(--radius-lg)',
                boxShadow: 'var(--shadow-card)',
                marginTop: 8,
                overflow: 'hidden',
                ...(glucoseExpanded ? { borderLeft: '3px solid var(--color-amber)' } : {}),
              }}
            >
              <button
                type="button"
                onClick={() => setGlucoseExpanded(v => !v)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 16,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 64,
                }}
              >
                <div style={{
                  width: 36,
                  height: 36,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-navy)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  color: '#fff',
                }}>
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                    <path d="M2 9c1-3 2-5 3-5s2 4 3 6 2 5 3 5 2-3 3-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-navy)', flex: 1 }}>
                  Glucose Stability
                </span>
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                  {cgmEnabled
                    ? (dayAverageReading != null ? `${dayAverageReading.value_mmol.toFixed(1)} mmol/L` : 'No data')
                    : '—'}
                </span>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className={`chevron${glucoseExpanded ? ' open' : ''}`} style={{ flexShrink: 0, color: 'var(--color-text-muted)' }}>
                  <path d="M3 5l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {glucoseExpanded && (
                <div style={{ padding: '16px', borderTop: '1px solid var(--color-border-subtle)', display: 'flex', flexDirection: 'column', gap: 16 }}>

                  {/* Wearing CGM toggle — gates Day Average + Low Events only.
                      Persisted on user_profiles.wearing_cgm (not daily_entries —
                      sensor wear is a ~14-day cycle, not a per-date thing). See
                      BODYCIPHER.md DATA MODEL → user_profiles. */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--color-bg)', borderRadius: 'var(--radius-md)', padding: '12px 14px', opacity: cgmEnabledLoaded ? 1 : 0.6 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 'var(--fw-semibold)', color: 'var(--color-text-primary)' }}>
                        Wearing CGM
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 2 }}>
                        Gates Day Average and Low Events
                      </div>
                      {cgmToggleError && (
                        <div style={{ fontSize: 11, color: 'var(--color-danger)', marginTop: 2 }}>{cgmToggleError}</div>
                      )}
                    </div>
                    <input
                      type="checkbox"
                      checked={cgmEnabled}
                      onChange={e => handleToggleWearingCgm(e.target.checked)}
                      disabled={!cgmEnabledLoaded}
                      className="toggle"
                      aria-label="Wearing CGM"
                    />
                  </div>

                  {/* Row 1 — Fasting Glucose. When the CGM toggle is on and a
                      LibreView reading was found within 120 minutes of that
                      date's daily_entries.wake_time (via /api/cgm/waking),
                      shows that reading with an "as of HH:MM" caption.
                      Otherwise shows a clean "No CGM data" empty state — same
                      convention as Row 2 (Day Average) — when the toggle is
                      off, no wake_time is logged, or nothing was within the
                      cap. There is no manual-entry fallback: the manual
                      fasting-glucose field was removed from the Sleep
                      accordion (Sept 12, 2026, fasting-glucose-consolidation
                      session), so daily_entries.fasting_glucose_mmol is a
                      dead column and is no longer read here. Always renders
                      regardless of the CGM toggle (the toggle only decides
                      which source backs it, not whether the row appears). */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 13, borderBottom: '1px solid var(--color-border-subtle)' }}>
                    <div>
                      <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                        Fasting Glucose
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--color-text-dim)', marginTop: 3 }}>
                        {cgmEnabled && wakingCgmReading != null
                          ? `Waking reading · as of ${localHHMM(periods, new Date(wakingCgmReading.recorded_at))}`
                          : 'No CGM data'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                      {cgmEnabled && wakingCgmReading != null ? (
                        <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: glucoseColor(wakingCgmReading.value_mmol) }}>
                          {wakingCgmReading.value_mmol.toFixed(1)}
                        </span>
                      ) : (
                        <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-text-muted)' }}>
                          —
                        </span>
                      )}
                      <span style={{ fontSize: 'var(--fs-label-sm)', color: 'var(--color-text-muted)' }}>mmol/L</span>
                    </div>
                  </div>

                  {/* Row 2 — Day Average. Same-day running average from cgm_readings
                      (source = GlucosePhone, the HAE feed), not a live intraday
                      reading — closes the backlog item about the card implying more
                      precision than it has. Gated by the CGM toggle. */}
                  {cgmEnabled && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 13, borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <div>
                        <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                          Day Average
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--color-text-dim)', marginTop: 3 }}>
                          {dayAverageReading != null
                            ? (() => {
                                const asOf = formatAsOf(periods, dayAverageReading.recorded_at)
                                return asOf === 'today'
                                  ? `Today's average so far · as of ${asOf}`
                                  : `Full-day average · ${asOf}`
                              })()
                            : 'No CGM data'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                        <span style={{
                          fontSize: 'var(--fs-body)',
                          fontWeight: 'var(--fw-semibold)',
                          color: dayAverageReading == null ? 'var(--color-text-muted)' : glucoseColor(dayAverageReading.value_mmol),
                        }}>
                          {dayAverageReading != null ? dayAverageReading.value_mmol.toFixed(1) : '—'}
                        </span>
                        <span style={{ fontSize: 'var(--fs-label-sm)', color: 'var(--color-text-muted)' }}>mmol/L</span>
                      </div>
                    </div>
                  )}

                  {/* Row 3 — Meal Spikes Today. Always renders regardless of the
                      CGM toggle. Sourced from the existing /api/nutrition/day?date=
                      response (05:00 local boundary), not a new query. */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 13, borderBottom: '1px solid var(--color-border-subtle)' }}>
                    <div>
                      <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                        Meal Spikes Today
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--color-text-dim)', marginTop: 3 }}>
                        Peaks &gt;7.5 mmol/L · from logged meals
                      </div>
                    </div>
                    <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-navy)' }}>
                      {mealSpikesToday != null ? mealSpikesToday : '—'}
                    </span>
                  </div>

                  {/* Row 4 — Low Events Today. Counts real "today" (05:00 local
                      boundary) LibreView readings below 3.9 mmol/L —
                      see lib/db.ts → getLowEventsToday. Not date-navigated, same
                      always-live pattern as Day Average. Gated by the CGM toggle. */}
                  {cgmEnabled && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 13, borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <div>
                        <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                          Low Events Today
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--color-text-dim)', marginTop: 3 }}>
                          Below 3.9 mmol/L
                        </div>
                      </div>
                      <span style={{ fontSize: 'var(--fs-body)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-navy)' }}>
                        {lowEventsToday != null ? lowEventsToday : '—'}
                      </span>
                    </div>
                  )}

                  {/* Row 5 — HbA1c. Unchanged from before this rebuild. */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', letterSpacing: 'var(--ls-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                          HbA1c
                        </div>
                        {hba1c != null && (
                          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                            Lab result · {new Date(hba1c.recorded_on + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {hba1c != null && (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
                              <span style={{
                                fontSize: 'var(--fs-body)',
                                fontWeight: 'var(--fw-semibold)',
                                color: hba1c.value < 5.7
                                  ? 'var(--color-status-optimal)'
                                  : hba1c.value < 6.5
                                  ? 'var(--color-amber)'
                                  : 'var(--color-status-low)',
                              }}>
                                {parseFloat(hba1c.value.toFixed(1))}
                              </span>
                              <span style={{ fontSize: 'var(--fs-label-sm)', color: 'var(--color-text-muted)' }}>%</span>
                            </div>
                            <div style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: hba1c.value < 5.7
                                ? 'var(--color-status-optimal)'
                                : hba1c.value < 6.5
                                ? 'var(--color-amber)'
                                : 'var(--color-status-low)',
                            }}>
                              {hba1c.value < 5.7 ? 'Optimal' : hba1c.value < 6.5 ? 'Watch' : 'High'}
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); setHba1cEntryOpen(v => !v) }}
                          style={{ fontSize: 12, color: 'var(--color-primary)', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', padding: '4px 0' }}
                        >
                          {hba1c != null ? 'Update' : 'Log'}
                        </button>
                      </div>
                    </div>

                    {hba1cEntryOpen && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, background: 'var(--color-bg)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)' }}>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>Value (%)</div>
                            <input
                              type="number"
                              step="0.1"
                              min="3"
                              max="15"
                              value={hba1cValueInput}
                              onChange={e => setHba1cValueInput(e.target.value)}
                              placeholder="5.3"
                              style={{ width: '100%', minHeight: 48, padding: 'var(--space-sm) var(--space-md)', fontSize: 'var(--fs-body)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', boxSizing: 'border-box' }}
                            />
                          </div>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 'var(--fs-label)', fontWeight: 'var(--fw-label-bold)', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>Date</div>
                            <input
                              type="date"
                              value={hba1cDateInput}
                              onChange={e => setHba1cDateInput(e.target.value)}
                              style={{ width: '100%', minHeight: 48, padding: 'var(--space-sm) var(--space-md)', fontSize: 'var(--fs-body)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', boxSizing: 'border-box' }}
                            />
                          </div>
                        </div>
                        {hba1cError && <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>{hba1cError}</div>}
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={saveHba1c}
                          disabled={hba1cSaving || !hba1cValueInput}
                          style={{ height: 52, opacity: hba1cSaving ? 0.6 : 1 }}
                        >
                          {hba1cSaving ? 'Saving…' : 'Save HbA1c'}
                        </button>
                      </div>
                    )}
                  </div>

                </div>
              )}
            </div>

            {/* Enable notifications prompt — hidden once permission granted or denied */}
            {notifPerm === 'default' && (
              <div style={{ textAlign: 'center', marginTop: 24, marginBottom: 8 }}>
                <button
                  type="button"
                  onClick={async () => {
                    const result = await enableNotifications()
                    setNotifPerm(result)
                  }}
                  style={{
                    background: 'none',
                    border: '1px solid var(--color-border)',
                    borderRadius: 20,
                    padding: '6px 16px',
                    fontSize: 12,
                    color: 'var(--color-text-secondary)',
                    cursor: 'pointer',
                    letterSpacing: '0.01em',
                  }}
                >
                  Enable notifications
                </button>
              </div>
            )}

            {/* Saved confirmation */}
            {savedSection && (
              <div
                style={{
                  position: 'fixed',
                  bottom: 88,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  background: 'var(--color-primary)',
                  color: '#fff',
                  padding: '8px 20px',
                  borderRadius: 20,
                  fontSize: 12,
                  fontWeight: 500,
                  pointerEvents: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                ✓ Saved
              </div>
            )}
          </>
        )}

        {/* ── HEALTH CALENDAR TAB ──────────────────────────────── */}
        {activeTab === 'calendar' && (
          <div style={{ display: 'flex', flexDirection: 'column', paddingBottom: 16 }}>

            {/* Hero card */}
            {(() => {
              const today = todayStr()
              const cutoffStr = addDays(today, 42)

              const upcomingItems = [...allAppts, ...vaccList]
                .filter(a => a.next_due_date && a.next_due_date.slice(0, 10) <= cutoffStr)
                .sort((a, b) => (a.next_due_date! < b.next_due_date! ? -1 : 1))
                .slice(0, 3)

              if (upcomingItems.length === 0) {
                return (
                  <div style={{
                    background: 'var(--color-navy)',
                    borderRadius: 'var(--radius-xl)',
                    boxShadow: 'var(--shadow-card)',
                    padding: 'var(--space-lg)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: 80,
                    marginBottom: 'var(--space-md)',
                  }}>
                    <span style={{ fontSize: 16, color: 'white' }}>All appointments up to date.</span>
                  </div>
                )
              }

              return (
                <div style={{
                  background: 'var(--color-navy)',
                  borderRadius: 'var(--radius-xl)',
                  boxShadow: 'var(--shadow-card)',
                  padding: 'var(--space-lg)',
                  width: '100%',
                  marginBottom: 'var(--space-md)',
                  boxSizing: 'border-box',
                }}>
                  <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-amber)', marginBottom: 'var(--space-md)' }}>
                    Upcoming
                  </div>
                  {upcomingItems.map((item, idx) => {
                    const isVacc = item.category === 'vaccination'
                    const itemName = isVacc
                      ? (VACC_LABELS[item.appointment_type] ?? item.appointment_type)
                      : (APPT_LABELS[item.appointment_type] ?? item.appointment_type)
                    const nd = item.next_due_date!
                    const dueDate = new Date(nd.includes('T') ? nd : nd + 'T00:00:00')
                    const dateLabel = dueDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                    return (
                      <div key={item.id}>
                        {idx > 0 && (
                          <div style={{ borderTop: '1px solid var(--color-border)', opacity: 0.25, margin: '12px 0' }} />
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
                          <div style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            background: 'var(--color-amber)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}>
                            {isVacc
                              ? <Syringe size={18} color="var(--color-navy)" />
                              : <ApptIcon type={item.appointment_type} color="var(--color-navy)" size={18} />}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 16, fontWeight: 700, color: 'white', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {itemName}
                            </div>
                          </div>
                          <div style={{
                            background: 'var(--color-amber)',
                            color: 'var(--color-navy)',
                            fontSize: 12,
                            fontWeight: 700,
                            borderRadius: 'var(--radius-full)',
                            padding: '4px 10px',
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                          }}>
                            {dateLabel}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })()}

            {allAppts.length === 0 ? (
              <div className="card" style={{ fontSize: 16, color: 'var(--color-text-muted)' }}>
                No appointments — loading…
              </div>
            ) : (
              allAppts.map(appt => {
                const dimmed     = isApptDimmed(appt)
                const isEditing  = editingId === appt.id
                const hasNextDue = !!appt.next_due_date
                const dueDate    = appt.next_due_date
                  ? new Date(appt.next_due_date.includes('T') ? appt.next_due_date : appt.next_due_date + 'T00:00:00')
                  : nextDueDateFromLast(appt.last_completed_date, appt.interval_months)
                const dueLabel   = dueDate ? `Due: ${fmtDueDate(appt.next_due_date, dueDate)}` : 'Not scheduled'

                return (
                  <div
                    key={appt.id}
                    style={{
                      opacity: dimmed ? 0.5 : 1,
                      transition: 'opacity 200ms',
                      marginBottom: 8,
                      background: 'var(--color-surface)',
                      border: '1px solid var(--color-border)',
                      borderLeft: isEditing ? '4px solid var(--color-amber)' : '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-lg)',
                      boxShadow: 'var(--shadow-card)',
                    }}
                  >
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => startEdit(appt)}
                        style={{
                          width: '100%',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          padding: 0,
                          textAlign: 'left',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          minHeight: hasNextDue ? 72 : 56,
                          paddingLeft: 'var(--space-lg)',
                          paddingRight: 'var(--space-lg)',
                          gap: 8,
                          boxSizing: 'border-box',
                        }}
                      >
                        <div style={{ flexGrow: 1 }}>
                          <div style={{ fontSize: 18, fontWeight: 700, color: hasNextDue ? 'var(--color-text-primary)' : 'var(--color-navy)' }}>
                            {APPT_LABELS[appt.appointment_type] ?? appt.appointment_type}
                          </div>
                          {hasNextDue && (
                            <div style={{ fontSize: 16, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                              Last done: {fmtApptDate(appt.last_completed_date)}
                            </div>
                          )}
                        </div>
                        {hasNextDue ? (
                          <div style={{ flexShrink: 0, textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                            <span style={{ fontSize: 12, color: 'var(--color-amber)', whiteSpace: 'nowrap' }}>{dueLabel}</span>
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </div>
                        ) : (
                          <span style={{ fontSize: 16, color: 'var(--color-text-muted)', flexShrink: 0 }}>Not scheduled</span>
                        )}
                      </button>
                    )}

                    {isEditing && (
                      <div style={{
                        padding: 'var(--space-lg)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-md)',
                      }}>
                        <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                          {APPT_LABELS[appt.appointment_type] ?? appt.appointment_type}
                        </div>

                        <div>
                          <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-primary)', marginBottom: 6 }}>
                            Last Completed
                          </div>
                          <input
                            type="date"
                            value={editLastCompleted}
                            onChange={e => {
                              setEditLastCompleted(e.target.value)
                              if (e.target.value && appt.interval_months != null) {
                                setEditNextDue(addMonths(e.target.value, appt.interval_months))
                              }
                            }}
                            style={{
                              fontSize: 16,
                              color: 'var(--color-text-primary)',
                              width: '100%',
                              border: '1px solid var(--color-border)',
                              borderRadius: 'var(--radius-md)',
                              padding: 'var(--space-sm) var(--space-md)',
                              background: 'var(--color-surface)',
                              boxSizing: 'border-box',
                            }}
                          />
                        </div>

                        <div>
                          <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-primary)', marginBottom: 2 }}>
                            Next Due
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>
                            (Auto-computed, overridable)
                          </div>
                          <input
                            type="datetime-local"
                            value={editNextDue}
                            onChange={e => setEditNextDue(e.target.value)}
                            style={{
                              fontSize: 16,
                              color: 'var(--color-text-primary)',
                              width: '100%',
                              border: '1px solid var(--color-border)',
                              borderRadius: 'var(--radius-md)',
                              padding: 'var(--space-sm) var(--space-md)',
                              background: 'var(--color-surface)',
                              boxSizing: 'border-box',
                            }}
                          />
                        </div>

                        <div>
                          <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-primary)', marginBottom: 6 }}>
                            Notes
                          </div>
                          <textarea
                            value={editNotes}
                            onChange={e => setEditNotes(e.target.value)}
                            rows={3}
                            style={{
                              fontSize: 16,
                              color: 'var(--color-text-primary)',
                              width: '100%',
                              border: '1px solid var(--color-border)',
                              borderRadius: 'var(--radius-md)',
                              padding: 'var(--space-sm) var(--space-md)',
                              background: 'var(--color-surface)',
                              resize: 'vertical',
                              boxSizing: 'border-box',
                            }}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => handleMarkDone(appt)}
                          disabled={apptSaving}
                          style={{
                            width: '100%',
                            background: 'var(--color-navy)',
                            color: 'white',
                            fontSize: 16,
                            fontWeight: 600,
                            borderRadius: 'var(--radius-lg)',
                            height: 52,
                            border: 'none',
                            cursor: 'pointer',
                          }}
                        >
                          {apptSaving ? 'Saving…' : 'Mark as Done Today'}
                        </button>

                        <div style={{ display: 'flex', gap: 'var(--space-sm)' }}>
                          <button
                            type="button"
                            onClick={() => handleSaveAppt(appt)}
                            disabled={apptSaving}
                            style={{
                              flex: 1,
                              background: 'var(--color-navy)',
                              color: 'white',
                              borderRadius: 'var(--radius-lg)',
                              height: 44,
                              fontSize: 16,
                              fontWeight: 600,
                              border: 'none',
                              cursor: 'pointer',
                            }}
                          >
                            {apptSaving ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            style={{
                              flex: 1,
                              background: 'var(--color-surface)',
                              color: 'var(--color-text-primary)',
                              border: '1px solid var(--color-border)',
                              borderRadius: 'var(--radius-lg)',
                              height: 44,
                              fontSize: 16,
                              cursor: 'pointer',
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })
            )}

            {/* ── VACCINATIONS ─────────────────────────────────── */}
            {vaccList.length > 0 && (
              <>
                <div style={{
                  fontSize: 14,
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                  color: 'var(--color-text-secondary)',
                  paddingLeft: 4,
                  marginTop: 16,
                  marginBottom: 8,
                }}>
                  Vaccinations
                </div>
                {vaccList.map(vacc => {
                  const isEditing = editingId === vacc.id
                  const status = vaccinationStatus(vacc, todayStr())
                  const vaccName = VACC_LABELS[vacc.appointment_type] ?? vacc.appointment_type
                  return (
                    <div
                      key={vacc.id}
                      style={{
                        marginBottom: 8,
                        background: 'var(--color-surface)',
                        border: '1px solid var(--color-border)',
                        borderLeft: isEditing ? '4px solid var(--color-amber)' : '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-lg)',
                        boxShadow: 'var(--shadow-card)',
                      }}
                    >
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => startEdit(vacc)}
                          style={{
                            width: '100%',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: 0,
                            textAlign: 'left',
                            display: 'flex',
                            alignItems: 'center',
                            minHeight: 72,
                            paddingLeft: 'var(--space-lg)',
                            paddingRight: 'var(--space-lg)',
                            gap: 12,
                            boxSizing: 'border-box',
                          }}
                        >
                          <div style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            background: 'var(--color-border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}>
                            <Syringe size={20} color="var(--color-text-secondary)" />
                          </div>

                          <div style={{ flexGrow: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                              {vaccName}
                            </div>
                            {vacc.doses_in_series != null && vacc.doses_in_series > 1 && (
                              <div style={{ fontSize: 16, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                                Dose {vacc.doses_received ?? 0} of {vacc.doses_in_series} complete
                              </div>
                            )}
                          </div>

                          <span style={{ fontSize: 14, fontWeight: 600, color: status.color, flexShrink: 0, textAlign: 'right' }}>
                            {status.label}
                          </span>
                        </button>
                      )}

                      {isEditing && (
                        <div style={{
                          padding: 'var(--space-lg)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 'var(--space-md)',
                        }}>
                          <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                            {vaccName}
                          </div>

                          <div>
                            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-primary)', marginBottom: 6 }}>
                              Last Completed
                            </div>
                            <input
                              type="date"
                              value={editLastCompleted}
                              onChange={e => {
                                setEditLastCompleted(e.target.value)
                                if (e.target.value && vacc.interval_months != null) {
                                  setEditNextDue(addMonths(e.target.value, vacc.interval_months))
                                }
                              }}
                              style={{
                                fontSize: 16,
                                color: 'var(--color-text-primary)',
                                width: '100%',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-md)',
                                padding: 'var(--space-sm) var(--space-md)',
                                background: 'var(--color-surface)',
                                boxSizing: 'border-box',
                              }}
                            />
                          </div>

                          <div>
                            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-primary)', marginBottom: 2 }}>
                              Next Due
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 6 }}>
                              (Auto-computed, overridable)
                            </div>
                            <input
                              type="datetime-local"
                              value={editNextDue}
                              onChange={e => setEditNextDue(e.target.value)}
                              style={{
                                fontSize: 16,
                                color: 'var(--color-text-primary)',
                                width: '100%',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-md)',
                                padding: 'var(--space-sm) var(--space-md)',
                                background: 'var(--color-surface)',
                                boxSizing: 'border-box',
                              }}
                            />
                          </div>

                          <div>
                            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-primary)', marginBottom: 6 }}>
                              Notes
                            </div>
                            <textarea
                              value={editNotes}
                              onChange={e => setEditNotes(e.target.value)}
                              rows={3}
                              style={{
                                fontSize: 16,
                                color: 'var(--color-text-primary)',
                                width: '100%',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-md)',
                                padding: 'var(--space-sm) var(--space-md)',
                                background: 'var(--color-surface)',
                                resize: 'vertical',
                                boxSizing: 'border-box',
                              }}
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => handleMarkDone(vacc)}
                            disabled={apptSaving}
                            style={{
                              width: '100%',
                              background: 'var(--color-navy)',
                              color: 'white',
                              fontSize: 16,
                              fontWeight: 600,
                              borderRadius: 'var(--radius-lg)',
                              height: 52,
                              border: 'none',
                              cursor: 'pointer',
                            }}
                          >
                            {apptSaving ? 'Saving…' : 'Mark as Done Today'}
                          </button>

                          <div style={{ display: 'flex', gap: 'var(--space-sm)' }}>
                            <button
                              type="button"
                              onClick={() => handleSaveAppt(vacc)}
                              disabled={apptSaving}
                              style={{
                                flex: 1,
                                background: 'var(--color-navy)',
                                color: 'white',
                                borderRadius: 'var(--radius-lg)',
                                height: 44,
                                fontSize: 16,
                                fontWeight: 600,
                                border: 'none',
                                cursor: 'pointer',
                              }}
                            >
                              {apptSaving ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              style={{
                                flex: 1,
                                background: 'var(--color-surface)',
                                color: 'var(--color-text-primary)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-lg)',
                                height: 44,
                                fontSize: 16,
                                cursor: 'pointer',
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}

            <SignOutButton hasUnsaved={hasUnsaved} />

          </div>
        )}

        {/* ── EXPLORE TAB ──────────────────────────────────────── */}
        {activeTab === 'explore' && <ExploreTab />}

        {/* ── DASHBOARD TAB ────────────────────────────────────── */}
        {activeTab === 'dashboard' && (() => {
          const allEntries = (() => {
            const without = dashEntries.filter(e => e.date !== currentDate)
            return [entry, ...without].sort((a, b) => (a.date < b.date ? 1 : -1))
          })()

          const entriesWithData = allEntries.filter(
            e => e.sleep.hrv != null || e.sleep.duration_min != null || e.sleep.rested != null
          )

          const chart30 = allEntries.slice(0, 30).reverse()
          const hasEnoughData = entriesWithData.length >= 2

          const tlResult  = computeTrainingLoad(allEntries)
          const tlHistory = computeTrainingLoadHistory(chart30)

          const sleepData = chart30.map(e => ({ date: chartDate(e.date), value: durationToH(e.sleep.duration_min) }))
          // Independent 30-day date range for nutrition charts — not derived from
          // dashEntries/chart30 so bars appear even when daily_entries has no row for
          // that date (all new nutrition data lives in daily_nutrition_summary only).
          // Dates generated via Date.UTC arithmetic + .slice(0,10): purely UTC, no
          // local-timezone shift. currentDate is already a UTC YYYY-MM-DD string so
          // the arithmetic is consistent end-to-end with no round-trip through new Date().
          const nutritionChart30 = (() => {
            const [y, m, d] = currentDate.split('-').map(Number)
            const dates: string[] = []
            for (let i = 29; i >= 0; i--) {
              dates.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10))
            }
            return dates
          })()
          const proteinData = nutritionChart30.map(date => ({
            date: chartDate(date),
            value: nutritionSummaries[date]?.protein != null
              ? Math.round(nutritionSummaries[date].protein as number)
              : null,
          }))
          const fiberData = nutritionChart30.map(date => ({
            date: chartDate(date),
            value: nutritionSummaries[date]?.fiber != null
              ? Math.round(nutritionSummaries[date].fiber as number)
              : null,
          }))
          const trainingData = chart30.map(e => ({
            date: chartDate(e.date),
            value: e.training.sessions.length > 0
              ? e.training.sessions.reduce((sum, s) => sum + s.duration_min, 0)
              : null,
          }))

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 32 }}>

              {/* Header */}
              <div style={{ paddingTop: 8 }}>
                <h1 style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 4 }}>
                  Dashboard
                </h1>
                <p style={{ fontSize: 13, color: 'var(--color-text-dim)' }}>
                  Today · {new Date(currentDate + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                </p>
              </div>

              {/* No data message */}
              {!hasEnoughData && (
                <div style={{ padding: '20px 16px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, textAlign: 'center' }}>
                  <div style={{ fontSize: 28, marginBottom: 8 }}>📈</div>
                  <p style={{ fontSize: 14, color: 'var(--color-text-primary)', fontWeight: 500, marginBottom: 4 }}>
                    Keep logging — trends coming soon
                  </p>
                  <p style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                    Log sleep data on at least 2 days to see your 7-day trends.
                  </p>
                </div>
              )}

              {/* Trend charts */}
              {hasEnoughData && (
                <>
                  {/* Training Load expandable card */}
                  {(() => {
                    const n = tlHistory.length
                    const PAD_X = 8, PAD_Y = 8, CHART_W = 280, TL_H = 44
                    const maxR = Math.max(...tlHistory.map(p => p.ratio ?? 0), 1.6)
                    const xOf = (i: number) => n <= 1 ? PAD_X : PAD_X + (i / (n - 1)) * (CHART_W - 2 * PAD_X)
                    const yOf = (v: number) => PAD_Y + TL_H * (1 - v / maxR)
                    const opt_y1 = yOf(1.3), opt_y2 = yOf(0.8)
                    const isExpanded  = dashTlExpanded || trainingLoadExpanded
                    const dotColor    = zoneDisplayColor(tlResult.ratio)
                    const tickPct     = tlResult.ratio != null ? Math.min(tlResult.ratio, 2.0) / 2.0 * 100 : null

                    return (
                      <div style={{ background: 'var(--color-navy)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-lg)', boxShadow: 'var(--shadow-card)' }}>
                        {/* Collapsed header row */}
                        <button
                          type="button"
                          onClick={() => {
                            const effectivelyExpanded = dashTlExpanded || trainingLoadExpanded
                            setTrainingLoadExpanded(false)
                            setDashTlExpanded(!effectivelyExpanded)
                          }}
                          style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 'var(--space-xs)' }}
                        >
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-amber)', marginBottom: 2 }}>TRAINING LOAD</div>
                            <span style={{ fontSize: 18, fontWeight: 600, color: '#FFFFFF' }}>
                              {tlResult.status}
                            </span>
                          </div>
                          <div style={{ width: 10, height: 10, borderRadius: '50%', background: dotColor, flexShrink: 0 }} />
                          <svg
                            width="18" height="18" viewBox="0 0 18 18" fill="none"
                            style={{ flexShrink: 0, marginLeft: 'var(--space-xs)', opacity: 0.7, transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 200ms ease' }}
                          >
                            <path d="M5 7l4 4 4-4" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>

                        {/* Expanded content */}
                        {isExpanded && (
                          <>
                            <div style={{ height: 1, background: 'rgba(255,255,255,0.15)', margin: 'var(--space-md) 0' }} />

                            {tlResult.status === 'Establishing baseline' ? (
                              <>
                                <div style={{ fontSize: 40, fontWeight: 800, color: '#FFFFFF', textAlign: 'right' }}>—</div>
                                <div style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.6)', textAlign: 'right' }}>Establishing baseline</div>
                              </>
                            ) : (
                              <>
                                {/* Sub-metric boxes */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-sm)', marginBottom: 'var(--space-md)' }}>
                                  <div style={{ background: 'rgba(255,255,255,0.08)', borderRadius: 'var(--radius-md)', padding: 'var(--space-sm) var(--space-md)' }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginBottom: 4 }}>ACUTE TSU</div>
                                    <div style={{ fontSize: 24, fontWeight: 700, color: '#FFFFFF' }}>{tlResult.acute ?? '—'}</div>
                                  </div>
                                  <div style={{ background: 'rgba(255,255,255,0.08)', borderRadius: 'var(--radius-md)', padding: 'var(--space-sm) var(--space-md)' }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginBottom: 4 }}>CHRONIC TSU</div>
                                    <div style={{ fontSize: 24, fontWeight: 700, color: '#FFFFFF' }}>{tlResult.chronic ?? '—'}</div>
                                  </div>
                                </div>

                                {/* Ratio bar */}
                                <div style={{ marginTop: 'var(--space-md)' }}>
                                  <div style={{ height: 12, borderRadius: 'var(--radius-full)', background: 'linear-gradient(to right, var(--color-amber) 0% 30%, #6DBF8A 30% 40%, var(--color-status-optimal) 40% 65%, var(--color-amber) 65% 75%, var(--color-status-low) 75% 100%)', position: 'relative' }}>
                                    {tickPct != null && (
                                      <div style={{ position: 'absolute', left: `${tickPct}%`, top: '50%', transform: 'translate(-50%, -50%)', width: 3, height: 20, background: dotColor, borderRadius: 2 }} />
                                    )}
                                  </div>
                                  <div style={{ position: 'relative', height: 18, marginTop: 2 }}>
                                    {[{ v: 0.6, pct: 30 }, { v: 0.8, pct: 40 }, { v: 1.3, pct: 65 }, { v: 1.5, pct: 75 }].map(({ v, pct }) => (
                                      <span key={v} style={{ position: 'absolute', left: `${pct}%`, transform: 'translateX(-50%)', fontSize: 12, color: 'rgba(255,255,255,0.5)' }}>{v}</span>
                                    ))}
                                  </div>
                                </div>

                                {/* Ratio value */}
                                <div style={{ textAlign: 'right', marginTop: 'var(--space-sm)' }}>
                                  {tlResult.ratio != null ? (
                                    <span style={{ fontSize: 40, fontWeight: 800, color: dotColor }}>{tlResult.ratio.toFixed(2)}</span>
                                  ) : (
                                    <>
                                      <div style={{ fontSize: 40, fontWeight: 800, color: '#FFFFFF' }}>—</div>
                                      <div style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.6)' }}>Establishing baseline</div>
                                    </>
                                  )}
                                </div>

                                {/* 30-day trend line */}
                                {n >= 2 ? (
                                  <div style={{ marginTop: 'var(--space-md)' }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginBottom: 4 }}>30-DAY TREND</div>
                                    <svg viewBox={`0 0 ${CHART_W} ${PAD_Y * 2 + TL_H}`} width="100%" height="80" style={{ display: 'block' }}>
                                      <defs>
                                        <clipPath id="dashTlClip">
                                          <rect x={PAD_X} y={PAD_Y} width={CHART_W - 2 * PAD_X} height={TL_H} />
                                        </clipPath>
                                      </defs>
                                      <rect x={PAD_X} y={opt_y1} width={CHART_W - 2 * PAD_X} height={Math.max(0, opt_y2 - opt_y1)} fill="rgba(255,255,255,0.08)" clipPath="url(#dashTlClip)" />
                                      {tlHistory.slice(1).map((pt, i) => {
                                        const prev = tlHistory[i]
                                        return (
                                          <line key={pt.date}
                                            x1={xOf(i).toFixed(1)} y1={yOf(prev.ratio ?? 0).toFixed(1)}
                                            x2={xOf(i + 1).toFixed(1)} y2={yOf(pt.ratio ?? 0).toFixed(1)}
                                            stroke="var(--color-amber)" strokeWidth="2" strokeLinecap="round"
                                          />
                                        )
                                      })}
                                    </svg>
                                  </div>
                                ) : (
                                  <div style={{ height: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 'var(--space-md)' }}>
                                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)' }}>Not enough data yet</span>
                                  </div>
                                )}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })()}

                  {/* Sleep — 30 Days */}
                  <ChartCard title="Sleep — 30 Days">
                    <BarChart2T data={sleepData} target={7.5} targetLabel="7.5h" />
                  </ChartCard>

                  {/* Protein — 30 Days */}
                  <ChartCard title="Protein — 30 Days">
                    <BarChart2T data={proteinData} target={130} targetLabel="130g" />
                  </ChartCard>

                  {/* Fiber — 30 Days */}
                  <ChartCard title="Fiber — 30 Days">
                    <BarChart2T data={fiberData} target={30} targetLabel="30g" />
                  </ChartCard>

                  {/* Training minutes */}
                  <ChartCard title="Training minutes — 30 Days">
                    <BarChart2T data={trainingData} target={60} targetLabel="60min" />
                  </ChartCard>
                </>
              )}

              {/* History section */}
              <div>
                <div style={{ marginBottom: 'var(--space-sm)' }}>
                  <h2 style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                    HISTORY
                  </h2>
                </div>

                {historyError && (
                  <p style={{ fontSize: 14, color: 'var(--color-danger)' }}>{historyError}</p>
                )}

                {historyLoading ? (
                  <div style={{ paddingTop: 40, textAlign: 'center', fontSize: 10, letterSpacing: '0.2em', color: 'var(--color-text-dim)' }}>
                    LOADING
                  </div>
                ) : historyEntries.length === 0 ? (
                  <div style={{ padding: '40px 16px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, textAlign: 'center' }}>
                    <div style={{ fontSize: 28, marginBottom: 8 }}>📓</div>
                    <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', fontWeight: 500 }}>No entries yet</p>
                    <p style={{ fontSize: 13, color: 'var(--color-text-dim)', marginTop: 4 }}>Start logging on the Today tab.</p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {historyEntries.map(e => (
                      <HistoryRow
                        key={e.date}
                        entry={e}
                        onSelectDate={(date) => { setCurrentDate(date); setActiveTab('today') }}
                      />
                    ))}
                  </div>
                )}
              </div>

            </div>
          )
        })()}


      </main>

      {/* ── Bottom tab bar ───────────────────────────────────────── */}
      <nav
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          height: 72,
          background: 'var(--color-navy)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-around',
          zIndex: 50,
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'today' && activeTab === 'today') loadDay(currentDate)
                setActiveTab(id)
              }}
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  ...(active
                    ? {
                        background: '#FFFFFF',
                        borderRadius: 'var(--radius-full)',
                        padding: '6px 16px',
                        color: 'var(--color-navy)',
                      }
                    : {
                        color: '#FFFFFF',
                        opacity: 0.6,
                        padding: '6px 16px',
                      }),
                }}
              >
                <Icon />
                <span
                  style={{
                    fontSize: 'var(--fs-label)',
                    fontWeight: 'var(--fw-medium)',
                    fontFamily: 'Manrope, sans-serif',
                    letterSpacing: '0.01em',
                    lineHeight: 1,
                  }}
                >
                  {label}
                </span>
              </div>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
