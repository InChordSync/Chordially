import { useState } from "react"
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { useImagePicker } from "../hooks/useImagePicker"
import type { PickedImage } from "../types/picked-image"

interface Props {
  currentAvatarUrl: string | null
  onImagePicked: (image: PickedImage) => void
}

export default function ProfileImagePicker({
  currentAvatarUrl,
  onImagePicked,
}: Props) {
  const { image, error, permissionBlocked, isPicking, pickImage } = useImagePicker()
  const [loadFailedFor, setLoadFailedFor] = useState<string | null>(null)
  const [isLoadingImage, setIsLoadingImage] = useState(false)

  const displayUri = image?.uri ?? currentAvatarUrl
  // A broken URL falls back to the placeholder; a new URL gets a fresh attempt.
  const showImage = !!displayUri && loadFailedFor !== displayUri

  async function handlePress() {
    const picked = await pickImage()
    if (picked) {
      onImagePicked(picked)
    }
  }

  return (
    <View style={styles.container}>
      <Pressable onPress={handlePress} accessibilityRole="button" accessibilityLabel="Pick profile image">
        <View style={styles.avatarShadow} testID="avatar-shadow">
          {displayUri ? (
            <Image
              source={{ uri: displayUri }}
              style={styles.avatar}
              accessibilityLabel="Profile avatar"
            />
          ) : (
            <View style={[styles.avatar, styles.placeholder]}>
              <Text style={styles.placeholderText}>+</Text>
            </View>
          )}
        </View>
      </Pressable>

      {error && (
        <View>
          <Text
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            {error}
          </Text>
          {permissionBlocked && (
            <Pressable
              onPress={() => void Linking.openSettings()}
              accessibilityRole="button"
              accessibilityLabel="Open settings"
              style={styles.settingsButton}
            >
              <Text style={styles.settingsText}>Open settings</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    marginBottom: 20,
  },
  // The shadow is drawn from an opaque layer, so it lives on this wrapper
  // (with a background) rather than on the possibly transparent Image.
  avatarShadow: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: "#ffffff",
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.2,
        shadowRadius: 4,
      },
      android: { elevation: 3 },
    }),
  },
  avatar: {
    width: 120,
    height: 120,
    borderRadius: 60,
  },
  placeholder: {
    backgroundColor: "#ddd",
    alignItems: "center",
    justifyContent: "center",
  },
  placeholderText: {
    fontSize: 36,
    color: "#999",
  },
  spinner: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  error: {
    color: "red",
    marginTop: 8,
    fontSize: 14,
  },
  settingsButton: {
    marginTop: 4,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  settingsText: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "600",
  },
})
