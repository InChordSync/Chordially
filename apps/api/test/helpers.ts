import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { ItemKey, PackItem } from '@chordially/contracts';
import { loadConfig } from '../src/config/config';
import type { AppConfig } from '../src/config/config';
import { createApp } from '../src/create-app';
import type { Clock } from '../src/common/clock';

const root = join(__dirname, '../../..');
export const PUBLIC_DIR = join(root, 'build-content/public');
export const UNIT_DIR = join(root, 'content/mathematics/quadratic-equations');
export const KEYS_DIR = join(root, 'build-content/keys');
export const items: PackItem[] = JSON.parse(
  readFileSync(join(PUBLIC_DIR, 'items.json'), 'utf8'),
).items;
export const keys: ItemKey[] = JSON.parse(readFileSync(join(KEYS_DIR, 'keys.json'), 'utf8')).keys;

const manifest = JSON.parse(readFileSync(join(PUBLIC_DIR, 'manifest.json'), 'utf8')) as {
  builtAt: string;
};
const manifestBuiltAt = manifest.builtAt;

export const testConfig = (over: Record<string, string> = {}): AppConfig =>
  loadConfig({
    NODE_ENV: 'test',
    STORE: 'memory',
    TOKEN_SECRET: 'test-secret-test-secret-test-secret-123',
    // Release 1 is seeded from the golden unit, published at the time its pack was built (a fixture, not production).
    CONTENT_SEED_DIR: UNIT_DIR,
    CONTENT_SEED_PUBLISHED_AT: manifestBuiltAt,
    RATE_LIMIT_PER_MINUTE: '1000',
    PROFILE_RATE_LIMIT_PER_MINUTE: '1000',
    ...over,
  });

/** Starts an hour after the pack was published, so answers are inside the server-known time bounds. */
export class FakeClock implements Clock {
  constructor(public time = new Date(new Date(manifest.builtAt).getTime() + 3_600_000)) {}
  now() {
    return new Date(this.time);
  }
  advanceDays(days: number) {
    this.time = new Date(this.time.getTime() + days * 86_400_000);
  }
}

export async function startApp(over: Record<string, string> = {}, clock: Clock = new FakeClock()) {
  const app: NestExpressApplication = await createApp(testConfig(over), clock);
  await app.init();
  return { app, http: () => request(app.getHttpServer()), clock };
}

export interface NewProfile {
  deviceId: string;
  token: string;
  profileId: string;
  res: { status: number };
}
export async function newProfile(http: () => ReturnType<typeof request>): Promise<NewProfile> {
  const deviceId = randomUUID();
  const res = await http().post('/v1/profiles').send({ deviceId });
  return {
    deviceId,
    token: res.body.token as string,
    profileId: res.body.profileId as string,
    res: { status: res.status },
  };
}

export function correctResponse(itemId: string): string {
  const key = keys.find((k) => k.itemId === itemId);
  if (!key) return 'a';
  return key.responseType === 'multiple_choice'
    ? key.correctChoiceId
    : String(key.accepted[0]?.value);
}

export function wrongResponse(itemId: string): string {
  const key = keys.find((k) => k.itemId === itemId) as ItemKey;
  if (key.responseType === 'multiple_choice')
    return Object.keys(key.choices).find((c) => c !== key.correctChoiceId) as string;
  return String((key.accepted[0]?.value as number) + 1000);
}

/** Builds a well-formed record claiming it was answered a minute before the clock's current time. */
export function recorder(clock: Clock) {
  return (deviceId: string, itemId: string, seq: number, over: Record<string, unknown> = {}) => {
    const answered = new Date(clock.now().getTime() - 60_000);
    return {
      evidenceId: randomUUID(),
      deviceId,
      deviceSeq: seq,
      itemId,
      packVersion: '1.0.0-draft.1',
      mode: 'practise',
      response: correctResponse(itemId),
      presentedAt: new Date(answered.getTime() - 30_000).toISOString(),
      answeredAt: answered.toISOString(),
      activeMs: 20_000,
      assisted: false,
      guessed: false,
      ...over,
    };
  };
}

export const mainItems = (objectiveId: string) =>
  items.filter((i) => i.objectiveId === objectiveId && i.bank === 'main');
