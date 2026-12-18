import { act, renderHook } from "@testing-library/react-native"
import { useProfileMediaPicker } from "../src/hooks/useProfileMediaPicker"

const mockRequestPermissions = jest.fn()
const mockLaunchLibrary = jest.fn()

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestPermissions(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
}))

beforeEach(() => {
  jest.clearAllMocks()
})

describe("useProfileMediaPicker", () => {
  it("keeps errors independent per slot", async () => {
    mockRequestPermissions.mockResolvedValue({ granted: false })
    const { result } = renderHook(() => useProfileMediaPicker())

    await act(async () => {
      await result.current.pick("banner")
    })
    expect(result.current.errors.banner).toBe("Permission to access photos was denied")
    expect(result.current.errors.avatar).toBeNull()

    mockRequestPermissions.mockResolvedValue({ granted: true })
    mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///a.jpg", mimeType: "image/jpeg" }] })
    await act(async () => {
      await result.current.pick("avatar")
    })
    // The avatar succeeding must not clear the banner's error.
    expect(result.current.errors.banner).toBe("Permission to access photos was denied")
    expect(result.current.images.avatar?.uri).toBe("file:///a.jpg")
    expect(result.current.images.banner).toBeNull()
  })

  it("clear(slot) resets only that slot", async () => {
    mockRequestPermissions.mockResolvedValue({ granted: true })
    mockLaunchLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///x.jpg" }] })
    const { result } = renderHook(() => useProfileMediaPicker())

    await act(async () => {
      await result.current.pick("avatar")
      await result.current.pick("banner")
    })
    act(() => result.current.clear("banner"))

    expect(result.current.images.banner).toBeNull()
    expect(result.current.images.avatar).not.toBeNull()
  })

  it("crops banners 3:1 and avatars 1:1", async () => {
    mockRequestPermissions.mockResolvedValue({ granted: true })
    mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: [] })
    const { result } = renderHook(() => useProfileMediaPicker())
    await act(async () => {
      await result.current.pick("banner")
      await result.current.pick("avatar")
    })
    expect(mockLaunchLibrary.mock.calls[0]![0].aspect).toEqual([3, 1])
    expect(mockLaunchLibrary.mock.calls[1]![0].aspect).toEqual([1, 1])
  })
})
