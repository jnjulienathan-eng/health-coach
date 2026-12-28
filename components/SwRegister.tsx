'use client'

import { useEffect } from 'react'

async function subscribeAndSend(registration: ServiceWorkerRegistration) {
  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  if (!vapidKey) return

  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: vapidKey,
  })

  const { endpoint, keys } = subscription.toJSON() as {
    endpoint: string
    keys: { p256dh: string; auth: string }
  }

  await fetch('/api/notifications/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint, p256dh: keys.p256dh, auth: keys.auth }),
  })
}

// Called from a button tap — iOS requires a user gesture before requestPermission().
// Returns the resulting permission so callers can update their UI state.
export async function enableNotifications(): Promise<NotificationPermission> {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return 'denied'
  const result = await Notification.requestPermission()
  if (result === 'granted') {
    const registration = await navigator.serviceWorker.ready
    await subscribeAndSend(registration)
  }
  return result
}

// Permission already granted: makes sure the server has this device's
// subscription. Called by App, which only mounts when signed in, so it never
// runs on the login page.
export async function renewSubscription(): Promise<void> {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return
  if (Notification.permission !== 'granted') return
  try {
    await subscribeAndSend(await navigator.serviceWorker.ready)
  } catch {
    // Tried again the next time the app opens.
  }
}

// Only registers the service worker: this runs on every page, signed in or not.
export default function SwRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('Notification' in window)) return

    navigator.serviceWorker.register('/sw.js').catch(() => {})
  }, [])

  return null
}
