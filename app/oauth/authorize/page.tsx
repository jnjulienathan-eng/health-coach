// GET /oauth/authorize — asks Julie whether a site may have access. proxy.ts
// makes sure she is signed in. This page never issues a code: only Allow does,
// in decision/route.ts. next.config.ts sends the headers that stop another
// site from framing it.

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { checkAuthorizeRequest, receivingHost } from '@/lib/oauth-authorize'

export const metadata: Metadata = { title: 'Allow access? · BodyCipher' }

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of [value ?? []].flat()) params.append(key, v)
  }

  const check = await checkAuthorizeRequest(params)
  if (check.kind === 'error') redirect(check.location)

  if (check.kind === 'refused') {
    return (
      <main className="login-page">
        <div className="login-card">
          <h1 className="login-card__title">This link doesn&apos;t work</h1>
          <p className="login-card__text">Nothing was shared. Start again from the app you want to connect.</p>
          <p className="login-card__text">{check.message}</p>
        </div>
      </main>
    )
  }

  return (
    <main className="login-page">
      <div className="login-card">
        <h1 className="login-card__title">Allow access to BodyCipher?</h1>
        <p className="login-card__text">This site will be able to read, add and delete your meals and recipes for a year:</p>
        <p className="login-card__host">{receivingHost(check.request.redirectUri)}</p>
        <p className="login-card__text">Only allow it if you just started connecting it yourself.</p>
        <form className="login-card__actions" method="post" action={`/oauth/authorize/decision?${params}`}>
          <button type="submit" className="btn-primary" name="decision" value="allow">Allow</button>
          <button type="submit" className="btn-secondary" name="decision" value="cancel">Cancel</button>
        </form>
      </div>
    </main>
  )
}
