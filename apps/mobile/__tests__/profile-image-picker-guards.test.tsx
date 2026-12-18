import { act, fireEvent, render, screen } from "@testing-library/react-native"
import { Image, Linking } from "react-native"
import ProfileImagePicker from "../src/components/ProfileImagePicker"

const mockRequestPermissions = jest.fn()
const mockLaunchLibrary = jest.fn()

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestPermissions(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
}))

beforeEach(() => {
  jest.clearAllMocks()
})

describe("ProfileImagePicker guards and accessibility", () => {
  it("launches the system picker once for two rapid presses", async () => {
    mockRequestPermissions.mockResolvedValue({ granted: true })
    let finish: (value: unknown) => void = () => {}
    mockLaunchLibrary.mockReturnValue(new Promise((resolve) => (finish = resolve)))

    render(<ProfileImagePicker currentAvatarUrl={null} onImagePicked={jest.fn()} />)
    const button = screen.getByLabelText("Pick profile image")

    await act(async () => {
      fireEvent.press(button)
      fireEvent.press(button)
    })

    expect(mockLaunchLibrary).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("avatar-spinner")).toBeTruthy()
    expect(button.props.accessibilityState).toMatchObject({ disabled: true })

    await act(async () => {
      finish({ canceled: true, assets: [] })
    })
    expect(screen.queryByTestId("avatar-spinner")).toBeNull()
  })

  it("exposes a single labelled control and hides the image from assistive tech", () => {
    render(<ProfileImagePicker currentAvatarUrl="https://example.com/a.jpg" onImagePicked={jest.fn()} />)
    expect(screen.getAllByLabelText(/profile/i)).toHaveLength(1)
    expect(screen.queryByLabelText("Profile avatar")).toBeNull()
  })

  it("announces the permission error as an alert and offers settings when blocked", async () => {
    mockRequestPermissions.mockResolvedValue({ granted: false, canAskAgain: false })
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue()

    render(<ProfileImagePicker currentAvatarUrl={null} onImagePicked={jest.fn()} />)
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Pick profile image"))
    })

    const alert = screen.getByRole("alert")
    expect(alert.props.accessibilityLiveRegion).toBe("polite")
    fireEvent.press(screen.getByLabelText("Open settings"))
    expect(openSettings).toHaveBeenCalledTimes(1)
  })

  it("does not offer settings when the user can still be asked", async () => {
    mockRequestPermissions.mockResolvedValue({ granted: false, canAskAgain: true })
    render(<ProfileImagePicker currentAvatarUrl={null} onImagePicked={jest.fn()} />)
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Pick profile image"))
    })
    expect(screen.queryByLabelText("Open settings")).toBeNull()
  })

  it("falls back to the placeholder when the remote image fails to load", () => {
    render(<ProfileImagePicker currentAvatarUrl="https://example.com/broken.jpg" onImagePicked={jest.fn()} />)
    const image = screen.UNSAFE_getByType(Image)
    expect(image.props.resizeMode).toBe("cover")
    act(() => {
      image.props.onError()
    })
    expect(screen.getByText("+")).toBeTruthy()
  })
})
