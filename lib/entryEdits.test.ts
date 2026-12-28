import { describe, expect, it } from 'vitest'
import { hasUnsavedEdits, keepUnsavedEdits } from './entryEdits'
import { emptyEntry } from './types'

describe('unsaved edits', () => {
  const base = emptyEntry('2026-12-28')
  const local = { ...base, hydration_ml: 1500 }

  it('are noticed, and gone once saved', () => {
    expect(hasUnsavedEdits(base, { ...base })).toBe(false)
    expect(hasUnsavedEdits(base, local)).toBe(true)
    expect(hasUnsavedEdits(local, local)).toBe(false)
    expect(hasUnsavedEdits(null, local)).toBe(false)
  })

  it('survive a reload of the same date, next to newer data from elsewhere', () => {
    const fresh = { ...base, active_calories: 420, hydration_ml: 500 }
    expect(keepUnsavedEdits(base, local, fresh)).toEqual({ ...base, active_calories: 420, hydration_ml: 1500 })
  })

  it('never move to another date', () => {
    const other = emptyEntry('2026-12-29')
    expect(keepUnsavedEdits(base, local, other)).toBe(other)
  })
})
