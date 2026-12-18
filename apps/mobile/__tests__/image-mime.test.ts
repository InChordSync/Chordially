import { inferMimeType, resolveMimeType } from "../src/lib/image-mime"

describe("inferMimeType", () => {
  it.each([
    ["photo.jpg", "image/jpeg"],
    ["photo.JPEG", "image/jpeg"],
    ["photo.png", "image/png"],
    ["photo.webp", "image/webp"],
    ["photo.gif", "image/gif"],
    ["photo.heic", "image/heic"],
    ["photo.heif", "image/heif"],
    ["file:///a/b/photo.png?token=1#x", "image/png"],
  ])("%s -> %s", (name, expected) => {
    expect(inferMimeType(name)).toBe(expected)
  })

  it("returns null for unknown or missing extensions", () => {
    expect(inferMimeType("photo.bmp")).toBeNull()
    expect(inferMimeType("file:///a.b/photo")).toBeNull()
    expect(inferMimeType(null)).toBeNull()
  })
})

describe("resolveMimeType", () => {
  it("prefers a supported platform type", () => {
    expect(resolveMimeType("image/png", "x.jpg", "file:///x.jpg")).toBe("image/png")
  })

  it("falls back to the file name, then the uri", () => {
    expect(resolveMimeType(undefined, "x.webp", "file:///y")).toBe("image/webp")
    expect(resolveMimeType(null, null, "file:///y.png")).toBe("image/png")
  })

  it("rejects unsupported types instead of defaulting to JPEG", () => {
    expect(resolveMimeType("image/bmp", null, "file:///x.bmp")).toBeNull()
    expect(resolveMimeType(undefined, null, "file:///x")).toBeNull()
  })
})
