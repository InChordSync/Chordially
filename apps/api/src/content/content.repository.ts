import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ItemKey, PackItems, PackKeys, PackManifest, PackUnit } from '@chordially/contracts';
import type { PackItem } from '@chordially/contracts';
import { CONFIG } from '../common/tokens';
import type { AppConfig } from '../config/config';

/** The loaded, verified content pack: public payload plus answer keys. Immutable after startup. */
@Injectable()
export class ContentRepository {
  readonly manifest: PackManifest;
  readonly unit: PackUnit;
  private readonly items = new Map<string, PackItem>();
  private readonly keys = new Map<string, ItemKey>();

  constructor(@Inject(CONFIG) config: AppConfig) {
    const publicDir = resolve(config.PACK_PUBLIC_DIR);
    const keysDir = resolve(config.PACK_KEYS_DIR);
    const read = (dir: string, file: string) => {
      try {
        return readFileSync(join(dir, file), 'utf8');
      } catch {
        throw new Error(`Content pack file missing: ${join(dir, file)}. Run "pnpm content:build".`);
      }
    };
    this.manifest = PackManifest.parse(JSON.parse(read(publicDir, 'manifest.json')));
    for (const f of this.manifest.files) {
      const digest = createHash('sha256').update(read(publicDir, f.path)).digest('hex');
      if (digest !== f.sha256) throw new Error(`Content pack integrity check failed for ${f.path}`);
    }
    this.unit = PackUnit.parse(JSON.parse(read(publicDir, 'unit.json')));
    for (const i of PackItems.parse(JSON.parse(read(publicDir, 'items.json'))).items)
      this.items.set(i.id, i);
    for (const k of PackKeys.parse(JSON.parse(read(keysDir, 'keys.json'))).keys)
      this.keys.set(k.itemId, k);
    for (const id of this.items.keys())
      if (!this.keys.has(id)) throw new Error(`Content pack has no answer key for item ${id}`);
  }

  allKeys(): ItemKey[] {
    return [...this.keys.values()];
  }
  /** Release facts for an item version: server-observed lower bound and withdrawal state. */
  release(itemId: string): { publishedAt: Date; withdrawn: boolean } | undefined {
    return this.items.has(itemId)
      ? { publishedAt: new Date(this.manifest.builtAt), withdrawn: false }
      : undefined;
  }
  item(id: string) {
    return this.items.get(id);
  }
  key(id: string) {
    return this.keys.get(id);
  }
  objectiveOf(itemId: string) {
    return this.items.get(itemId)?.objectiveId;
  }
}
