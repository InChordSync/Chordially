/** Only same-app absolute paths are honoured as a post-sign-in destination: never an external URL. */
export function safeReturn(from: string | undefined | null): string {
  if (
    !from ||
    !from.startsWith('/') ||
    from.startsWith('//') ||
    from.startsWith('/sign-in') ||
    from.startsWith('/mfa')
  )
    return '/';
  return from;
}
