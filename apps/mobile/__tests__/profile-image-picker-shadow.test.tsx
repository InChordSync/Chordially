import { render, screen } from "@testing-library/react-native"
import { Platform, StyleSheet } from "react-native"
import ProfileImagePicker from "../src/components/ProfileImagePicker"

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}))

describe("ProfileImagePicker avatar shadow", () => {
  it("puts the shadow on an opaque wrapper with an explicit radius (iOS)", () => {
    const original = Platform.OS
    Platform.OS = "ios"
    try {
      render(<ProfileImagePicker currentAvatarUrl="https://example.com/a.jpg" onImagePicked={jest.fn()} />)
      const style = StyleSheet.flatten(screen.getByTestId("avatar-shadow").props.style)
      expect(style.backgroundColor).toBeTruthy()
      expect(style.shadowRadius).toBe(4)
    } finally {
      Platform.OS = original
    }
  })

  it("keeps the Image itself free of shadow styles", () => {
    render(<ProfileImagePicker currentAvatarUrl="https://example.com/a.jpg" onImagePicked={jest.fn()} />)
    const style = StyleSheet.flatten(screen.getByLabelText("Profile avatar").props.style)
    expect(style.shadowOpacity).toBeUndefined()
    expect(style.elevation).toBeUndefined()
  })
})
