export interface Page<T> {
  items: T[]
  nextCursor?: string
}

export function nextPageCursor<T>(page: Page<T>): string | undefined {
  return page.nextCursor
}

export function shouldPrefetch<T>(page: Page<T>, threshold: number): boolean {
  return page.items.length >= threshold && nextPageCursor(page) !== undefined
}
