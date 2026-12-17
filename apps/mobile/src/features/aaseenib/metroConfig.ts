export interface MonorepoPaths {
  watchFolders: string[]
  extraNodeModules: Record<string, string>
}

export function metroPaths(root: string, shared: string): MonorepoPaths {
  return {
    watchFolders: [root, shared],
    extraNodeModules: { '@chordially/shared': shared },
  }
}
