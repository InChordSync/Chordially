import React, { useState } from "react"
import { Image, StyleSheet, View } from "react-native"
import { BANNER_ASPECT_RATIO } from "../lib/banner-aspect"

const SURFACE_COLOR = "#ffffff"
const AVATAR_RING_WIDTH = 3

interface Props {
  avatarUri: string | null
  bannerUri: string | null
}

/**
 * Shows the picked avatar/banner before upload so the creator can confirm
 * the crop and image look right, without waiting on a network round trip.
 *
 * The banner keeps the published 3:1 ratio at any width, and the avatar
 * overlaps from the start edge, so it follows the layout direction (RTL).
 */
export default function AvatarBannerPreview({ avatarUri, bannerUri }: Props) {
  const [avatarError, setAvatarError] = useState(false);
  const [bannerError, setBannerError] = useState(false);
  const showBanner = !!bannerUri && !bannerError
  const showAvatar = !!avatarUri && !avatarError
  const bannerLabel = showBanner ? "Banner preview" : "No banner selected"
  const avatarLabel = showAvatar ? "Avatar preview" : "No avatar selected"

  return (
    <View
      testID="avatar-banner-preview"
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${bannerLabel}. ${avatarLabel}.`}
    >
      {showBanner ? (
        <Image
          source={{ uri: bannerUri }}
          style={styles.banner}
          accessibilityLabel="Banner preview"
          onError={() => setBannerError(true)}
        />
      ) : (
        <View style={[styles.banner, styles.placeholder]} accessibilityLabel="No banner selected" />
      )}

      {showAvatar ? (
        <Image
          source={{ uri: avatarUri }}
          style={styles.avatar}
          accessibilityLabel="Avatar preview"
          onError={() => setAvatarError(true)}
        />
      ) : (
        <View style={[styles.avatar, styles.placeholder]} accessibilityLabel="No avatar selected" />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: { width: "100%", aspectRatio: BANNER_ASPECT_RATIO },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginTop: -40,
    marginStart: 16,
  },
  placeholder: { backgroundColor: "#ddd" },
})
