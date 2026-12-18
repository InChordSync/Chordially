const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
}

export const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set(Object.values(MIME_BY_EXTENSION))

/** MIME type for a file name or URI by extension, or `null` when unknown. */
export function inferMimeType(nameOrUri: string | null | undefined): string | null {
  if (!nameOrUri) return null
  const path = nameOrUri.split(/[?#]/)[0] ?? ""
  const dot = path.lastIndexOf(".")
  if (dot === -1 || path.indexOf("/", dot) !== -1) return null
  return MIME_BY_EXTENSION[path.slice(dot + 1).toLowerCase()] ?? null
}

/**
 * Prefers the platform's MIME type; falls back to the extension of the file
 * name, then the URI. Returns `null` for anything unsupported so callers fail
 * clearly instead of mislabelling a PNG as JPEG.
 */
export function resolveMimeType(
  mimeType: string | null | undefined,
  fileName: string | null | undefined,
  uri: string
): string | null {
  if (mimeType) {
    const normalised = mimeType.toLowerCase()
    return SUPPORTED_IMAGE_MIME_TYPES.has(normalised) ? normalised : null
  }
  return inferMimeType(fileName) ?? inferMimeType(uri)
}

export const UNSUPPORTED_IMAGE_MESSAGE = "That image type is not supported. Choose a JPEG, PNG, WebP, GIF or HEIC photo."
