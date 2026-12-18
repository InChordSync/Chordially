function resolveApiBaseUrl(raw = process.env.EXPO_PUBLIC_API_URL): string {
  const url = raw?.trim().replace(/\/+$/, "") || (__DEV__ ? "http://localhost:4000" : "")
  if (!url) throw new Error("EXPO_PUBLIC_API_URL must be set in release builds")
  if (!__DEV__ && !/^https:\/\//i.test(url)) {
    throw new Error("EXPO_PUBLIC_API_URL must use https:// in release builds")
  }
  return url
}

const API_BASE_URL = resolveApiBaseUrl()

export class ApiError extends Error {
  status: number
  code?: string
  details?: unknown
  requestId?: string

  constructor(status: number, message: string, envelope?: unknown) {
    super(message)
    this.name = "ApiError"
    this.status = status
    const { code, details, requestId } = (envelope ?? {}) as Partial<ApiError>
    Object.assign(this, { code, details, requestId })
  }
}

let baseUrlOverride: string | undefined
export const setApiBaseUrl = (url?: string) => void (baseUrlOverride = url)
export const getApiBaseUrl = () => baseUrlOverride || API_BASE_URL
export function toUserMessage(error: unknown): string {
  const status = error instanceof ApiError ? error.status : 0
  if (status === 401) return "Please sign in to continue"
  if (status === 403) return "You do not have access to this"
  if (status === 404) return "Creator not found"
  if (status === 409) return "This was changed elsewhere. Refresh and try again"
  if (status === 429) return "Too many requests. Please wait and try again"
  return status ? "Something went wrong. Please try again" : "Check your connection and try again"
}

// Retries GETs up to twice on network errors, 429 and 502-504, honouring Retry-After (max 10s).
async function fetchWithRetry(url: string, options: RequestInit, attempt = 0): Promise<Response> {
  const canRetry = (options.method ?? "GET").toUpperCase() === "GET" && attempt < 2
  const response = await fetch(url, options).catch((error) => {
    if (!canRetry || options.signal?.aborted) throw error
    return null
  })
  if (response && (!canRetry || ![429, 502, 503, 504].includes(response.status))) return response
  const header = response?.headers?.get("Retry-After")
  const wait = header ? Number(header) * 1000 || Date.parse(header) - Date.now() : NaN
  const delay = wait >= 0 ? wait : 300 * 2 ** attempt * (1 + Math.random())
  if (response && delay > 10_000) return response
  await new Promise((resolve) => setTimeout(resolve, delay))
  return fetchWithRetry(url, options, attempt + 1)
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  parse: (data: unknown) => T = (data) => data as T
): Promise<T> {
  const response = await fetchWithRetry(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers: buildHeaders(options),
  })

  const data: unknown = await response.json().catch(() => undefined)

  if (!response.ok) {
    const message =
      data &&
      typeof data === "object" &&
      "error" in data &&
      data.error &&
      typeof data.error === "object" &&
      "message" in data.error &&
      typeof data.error.message === "string"
        ? data.error.message
        : "Something went wrong"

    throw new ApiError(response.status, message, (data as { error?: unknown } | null)?.error)
  }

  if (response.status === 204) return null as T
  if (data === undefined) throw new ApiError(response.status, "Invalid response from server")
  return parse(data)
}

function buildHeaders(options: RequestInit): Headers {
  const headers = new Headers(options.headers)
  if (!headers.has("Accept")) headers.set("Accept", "application/json")
  if (typeof options.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }
  return headers
}
