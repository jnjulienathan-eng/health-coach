// lib/access.ts
//
// The complete list of what answers without a sign-in. proxy.ts refuses
// everything that isn't here, so a new page or route is closed until someone
// adds it. Paths and methods must match exactly: no patterns, no "contains a
// dot". The one prefix is /_next/static/, whose file names change every build.
//
// lib/access.test.ts keeps its own copy of this list on purpose: opening
// something up means changing both. BODYCIPHER.md (LOGIN) lists it too.

type Methods = readonly string[]

const READ: Methods = ['GET', 'HEAD']

// Need no key. Refused as well while the sign-in settings are missing.
const OPEN = new Map<string, Methods>([
  ['/login', READ],
  ['/api/login', ['POST']],

  // Files the browser fetches for the login page, the home screen icon and
  // notifications.
  ['/favicon.ico', READ],
  ['/apple-touch-icon.png', READ],
  ['/manifest.json', READ],
  ['/sw.js', READ],

  // Connector sign-in: Claude's servers call these before they hold a token.
  // They give nothing away: a token needs a code, and only /oauth/authorize/decision,
  // which needs the session, issues one.
  ['/.well-known/oauth-authorization-server', ['GET', 'OPTIONS']],
  ['/.well-known/oauth-protected-resource', ['GET', 'OPTIONS']],
  ['/.well-known/oauth-protected-resource/api/mcp', ['GET', 'OPTIONS']],
  ['/oauth/register', ['POST', 'OPTIONS']],
  ['/oauth/token', ['POST', 'OPTIONS']],
])

// Check their own secret in the route. These keep working when the sign-in
// settings are missing.
const OWN_KEY = new Map<string, Methods>([
  ['/api/health-import', ['POST']],
  ['/api/cgm-import', ['GET']],
  ['/api/notifications/check-morning', ['GET']],
  ['/api/notifications/check-evening', ['GET']],
  ['/api/oura/sync', ['GET']],
  ['/api/oura/backfill', ['GET']],
  ['/api/oura/webhook', ['GET', 'POST']],
  ['/api/mcp', ['GET', 'POST', 'DELETE']],
])

// What the MCP tools in app/api/[transport]/route.ts call. Accepted with the
// right x-mcp-secret in place of a session.
const MCP_INTERNAL = new Map<string, Methods>([
  ['/api/nutrition/meal/quick-log', ['POST']],
  ['/api/nutrition/recipe/quick-import', ['POST']],
  ['/api/nutrition/recipe', ['GET', 'DELETE']],
  ['/api/nutrition/day', ['GET']],
  ['/api/nutrition/meal', ['DELETE']],
])

// File names as the build writes them (%5B and %5D are square brackets).
const NEXT_STATIC = /^\/_next\/static\/(?:[\w.~-]|%5B|%5D)+(?:\/(?:[\w.~-]|%5B|%5D)+)*$/

export type Access = 'open' | 'own-key' | 'mcp-internal' | 'session'

export function accessFor(pathname: string, method: string): Access {
  const listed = (list: Map<string, Methods>) => list.get(pathname)?.includes(method) ?? false
  if (listed(OPEN)) return 'open'
  if (READ.includes(method) && NEXT_STATIC.test(pathname) && !pathname.includes('..')) return 'open'
  if (listed(OWN_KEY)) return 'own-key'
  if (listed(MCP_INTERNAL)) return 'mcp-internal'
  return 'session'
}
