export type Environment = 'development' | 'staging' | 'production'

export interface AppConfig {
  environment: Environment
  apiUrl: string
  supportsTablet: boolean
}

export function configFor(environment: Environment): AppConfig {
  const apiUrl = environment === 'production' ? 'https://api.chordially.app' : 'https://staging.chordially.app'
  return { environment, apiUrl, supportsTablet: true }
}
