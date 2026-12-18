import { ApiError, apiFetch } from "./api-client"

export interface CreatorProfile {
  id: string
  userId: string
  displayName: string
  slug: string
  bio: string | null
  avatarUrl: string | null
  genre: string | null
  location: string | null
  isVerified: boolean
  createdAt: string
  updatedAt: string
}

const CACHE_TTL_MS = 60_000
const cache = new Map<string, { promise: Promise<CreatorProfile>; expiresAt: number }>()

export function getCreatorBySlug(slug: string): Promise<CreatorProfile> {
  const key = slug.trim().toLowerCase()
  if (!key) return Promise.reject(new ApiError(400, "Creator slug is required"))

  const cached = cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.promise

  const promise = apiFetch<CreatorProfile>(`/api/creators/${encodeURIComponent(key)}`)
  cache.set(key, { promise, expiresAt: Date.now() + CACHE_TTL_MS })
  // Never keep a failed request in the cache.
  promise.catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key)
  })
  return promise
}

/** Call after a profile edit so the next read hits the network. */
export function invalidateCreator(slug: string): void {
  cache.delete(slug.trim().toLowerCase())
}
