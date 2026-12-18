import { act, renderHook } from "@testing-library/react-native"
import { useImagePicker } from "../src/hooks/useImagePicker"

const mockRequestPermissions = jest.fn()
const mockLaunchLibrary = jest.fn()

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestPermissions(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
}))

beforeEach(() => {
  jest.clearAllMocks()
})

describe("useImagePicker", () => {
  it("never requests media library permission", async () => {
    mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: [] })
    const { result } = renderHook(() => useImagePicker())
    await act(async () => {
      await result.current.pickImage()
    })
    expect(mockRequestPermissions).not.toHaveBeenCalled()
  })

  it("returns null and sets an error when the launcher rejects", async () => {
    mockLaunchLibrary.mockRejectedValue(new Error("unavailable"))
    const { result } = renderHook(() => useImagePicker())
    let picked: unknown = "unset"
    await act(async () => {
      picked = await result.current.pickImage()
    })
    expect(picked).toBeNull()
    expect(result.current.error).toBe("Could not open your photo library. Please try again.")
  })

  it("does not update state when unmounted during a pick", async () => {
    let finish: (value: unknown) => void = () => {}
    mockLaunchLibrary.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {})
    const { result, unmount } = renderHook(() => useImagePicker())

    let pending: Promise<unknown> = Promise.resolve()
    act(() => {
      pending = result.current.pickImage()
    })
    unmount()
    await act(async () => {
      finish({ canceled: false, assets: [{ uri: "file:///a.jpg", mimeType: "image/jpeg" }] })
      await pending
    })

    await expect(pending).resolves.toEqual({ uri: "file:///a.jpg", mimeType: "image/jpeg" })
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
