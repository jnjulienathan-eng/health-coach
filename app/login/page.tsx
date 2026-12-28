import type { Metadata } from 'next'
import { safeNext } from '@/lib/safeNext'
import LoginScreen from '@/components/LoginScreen'

export const metadata: Metadata = { title: 'Sign in · BodyCipher' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  return <LoginScreen next={safeNext((await searchParams).next)} />
}
