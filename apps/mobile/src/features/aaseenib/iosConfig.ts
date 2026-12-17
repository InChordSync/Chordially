export interface IosConfig {
  orientation: 'portrait' | 'landscape' | 'all'
  itsAppUsesNonExemptEncryption: boolean
}

export function iosConfig(supportsTablet: boolean): IosConfig {
  return {
    orientation: supportsTablet ? 'all' : 'portrait',
    itsAppUsesNonExemptEncryption: false,
  }
}
