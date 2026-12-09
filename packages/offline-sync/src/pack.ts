import type { PackManifest } from '@chordially/contracts';

export class PackIntegrityError extends Error {
  constructor(
    message: string,
    public readonly path?: string,
  ) {
    super(message);
  }
}

/** SHA-256 of a string's UTF-8 bytes, using the Web Crypto API (browsers, workers and Node 20+). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Checks every file a manifest lists against its recorded hash and size, and refuses a pack that is missing a listed
 * file or carries an unlisted one. This protects against corruption and a partial or mismatched download. It does not
 * protect against a manifest that was itself tampered with: manifest signing is a later requirement (SAD 16.13).
 */
export async function verifyPackFiles(
  manifest: PackManifest,
  texts: Readonly<Record<string, string>>,
  hash: (text: string) => Promise<string> = sha256Hex,
): Promise<void> {
  const listed = new Set(manifest.files.map((f) => f.path));
  for (const path of Object.keys(texts)) {
    if (path !== 'manifest.json' && !listed.has(path))
      throw new PackIntegrityError(`Unlisted file ${path}`, path);
  }
  for (const f of manifest.files) {
    const text = texts[f.path];
    if (text === undefined) throw new PackIntegrityError(`Missing file ${f.path}`, f.path);
    if (new TextEncoder().encode(text).length !== f.bytes)
      throw new PackIntegrityError(`Size mismatch for ${f.path}`, f.path);
    if ((await hash(text)) !== f.sha256)
      throw new PackIntegrityError(`Hash mismatch for ${f.path}`, f.path);
  }
}
