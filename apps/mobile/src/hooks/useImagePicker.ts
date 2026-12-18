import { useEffect, useRef, useState } from "react"
import * as ImagePicker from "expo-image-picker"
import type { PickedImage } from "../types/picked-image"

export type { PickedImage }

/**
 * Picks a single square image from the library.
 *
 * No permission prompt is needed: the system pickers (PHPicker on iOS 14+,
 * Photo Picker on Android 13+) only hand back what the user selects. Camera
 * capture would need its own permission request.
 *
 * If the component unmounts while the picker is open the result is dropped:
 * `pickImage` still resolves with the image so a caller that kept a reference
 * can use it, but no state is updated on the unmounted component.
 */
export function useImagePicker() {
  const [image, setImage] = useState<PickedImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function pickImage(): Promise<PickedImage | null> {
    setError(null)

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      })

      if (result.canceled || result.assets.length === 0) {
        return null
      }

      const asset = result.assets[0]!
      const picked: PickedImage = {
        uri: asset.uri,
        mimeType: asset.mimeType ?? "image/jpeg",
      }
      if (mounted.current) setImage(picked)
      return picked
    } catch {
      if (mounted.current) setError("Could not open your photo library. Please try again.")
      return null
    }
  }

  function clearImage() {
    setImage(null)
    setError(null)
  }

  return { image, error, pickImage, clearImage }
}
