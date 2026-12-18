import { render, screen } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import AvatarBannerPreview from "../src/components/AvatarBannerPreview"
import { BANNER_ASPECT_RATIO } from "../src/lib/banner-aspect"

describe("AvatarBannerPreview", () => {
  it("sizes the banner by the shared 3:1 ratio instead of a fixed height", () => {
    render(<AvatarBannerPreview avatarUri={null} bannerUri="https://example.com/b.jpg" />)
    const style = StyleSheet.flatten(screen.getByLabelText("Banner preview").props.style)
    expect(style.aspectRatio).toBe(BANNER_ASPECT_RATIO)
    expect(BANNER_ASPECT_RATIO).toBe(3)
    expect(style.height).toBeUndefined()
  })

  it("overlaps the avatar from the start edge so it mirrors in RTL", () => {
    render(<AvatarBannerPreview avatarUri="https://example.com/a.jpg" bannerUri={null} />)
    const style = StyleSheet.flatten(screen.getByLabelText("Avatar preview").props.style)
    expect(style.marginStart).toBe(16)
    expect(style.marginLeft).toBeUndefined()
  })

  it("labels the images and the placeholder states", () => {
    const { rerender } = render(
      <AvatarBannerPreview avatarUri="https://example.com/a.jpg" bannerUri="https://example.com/b.jpg" />
    )
    expect(screen.getByLabelText("Banner preview")).toBeTruthy()
    expect(screen.getByLabelText("Avatar preview")).toBeTruthy()

    rerender(<AvatarBannerPreview avatarUri={null} bannerUri={null} />)
    expect(screen.getByLabelText("No banner selected")).toBeTruthy()
    expect(screen.getByLabelText("No avatar selected")).toBeTruthy()
  })

  it("is one accessible element describing both slots", () => {
    render(<AvatarBannerPreview avatarUri={null} bannerUri="https://example.com/b.jpg" />)
    const group = screen.getByTestId("avatar-banner-preview")
    expect(group.props.accessible).toBe(true)
    expect(group.props.accessibilityLabel).toBe("Banner preview. No avatar selected.")
  })
})
