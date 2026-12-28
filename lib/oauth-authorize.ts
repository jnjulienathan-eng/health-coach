// lib/oauth-authorize.ts
//
// The checks on a connector's authorize request. Run twice: by the approval
// page (app/oauth/authorize/page.tsx) and again by the Allow or Cancel that
// follows it (app/oauth/authorize/decision/route.ts).

import { verifyClientId } from '@/lib/mcp-auth'

export interface AuthorizeRequest {
  clientId: string
  redirectUri: string
  codeChallenge: string
  state?: string
  resource?: string
  scope?: string
}

export type AuthorizeCheck =
  // The redirect_uri can't be trusted: say so here, send nothing anywhere.
  | { kind: 'refused'; message: string }
  // The redirect_uri is registered, so the client is told what is wrong.
  | { kind: 'error'; location: string }
  | { kind: 'ok'; request: AuthorizeRequest }

export function clientRedirect(redirectUri: string, state: string | undefined, values: Record<string, string>): string {
  const target = new URL(redirectUri)
  for (const [key, value] of Object.entries(values)) target.searchParams.set(key, value)
  if (state) target.searchParams.set('state', state)
  return target.toString()
}

// The site that receives access, as shown to Julie. App links such as
// "someapp:/callback" have no host, so the link type is shown instead.
export function receivingHost(redirectUri: string): string {
  const url = new URL(redirectUri)
  return url.host || url.protocol
}

export async function checkAuthorizeRequest(params: URLSearchParams): Promise<AuthorizeCheck> {
  const clientId = params.get('client_id')
  const redirectUri = params.get('redirect_uri')
  const state = params.get('state') ?? undefined

  if (!clientId) return { kind: 'refused', message: 'Missing client_id.' }
  if (!redirectUri) return { kind: 'refused', message: 'Missing redirect_uri.' }

  // client_id and redirect_uri are validated together, before anything is
  // redirected to: an unregistered or forged redirect_uri must never receive
  // a code, so errors past this point are safe to deliver via redirect.
  const client = await verifyClientId(clientId)
  if (!client) return { kind: 'refused', message: 'Unknown or invalid client_id.' }
  if (!client.redirectUris.includes(redirectUri)) {
    return { kind: 'refused', message: 'redirect_uri does not match a URI registered for this client.' }
  }
  if (!URL.canParse(redirectUri)) return { kind: 'refused', message: 'redirect_uri is not a valid address.' }

  const error = (code: string, description: string): AuthorizeCheck =>
    ({ kind: 'error', location: clientRedirect(redirectUri, state, { error: code, error_description: description }) })

  if (params.get('response_type') !== 'code') {
    return error('unsupported_response_type', 'Only response_type=code is supported.')
  }
  const codeChallenge = params.get('code_challenge')
  if (!codeChallenge) return error('invalid_request', 'Missing code_challenge (PKCE is required).')
  if (params.get('code_challenge_method') !== 'S256') {
    return error('invalid_request', 'Only code_challenge_method=S256 is supported.')
  }

  return {
    kind: 'ok',
    request: {
      clientId,
      redirectUri,
      codeChallenge,
      state,
      resource: params.get('resource') ?? undefined,
      scope: params.get('scope') ?? undefined,
    },
  }
}
