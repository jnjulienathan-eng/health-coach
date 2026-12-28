'use client'

import { useState } from 'react'

// hasUnsaved is asked at the moment of the tap.
export default function SignOutButton({ hasUnsaved }: { hasUnsaved: () => boolean }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function signOut() {
    if (hasUnsaved() && !window.confirm('You have changes you haven’t saved. Sign out and lose them?')) return
    setBusy(true)
    setFailed(false)
    const res = await fetch('/api/logout', { method: 'POST', cache: 'no-store' }).catch(() => null)
    // 401: already signed out.
    if (res?.ok || res?.status === 401) { window.location.replace('/login'); return }
    setBusy(false)
    setFailed(true)
  }

  return (
    <div className="sign-out">
      <button type="button" className="sign-out__button" onClick={signOut} disabled={busy}>
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
      {failed && <div className="login-form__error" role="alert">Couldn&apos;t sign out. Try again.</div>}
    </div>
  )
}
