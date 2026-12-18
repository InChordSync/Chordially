import { AccessibilityInfo } from "react-native"

export interface Announcer {
  announce(message: string): void
  /** Drops any queued announcement. Call on unmount. */
  cancel(): void
}

/**
 * Screen reader announcements, at most one per `intervalMs`. The first message
 * goes out at once; messages arriving inside the window are collapsed so the
 * newest is spoken when the window ends, instead of talking over itself.
 */
export function createAnnouncer(
  intervalMs = 1500,
  send: (message: string) => void = (message) => AccessibilityInfo.announceForAccessibility(message),
  now: () => number = () => Date.now()
): Announcer {
  let lastSentAt = Number.NEGATIVE_INFINITY
  let queued: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function flush() {
    timer = null
    if (queued === null) return
    const message = queued
    queued = null
    lastSentAt = now()
    send(message)
  }

  return {
    announce(message) {
      const elapsed = now() - lastSentAt
      if (elapsed >= intervalMs) {
        lastSentAt = now()
        send(message)
        return
      }
      queued = message
      if (!timer) timer = setTimeout(flush, intervalMs - elapsed)
    },
    cancel() {
      queued = null
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
