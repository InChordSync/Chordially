import { StyleSheet, type StyleProp, type ViewStyle } from "react-native"

/** iOS HIG asks for 44pt; Material asks for 48dp. 44 is the floor we enforce. */
export const MIN_TOUCH_TARGET = 44

type Slop = { top?: number; bottom?: number } | number | undefined

/** True when a style (plus any hitSlop) gives a tappable area at least 44pt tall. */
export function meetsTouchTarget(style: StyleProp<ViewStyle>, hitSlop?: Slop): boolean {
  const flat = StyleSheet.flatten(style) ?? {}
  const base = typeof flat.minHeight === "number" ? flat.minHeight : typeof flat.height === "number" ? flat.height : 0
  const extra =
    typeof hitSlop === "number" ? hitSlop * 2 : (hitSlop?.top ?? 0) + (hitSlop?.bottom ?? 0)
  return base + extra >= MIN_TOUCH_TARGET
}
