'use client'

import LoginForm from '@/components/LoginForm'

export default function LoginScreen({ next }: { next: string }) {
  return (
    <main className="login-page">
      <div className="login-card">
        <h1 className="login-card__title">BodyCipher</h1>
        <p className="login-card__text">Decode your body.</p>
        {/* A full page load, so nothing from before the sign-in is reused. */}
        <LoginForm onSignedIn={() => window.location.replace(next)} />
      </div>
    </main>
  )
}
