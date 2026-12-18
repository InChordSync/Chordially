import { render, screen, fireEvent } from "@testing-library/react-native"
import { act } from "react"
import { Image } from "react-native"
import ProfileImagePicker from "../src/components/ProfileImagePicker"

const mockRequestPermissions = jest.fn()
const mockLaunchLibrary = jest.fn()

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) =>
    mockRequestPermissions(...args),
  launchImageLibraryAsync: (...args: unknown[]) =>
    mockLaunchLibrary(...args),
}))

const onImagePicked = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
})

describe("ProfileImagePicker", () => {
  it("renders the placeholder when no avatar is provided", () => {
    render(
      <ProfileImagePicker
        currentAvatarUrl={null}
        onImagePicked={onImagePicked}
      />
    )
    expect(screen.getByText("+")).toBeTruthy()
    expect(screen.getByLabelText("Pick profile image").props.accessibilityHint).toBe(
      "Tap to change photo"
    )
  })

  it("renders the current avatar when provided", () => {
    render(
      <ProfileImagePicker
        currentAvatarUrl="https://example.com/avatar.jpg"
        onImagePicked={onImagePicked}
      />
    )
    // The image is hidden from assistive tech; the button announces it instead.
    expect(screen.UNSAFE_getByType(Image).props.source).toEqual({
      uri: "https://example.com/avatar.jpg",
    })
  })

  it("does not ask for media library permission before picking", async () => {
    mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: [] })

    render(
      <ProfileImagePicker
        currentAvatarUrl={null}
        onImagePicked={onImagePicked}
      />
    )

    await act(async () => {
      fireEvent.press(screen.getByLabelText("Pick profile image"))
    })

    expect(mockRequestPermissions).not.toHaveBeenCalled()
    expect(mockLaunchLibrary).toHaveBeenCalledTimes(1)
  })

  it("shows a friendly error when the picker throws", async () => {
    mockLaunchLibrary.mockRejectedValue(new Error("no activity"))

    render(
      <ProfileImagePicker
        currentAvatarUrl={null}
        onImagePicked={onImagePicked}
      />
    )

    await act(async () => {
      fireEvent.press(screen.getByLabelText("Pick profile image"))
    })

    expect(screen.getByText("Could not open your photo library. Please try again.")).toBeTruthy()
    expect(onImagePicked).not.toHaveBeenCalled()
  })

  it("calls onImagePicked after a successful pick", async () => {
    mockLaunchLibrary.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///photo.jpg", mimeType: "image/jpeg" }],
    })

    render(
      <ProfileImagePicker
        currentAvatarUrl={null}
        onImagePicked={onImagePicked}
      />
    )

    await act(async () => {
      fireEvent.press(screen.getByLabelText("Pick profile image"))
    })

    expect(onImagePicked).toHaveBeenCalledWith({
      uri: "file:///photo.jpg",
      mimeType: "image/jpeg",
    })
  })

  it("does nothing when the user cancels the picker", async () => {
    mockLaunchLibrary.mockResolvedValue({ canceled: true, assets: [] })

    render(
      <ProfileImagePicker
        currentAvatarUrl={null}
        onImagePicked={onImagePicked}
      />
    )

    await act(async () => {
      fireEvent.press(screen.getByLabelText("Pick profile image"))
    })

    expect(onImagePicked).not.toHaveBeenCalled()
  })
})
