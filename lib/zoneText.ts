// Text, search and the "Since" field for switching time zone. Pure.

import { zoneDate, zoneParts, zoneWallClockToUtc, type TimeZonePeriod } from './localTime'

// "America/Los_Angeles" → "Los Angeles"
export function cityName(zone: string): string {
  return zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ')
}

// "America/Argentina/Buenos_Aires" → "America, Argentina"
export function regionName(zone: string): string {
  return zone.split('/').slice(0, -1).join(', ').replaceAll('_', ' ')
}

// Zones are named after one city each; these are other places people look for.
const ALSO_KNOWN_AS: Record<string, string> = {
  'America/Los_Angeles': 'San Francisco San Diego Seattle Las Vegas California Pacific',
  'America/Denver':      'Salt Lake City Colorado Mountain',
  'America/Chicago':     'Austin Dallas Houston New Orleans Texas Central',
  'America/New_York':    'Boston Miami Washington Philadelphia Atlanta Eastern',
  'America/Toronto':     'Montreal Ottawa',
  'America/Sao_Paulo':   'Rio de Janeiro Brazil',
  'Europe/Berlin':       'Munich Hamburg Frankfurt Cologne Germany',
  'Europe/London':       'Edinburgh Manchester England Scotland UK',
  'Europe/Paris':        'Nice Lyon France',
  'Europe/Madrid':       'Barcelona Mallorca Seville Spain',
  'Atlantic/Canary':     'Tenerife Gran Canaria Lanzarote Fuerteventura',
  'Europe/Rome':         'Milan Florence Venice Sardinia Sicily Italy',
  'Europe/Zurich':       'Geneva Basel Switzerland',
  'Europe/Lisbon':       'Porto Algarve Portugal',
  'Europe/Athens':       'Crete Greece',
  'Europe/Kiev':         'Kyiv Ukraine',
  'Asia/Calcutta':       'Kolkata Mumbai Delhi Bangalore India',
  'Asia/Kolkata':        'Calcutta Mumbai Delhi Bangalore India',
  'Asia/Saigon':         'Ho Chi Minh Hanoi Vietnam',
  'Asia/Katmandu':       'Kathmandu Nepal',
  'Asia/Dubai':          'Abu Dhabi Emirates',
  'Asia/Tokyo':          'Kyoto Osaka Japan',
  'Asia/Shanghai':       'Beijing China',
  'Asia/Makassar':       'Bali',
  'Asia/Bangkok':        'Phuket Thailand',
  'Africa/Johannesburg': 'Cape Town South Africa',
  'Pacific/Honolulu':    'Hawaii Maui',
}

function plain(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_/,]+/g, ' ')
}

// Every word typed must start a word of the zone's name or its other names.
export function searchZones(zones: readonly string[], query: string): string[] {
  const words = plain(query).split(' ').filter(Boolean)
  if (words.length === 0) return [...zones]
  return zones.filter(z => {
    const text = plain(`${z} ${ALSO_KNOWN_AS[z] ?? ''}`).split(' ')
    return words.every(w => text.some(t => t.startsWith(w)))
  })
}

// Zones to choose from: the ones already used (latest first), then the rest.
export function zoneChoices(periods: readonly TimeZonePeriod[]): string[] {
  let all: string[] = []
  try { all = Intl.supportedValuesOf('timeZone') } catch { /* older browser: used zones only */ }
  const rest = all.filter(z => z.includes('/') && !z.startsWith('Etc/')).sort((a, b) => cityName(a).localeCompare(cityName(b), 'en'))
  return [...new Set([...periods.map(p => p.time_zone).reverse(), ...rest])]
}

// "Sat 26 Dec, 12:00" — an instant on the clock of a zone.
export function formatInZone(zone: string, d: Date): string {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' }).format(d)
  return `${day.replace(',', '')}, ${clock(zone, d)}`
}

function clock(zone: string, d: Date): string {
  const p = zoneParts(zone, d)
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}

// Value for <input type="datetime-local">, on the clock of a zone.
export function toInputValue(zone: string, d: Date): string {
  return `${zoneDate(zone, d)}T${clock(zone, d)}`
}

// Reads the "Since" field in the new zone. null means "now", which the server
// fills in, so startsAt is left out.
export function readSince(value: string | null, zone: string, periods: readonly TimeZonePeriod[], now: Date): { startsAt?: string; error?: string } {
  if (value === null) return {}
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value)
  if (!m) return { error: 'Pick a date and time.' }
  const start = zoneWallClockToUtc(zone, m[1], m[2])
  if (start.getTime() > now.getTime()) return { error: `That's still in the future in ${cityName(zone)}.` }
  const latest = periods[periods.length - 1]
  if (latest && start.getTime() <= Date.parse(latest.starts_at)) {
    return { error: `Pick a time after the last change (${formatInZone(zone, new Date(latest.starts_at))}).` }
  }
  return { startsAt: start.toISOString() }
}
