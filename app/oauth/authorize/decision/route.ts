// POST /oauth/authorize/decision — the Allow and Cancel buttons of the approval
// page. The request itself is still in the query string, and every check runs
// again here. This is the only place that issues an authorization code.

import { signAuthorizationCode } from '@/lib/mcp-auth'
import { checkAuthorizeRequest, clientRedirect } from '@/lib/oauth-authorize'

function refuse(status: number, message: string) {
  return Response.json({ error: 'invalid_request', error_description: message }, { status, headers: { 'Cache-Control': 'no-store' } })
}

// 303, so the browser follows with a GET. Not cached: the address
// holds the code.
function goTo(location: string) {
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } })
}

// Reached only when the sign-in ended just before Allow: after signing in again
// the browser comes back here. Show the approval page once more.
export function GET(req: Request) {
  return goTo(`/oauth/authorize${new URL(req.url).search}`)
}

export async function POST(req: Request) {
  // The session cookie isn't sent when another site posts here (SameSite=Lax).
  // This is a second lock on the same door.
  const origin = req.headers.get('origin')
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.get('host'))) {
    return refuse(403, 'This must be sent from the approval page.')
  }

  const check = await checkAuthorizeRequest(new URL(req.url).searchParams)
  if (check.kind === 'refused') return refuse(400, check.message)
  if (check.kind === 'error') return goTo(check.location)

  const { clientId, redirectUri, codeChallenge, state, resource, scope } = check.request
  const decision = (await req.formData().catch(() => null))?.get('decision')
  if (decision === 'cancel') {
    return goTo(clientRedirect(redirectUri, state, { error: 'access_denied', error_description: 'Access was not allowed.' }))
  }
  if (decision !== 'allow') return refuse(400, 'Choose Allow or Cancel.')

  const code = await signAuthorizationCode({ clientId, redirectUri, codeChallenge, resource, scope })
  return goTo(clientRedirect(redirectUri, state, { code }))
}
