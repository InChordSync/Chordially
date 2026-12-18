import { useState } from "react"
import * as ImagePicker from "expo-image-picker"
import { BANNER_ASPECT } from "../lib/banner-aspect"

export type ProfileMediaSlot = "avatar" | "banner"

export interface PickedProfileMedia {
  slot: ProfileMediaSlot
  uri: string
  mimeType: string
}

const emptyErrors = (): Record<ProfileMediaSlot, string | null> => ({ avatar: null, banner: null })
const emptyImages = (): Record<ProfileMediaSlot, PickedProfileMedia | null> => ({ avatar: null, banner: null })

/**
 * Picks an image for either the avatar or banner slot, using a different
 * aspect ratio per slot so banners don't get force-cropped to a square.
 *
 * Errors and picked images are tracked per slot, so a failed banner pick does
 * not hide or overwrite an avatar error (or the other way round).
 */
export function useProfileMediaPicker() {
  const [errors, setErrors] = useState(emptyErrors)
  const [images, setImages] = useState(emptyImages)

  const setSlotError = (slot: ProfileMediaSlot, message: string | null) =>
    setErrors((prev) => ({ ...prev, [slot]: message }))

  async function pick(slot: ProfileMediaSlot): Promise<PickedProfileMedia | null> {
    setSlotError(slot, null)

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!permission.granted) {
      setSlotError(slot, "Permission to access photos was denied")
      return null
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: slot === "avatar" ? [1, 1] : BANNER_ASPECT,
      quality: 0.8,
    })

    if (result.canceled || result.assets.length === 0) return null

    const asset = result.assets[0]!
    const picked: PickedProfileMedia = { slot, uri: asset.uri, mimeType: asset.mimeType ?? "image/jpeg" }
    setImages((prev) => ({ ...prev, [slot]: picked }))
    return picked
  }

  /** Forgets the picked image and any error for one slot. */
  function clear(slot: ProfileMediaSlot) {
    setImages((prev) => ({ ...prev, [slot]: null }))
    setSlotError(slot, null)
  }

  return { errors, images, pick, clear }
}
