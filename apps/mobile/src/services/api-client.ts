const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000"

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

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  parse: (data: unknown) => T = (data) => data as T
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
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
