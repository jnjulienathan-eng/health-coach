// Tells TimeZoneProvider that a request was refused because the sign-in ended,
// so that it can show the notice. Browser only.

export const SIGNED_OUT_EVENT = 'bodycipher:signed-out'

// Sent after signing in again from the notice: App loads the day again.
export const SIGNED_IN_EVENT = 'bodycipher:signed-in'

export function reportSignedOut() {
  window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
}
