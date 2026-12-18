import { act, renderHook } from "@testing-library/react-native"
import { useImagePicker } from "../src/hooks/useImagePicker"
import { useProfileMediaPicker } from "../src/hooks/useProfileMediaPicker"
import { AVATAR_ASPECT, BANNER_ASPECT, PICKER_QUALITY } from "../src/lib/media-constraints"

const mockLaunchLibrary = jest.fn()

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
}))

const asset = { uri: "file:///a.png", width: 800, height: 800, fileSize: 1234 }

beforeEach(() => {
  jest.clearAllMocks()
  mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [asset] })
})

describe("image picker policy", () => {
  it("avatar picker uses the shared constants and strips EXIF", async () => {
    const { result } = renderHook(() => useImagePicker())
    await act(async () => {
      await result.current.pickImage()
    })
    expect(mockLaunchLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ aspect: AVATAR_ASPECT, quality: PICKER_QUALITY, exif: false })
    )
  })

  it("banner picker uses the banner ratio and strips EXIF", async () => {
    const { result } = renderHook(() => useProfileMediaPicker())
    await act(async () => {
      await result.current.pick("banner")
    })
    expect(mockLaunchLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ aspect: BANNER_ASPECT, quality: PICKER_QUALITY, exif: false })
    )
  })

  it("keeps dimensions and size and infers the type from the extension", async () => {
    const { result } = renderHook(() => useImagePicker())
    let picked: unknown
    await act(async () => {
      picked = await result.current.pickImage()
    })
    expect(picked).toEqual({
      uri: "file:///a.png",
      mimeType: "image/png",
      width: 800,
      height: 800,
      fileSize: 1234,
    })
  })

  it("fails clearly for an unsupported type", async () => {
    mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [{ ...asset, uri: "file:///a.bmp" }] })
    const { result } = renderHook(() => useProfileMediaPicker())
    let picked: unknown = "unset"
    await act(async () => {
      picked = await result.current.pick("avatar")
    })
    expect(picked).toBeNull()
    expect(result.current.error).toMatch(/not supported/)
  })
})
