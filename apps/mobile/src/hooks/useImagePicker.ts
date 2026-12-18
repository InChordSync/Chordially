import { useState } from "react"
import * as ImagePicker from "expo-image-picker"
import { AVATAR_ASPECT, buildPickerOptions } from "../lib/media-constraints"
import { UNSUPPORTED_IMAGE_MESSAGE, resolveMimeType } from "../lib/image-mime"

export interface PickedImage {
  uri: string
  mimeType: string
  width: number
  height: number
  /** Bytes, when the platform reports it. */
  fileSize?: number
}

export function useImagePicker() {
  const [image, setImage] = useState<PickedImage | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function pickImage(): Promise<PickedImage | null> {
    setError(null)

    const permission =
      await ImagePicker.requestMediaLibraryPermissionsAsync()

    if (!permission.granted) {
      setError("Permission to access photos was denied")
      return null
    }

    const result = await ImagePicker.launchImageLibraryAsync(buildPickerOptions(AVATAR_ASPECT))

    if (result.canceled || result.assets.length === 0) {
      return null
    }

    const asset = result.assets[0]!
    const mimeType = resolveMimeType(asset.mimeType, asset.fileName, asset.uri)
    if (!mimeType) {
      setError(UNSUPPORTED_IMAGE_MESSAGE)
      return null
    }
    const picked: PickedImage = {
      uri: asset.uri,
      mimeType,
      width: asset.width,
      height: asset.height,
      fileSize: asset.fileSize,
    }
    setImage(picked)
    return picked
  }

  function clearImage() {
    setImage(null)
    setError(null)
  }

  return { image, error, pickImage, clearImage }
}
