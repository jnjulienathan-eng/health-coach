// The browser never talks to Supabase. Its public key must not come back into
// the code, and clients are only created with the service role, on the server.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const sources = ['app', 'components', 'lib'].flatMap(dir =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && /\.(ts|tsx|js|jsx|mjs)$/.test(f.name) && !/\.test\.tsx?$/.test(f.name))
    .map(f => join(f.parentPath, f.name)))
  .concat(join(root, 'proxy.ts'))
  .map(path => ({ path: relative(root, path), text: readFileSync(path, 'utf8') }))

const PUBLIC_KEY = /ANON_KEY|PUBLISHABLE|sb_publishable_|createBrowserClient|supabase\/ssr/i
// A value import, as opposed to `import type` or only `SupabaseClient`.
const creates = (text: string) => /\bcreateClient\b/.test(text) || /import\s*\(\s*['"]@supabase|require\(\s*['"]@supabase/.test(text)

it('finds the source files', () => {
  expect(sources.length).toBeGreaterThan(80)
  expect(sources.map(s => s.path)).toContain('lib/db.ts')
})

it('no file mentions a public Supabase key', () => {
  expect(sources.filter(s => PUBLIC_KEY.test(s.text)).map(s => s.path)).toEqual([])
})

it('every file that creates a client is on this list and uses the service role', () => {
  const creators = sources.filter(s => creates(s.text))
  expect(creators.map(s => s.path).sort()).toEqual([
    'app/api/notifications/check-evening/route.ts',
    'app/api/notifications/check-morning/route.ts',
    'app/api/notifications/subscribe/route.ts',
    'app/api/notifications/supplement-confirm/route.ts',
    'lib/nutrition.ts',
  ])
  for (const { path, text } of creators) {
    expect(text.match(/createClient\(/g), path).toHaveLength(1)
    expect(text, path).toMatch(/const key = process\.env\.SUPABASE_SERVICE_ROLE_KEY\b/)
    expect(text, path).toMatch(/createClient\(url, key,/)
  }
})

it('no browser file loads the server’s database code', () => {
  const browser = sources.filter(s => /^\s*['"]use client['"]/.test(s.text))
  expect(browser.length).toBeGreaterThan(10)
  const server = /^import (?!type\b)[^;]*?from ['"](?:@\/lib\/|\.\.?\/(?:.*\/)?)(?:db|nutrition|timeZone|timeZoneChange|scores-server|oura)['"]/m
  expect(browser.filter(s => server.test(s.text)).map(s => s.path)).toEqual([])
})
