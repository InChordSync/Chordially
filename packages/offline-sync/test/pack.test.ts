import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PackManifest } from '@chordially/contracts';
import { PackIntegrityError, sha256Hex, verifyPackFiles } from '../src/pack';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const files = { 'items.json': '{"items":[]}\n', 'unit.json': '{"id":"u"}\n' };
const manifest = (over: Partial<PackManifest> = {}): PackManifest =>
  ({
    packId: 'p',
    unitId: 'u',
    subjectId: 's',
    packVersion: '1',
    schemaVersion: 1,
    builtAt: new Date().toISOString(),
    status: 'draft',
    contentHash: 'x',
    files: Object.entries(files).map(([path, text]) => ({
      path,
      sha256: sha(text),
      bytes: Buffer.byteLength(text),
    })),
    ...over,
  }) as PackManifest;

describe('pack verification', () => {
  it('computes SHA-256 over UTF-8 bytes, matching Node', async () => {
    expect(await sha256Hex('héllo ✓')).toBe(sha('héllo ✓'));
  });
  it('accepts a pack whose files match the manifest', async () => {
    await expect(verifyPackFiles(manifest(), files)).resolves.toBeUndefined();
    await expect(
      verifyPackFiles(manifest(), { ...files, 'manifest.json': '{}' }),
    ).resolves.toBeUndefined();
  });
  it('rejects a tampered file, naming it', async () => {
    const err = await verifyPackFiles(manifest(), {
      ...files,
      'items.json': '{"items":[1]}\n',
    }).catch((e) => e);
    expect(err).toBeInstanceOf(PackIntegrityError);
    expect(err.path).toBe('items.json');
  });
  it('rejects a same-length substitution, which a size check alone would miss', async () => {
    await expect(
      verifyPackFiles(manifest(), { ...files, 'unit.json': '{"id":"v"}\n' }),
    ).rejects.toThrow(/Hash mismatch/);
  });
  it('rejects a truncated file, a missing file and an unlisted file', async () => {
    await expect(verifyPackFiles(manifest(), { ...files, 'unit.json': '{"id"' })).rejects.toThrow(
      /Size mismatch/,
    );
    await expect(
      verifyPackFiles(manifest(), { 'items.json': files['items.json'] }),
    ).rejects.toThrow(/Missing file unit.json/);
    await expect(verifyPackFiles(manifest(), { ...files, 'extra.json': '{}' })).rejects.toThrow(
      /Unlisted file extra.json/,
    );
  });
});
