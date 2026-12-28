'use client'

// Shown over the app when the sign-in has ended. Signing in happens right here,
// without leaving the page, so unsaved edits stay where they are.

import LoginForm from '@/components/LoginForm'

export default function SignedOutNotice({ onSignedIn }: { onSignedIn: () => void }) {
  return (
    <div className="signed-out" role="dialog" aria-modal="true" aria-labelledby="signed-out-title">
      <div className="login-card">
        <h2 id="signed-out-title" className="login-card__title">You&apos;re signed out</h2>
        <p className="login-card__text">Sign in to carry on. Anything you haven&apos;t saved is still here.</p>
        <LoginForm onSignedIn={onSignedIn} />
      </div>
    </div>
  )
}
