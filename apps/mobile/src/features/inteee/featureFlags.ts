export type FeatureFlag = 'explorePrefetch' | 'storybookGallery' | 'forceUpdate'

const defaults: Record<FeatureFlag, boolean> = {
  explorePrefetch: false,
  storybookGallery: false,
  forceUpdate: true,
}

let overrides: Partial<Record<FeatureFlag, boolean>> = {}

export function isEnabled(flag: FeatureFlag): boolean {
  return overrides[flag] ?? defaults[flag]
}

export function setOverrides(next: Partial<Record<FeatureFlag, boolean>>): void {
  overrides = { ...next }
}
