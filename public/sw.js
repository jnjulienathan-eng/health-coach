self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {}
  const title = data.title || 'BodyCipher'
  const options = {
    body: data.body || '',
    icon: '/apple-touch-icon.png',
    badge: '/apple-touch-icon.png',
    tag: data.tag || 'bodycypher-notification',
    data: data.data || {},
    actions: data.actions || [],
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  if (event.action === 'confirm') {
    const tag = event.notification.tag
    event.waitUntil(
      fetch('/api/notifications/supplement-confirm', {
        method: 'POST',
        credentials: 'same-origin', // the sign-in cookie goes along
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag }),
      }).then((res) => {
        if (res.status !== 401) return
        return self.registration.showNotification("You're signed out", {
          body: "That wasn't saved. Open BodyCipher, sign in and log it there.",
          icon: '/apple-touch-icon.png',
          tag,
        })
      })
    )
  }
  // 'snooze' action: notification is already closed above — logic in a later session
})
