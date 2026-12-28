// Keeps edits that aren't saved yet when an entry is loaded again. Pure.

import type { DailyEntry } from './types'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// Sections edited since the entry was loaded or last saved.
function editedKeys(base: DailyEntry, local: DailyEntry): (keyof DailyEntry)[] {
  return (Object.keys(local) as (keyof DailyEntry)[]).filter(k => !same(base[k], local[k]))
}

export function hasUnsavedEdits(base: DailyEntry | null, local: DailyEntry): boolean {
  return base !== null && base.date === local.date && editedKeys(base, local).length > 0
}

// The freshly loaded entry with the unsaved sections put back on top.
export function keepUnsavedEdits(base: DailyEntry | null, local: DailyEntry, fresh: DailyEntry): DailyEntry {
  if (base === null || base.date !== fresh.date || local.date !== fresh.date) return fresh
  return { ...fresh, ...Object.fromEntries(editedKeys(base, local).map(k => [k, local[k]])) }
}
