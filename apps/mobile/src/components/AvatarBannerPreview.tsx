import React, { useState } from "react"
import { Image, StyleSheet, View } from "react-native"

const SURFACE_COLOR = "#ffffff"
const AVATAR_RING_WIDTH = 3

interface Props {
  avatarUri: string | null
  bannerUri: string | null
}

/**
 * Shows the picked avatar/banner before upload so the creator can confirm
 * the crop and image look right, without waiting on a network round trip.
 */
export default function AvatarBannerPreview({ avatarUri, bannerUri }: Props) {
  const [avatarError, setAvatarError] = useState(false);
  const [bannerError, setBannerError] = useState(false);
  return (
    <View testID="avatar-banner-preview">
      {bannerUri && !bannerError ? (
        <Image
          source={{ uri: bannerUri }}
          style={styles.banner}
          resizeMode="cover"
          onError={() => setBannerError(true)}
        />
      ) : (
        <View style={[styles.banner, styles.placeholder]} />
      )}

      {avatarUri && !avatarError ? (
        <Image
          source={{ uri: avatarUri }}
          style={styles.avatar}
          resizeMode="cover"
          onError={() => setAvatarError(true)}
        />
      ) : (
        <View style={[styles.avatar, styles.placeholder]} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: { width: "100%", height: 120 },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginTop: -40,
    marginLeft: 16,
    // A surface-coloured ring keeps the edge visible over a same-coloured
    // banner, and zIndex keeps the avatar above the banner on Android.
    borderWidth: AVATAR_RING_WIDTH,
    borderColor: SURFACE_COLOR,
    zIndex: 1,
  },
  placeholder: { backgroundColor: "#ddd" },
})
