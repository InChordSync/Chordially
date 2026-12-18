import { useState } from "react"
import * as ImagePicker from "expo-image-picker"
import { AVATAR_ASPECT, BANNER_ASPECT, buildPickerOptions } from "../lib/media-constraints"
import { UNSUPPORTED_IMAGE_MESSAGE, resolveMimeType } from "../lib/image-mime"
import type { PickedImage } from "./useImagePicker"

export type ProfileMediaSlot = "avatar" | "banner"

export interface PickedProfileMedia extends PickedImage {
  slot: ProfileMediaSlot
}

/**
 * Picks an image for either the avatar or banner slot, using a different
 * aspect ratio per slot so banners don't get force-cropped to a square.
 */
export function useProfileMediaPicker() {
  const [error, setError] = useState<string | null>(null)

  async function pick(slot: ProfileMediaSlot): Promise<PickedProfileMedia | null> {
    setError(null)

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!permission.granted) {
      setError("Permission to access photos was denied")
      return null
    }

    const result = await ImagePicker.launchImageLibraryAsync(
      buildPickerOptions(slot === "avatar" ? AVATAR_ASPECT : BANNER_ASPECT)
    )

    if (result.canceled || result.assets.length === 0) return null

    const asset = result.assets[0]!
    const mimeType = resolveMimeType(asset.mimeType, asset.fileName, asset.uri)
    if (!mimeType) {
      setError(UNSUPPORTED_IMAGE_MESSAGE)
      return null
    }
    return {
      slot,
      uri: asset.uri,
      mimeType,
      width: asset.width,
      height: asset.height,
      fileSize: asset.fileSize,
    }
  }

  return { error, pick }
}
