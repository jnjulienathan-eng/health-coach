'use client'

// The password field and button. Used by the login page and, without leaving
// the app, by the "You're signed out" notice (components/SignedOutNotice.tsx).

import { useState } from 'react'

export default function LoginForm({ onSignedIn }: { onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    // Read from the form, because password managers don't always fire change events.
    const password = String(new FormData(e.currentTarget).get('password') ?? '')
    if (!password) { setError('Enter your password.'); return }
    setBusy(true)
    setError(null)
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
      cache: 'no-store',
    }).catch(() => null)
    if (res?.ok) { onSignedIn(); return }
    setBusy(false)
    setError(
      res === null ? 'No connection. Try again.'
        : res.status === 401 ? 'Wrong password. Try again.'
          : 'Sign-in isn’t working right now. Try again later.'
    )
  }

  return (
    <form className="login-form" method="post" action="/api/login" onSubmit={submit}>
      {/* Password managers save and fill a login only when it has a username. */}
      <input className="login-form__username" type="text" name="username" autoComplete="username" value="julie" readOnly tabIndex={-1} aria-hidden="true" />
      <label className="login-form__label" htmlFor="login-password">Password</label>
      <input
        id="login-password"
        className="login-form__input"
        type="password"
        name="password"
        autoComplete="current-password"
        aria-invalid={error !== null}
        aria-describedby={error ? 'login-error' : undefined}
      />
      {error && <div id="login-error" className="login-form__error" role="alert">{error}</div>}
      <button type="submit" className="btn-primary login-form__button" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  )
}
