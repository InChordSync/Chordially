import type { ImagePickerOptions } from "expo-image-picker"

/** Upload policy for profile images. Change it here, not in the hooks. */
export const PICKER_QUALITY = 0.8
export const AVATAR_ASPECT: [number, number] = [1, 1]
export const BANNER_ASPECT: [number, number] = [3, 1]

/** Largest accepted upload, for the validation layer to share. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

/**
 * Options common to every profile image pick.
 *
 * `exif: false` asks the picker not to return EXIF data. Photos can embed GPS
 * coordinates, and a public avatar must not reveal where a creator lives.
 * Cropping (`allowsEditing`) re-encodes the image on the platforms we ship, but
 * that is not verified here, so the upload pipeline should still re-encode.
 */
export function buildPickerOptions(aspect: [number, number]): ImagePickerOptions {
  return {
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect,
    quality: PICKER_QUALITY,
    exif: false,
  }
}
