import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ItemKey } from '@chordially/contracts';

export const root = join(__dirname, '../../..');
const publicDir = join(root, 'build-content/public');
export const keys: ItemKey[] = JSON.parse(
  readFileSync(join(root, 'build-content/keys/keys.json'), 'utf8'),
).keys;
/** Served exactly as built: the pack's hashes cover these bytes, so they must not be re-serialised. */
const raw = (name: string) => readFileSync(join(publicDir, `${name}.json`), 'utf8');
export const file = (name: string) => JSON.parse(raw(name));
export const RELEASE_ID = '0195f3a0-7b1c-7000-8000-0000000000b1';
const built = file('manifest');
/** As the API serves it: the built manifest plus the release it belongs to. */
export const releaseManifest = (sequence = 1) => ({
  ...built,
  release: { id: RELEASE_ID, sequence, environment: 'production' },
});
export const manifest = releaseManifest();
export const UNIT_ROOT = '/v1/content/mathematics/mathematics.quadratic-equations';
/** The three content requests, as the API answers them. Pass a sequence or file overrides to change what is served. */
export function serveContent(
  url: string,
  over: { sequence?: number; files?: Record<string, string> } = {},
): Response | undefined {
  if (url === `${UNIT_ROOT}/manifest`)
    return new Response(JSON.stringify(releaseManifest(over.sequence)));
  const m = url.match(
    new RegExp(`^${UNIT_ROOT}/releases/${RELEASE_ID}/files/(unit|items)\\.json$`),
  );
  if (m) return new Response(over.files?.[m[1] as string] ?? raw(m[1] as string));
  return undefined;
}

/**
 * A small stand-in for the account side of the server: enough to exercise sign-in, merge, renewal and lesson sync from the
 * client's side. The rules it enforces are the server's (a device id alone never proves ownership; a merge needs a live
 * guest token), and the server's own behaviour is proven in the API tests, not here.
 */
export interface FakeAccounts {
  users: Map<string, { id: string; password: string }>;
  /** The HttpOnly refresh cookie the browser holds (the app can never read it). */
  cookie?: string;
  /** Refresh cookies the server still honours, by email. */
  sessions: Map<string, string>;
  /** Guest tokens the server accepted for a merge. */
  merged: string[];
  /** Device ids registered to an account. */
  devices: string[];
  /** Device ids that exist on the server, with the secret that proves them. */
  knownDevices: Map<string, string>;
  /** Completions the server holds: `${lessonId}|${releaseId}` to ISO time. */
  completions: Map<string, string>;
  /** Every request the app made, with the bearer it used. */
  log: { method: string; url: string; auth: string | undefined; body: unknown }[];
  /** Fail the next sign-ins with this status. */
  loginStatus?: number;
  /** Refresh answers 401, as after a revocation. */
  endSessions?: boolean;
  /** Unsynced answers can only be accepted under these bearers (a guest token or an account token). */
  accepted?: string[];
  /** When set, evidence is accepted only from a device registered to the caller, as the real server does. */
  enforceDevices?: boolean;
  /** Devices the server accepts evidence from. */
  liveDevices: Set<string>;
  /** Devices the owner unlinked: they stay unlinked. */
  revokedDevices: Set<string>;
  /** Evidence the server turned away because of its device, by evidence id. */
  refused: string[];
  /**
   * When set, a device belongs to whoever created or registered it, as on the real server: a guest credential until it
   * is merged, then an account. Another account cannot register it or send answers from it.
   */
  owners?: Map<string, string>;
  /** Who the server accepted each answer from, by evidence id. */
  acceptedFrom: Map<string, string[]>;
}
export const newAccounts = (): FakeAccounts => ({
  users: new Map(),
  sessions: new Map(),
  merged: [],
  devices: [],
  liveDevices: new Set(),
  revokedDevices: new Set(),
  refused: [],
  acceptedFrom: new Map(),
  knownDevices: new Map(),
  completions: new Map(),
  log: [],
});

/** A fake network. `online: false` makes every request fail, as it would offline. */
export interface FakeState {
  online: boolean;
  ingested: string[];
  /** Every record body the app sent, as the server saw it. */
  bodies?: Record<string, unknown>[];
  /** What the server decides about a record: its own marking, trust and eligibility. */
  verdict?: (record: Record<string, unknown>) => Record<string, unknown>;
  /** A record id the server has already seen: it answers 'duplicate'. */
  seen?: Set<string>;
  /** The content hash the keys endpoint reports, when the server's keys are for other content than the pack. */
  keysHash?: string;
  /** Makes only the keys request fail, as it would on a flaky connection. */
  failKeys?: boolean;
  /** Objectives the server reports progress for. */
  progress?: Record<string, unknown>[];
  accounts?: FakeAccounts;
  /** Statuses the next evidence uploads answer with, one per request, before the server behaves normally again. */
  ingestFailures?: number[];
  /** Every evidence upload's status, in order. */
  ingestStatuses?: number[];
  /** Pack files served instead of the built ones (a truncated download, say). */
  contentFiles?: Record<string, string>;
  /** Stands between the app and the server: hold a reply back, lose it, or drop the request. */
  around?: (url: string, send: () => Promise<Response>) => Promise<Response>;
}
/** The learner or guest a bearer speaks for. */
const caller = (auth: string | undefined) =>
  auth?.startsWith('acct:') ? (auth.split(':')[1] as string) : (auth ?? '');
export function makeFetch(state: FakeState) {
  const serve = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!state.online) throw new TypeError('offline');
    const content = serveContent(url, state.contentFiles ? { files: state.contentFiles } : {});
    if (content) return content;
    const ok = (b: unknown, status = 200) =>
      status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(b), { status });
    const acct = state.accounts;
    const method = init?.method ?? 'GET';
    const auth = (init?.headers as Record<string, string> | undefined)?.['authorization']?.replace(
      'Bearer ',
      '',
    );
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    acct?.log.push({ method, url, auth, body });
    if (acct) {
      const sign = (email: string) => {
        const token = `acct:${email}:${acct.log.length}`;
        return {
          token,
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          profileId: `profile-${email}`,
          account: { id: `id-${email}`, email },
        };
      };
      const start = (email: string) => {
        acct.cookie = `rt-${email}-${acct.log.length}`;
        acct.sessions.set(acct.cookie, email);
        return sign(email);
      };
      if (url === '/v1/auth/register') {
        if (acct.users.has(body.email))
          return ok({ title: 'Registration could not be completed' }, 409);
        const known = [...(acct.owners?.values() ?? [])].includes(body.guestToken);
        if (
          body.guestToken &&
          !known &&
          !acct.accepted?.includes(body.guestToken) &&
          body.guestToken !== 't'
        )
          return ok({ title: 'Guest credential is not valid' }, 401);
        acct.users.set(body.email, { id: `id-${body.email}`, password: body.password });
        if (body.guestToken) acct.merged.push(body.guestToken);
        for (const [d, owner] of acct.owners ?? [])
          if (owner === body.guestToken) acct.owners?.set(d, body.email);
        return ok(start(body.email), 201);
      }
      if (url === '/v1/auth/login') {
        if (acct.loginStatus) return ok({ title: 'Invalid credentials' }, acct.loginStatus);
        const u = acct.users.get(body.email);
        if (!u || u.password !== body.password) return ok({ title: 'Invalid credentials' }, 401);
        return ok(start(body.email));
      }
      if (url === '/v1/auth/refresh') {
        const email = acct.cookie ? acct.sessions.get(acct.cookie) : undefined;
        if (!email || acct.endSessions) return ok({ title: 'Invalid session' }, 401);
        return ok(sign(email));
      }
      if (url === '/v1/auth/logout') {
        if (acct.cookie) acct.sessions.delete(acct.cookie);
        delete acct.cookie;
        return ok(undefined, 204);
      }
      if (url === '/v1/auth/merge-device') {
        const known = [...(acct.owners?.values() ?? [])].includes(body.guestToken);
        if (!known && body.guestToken !== 't' && !acct.accepted?.includes(body.guestToken))
          return ok({ title: 'Guest credential is not valid' }, 401);
        acct.merged.push(body.guestToken);
        for (const [d, owner] of acct.owners ?? [])
          if (owner === body.guestToken) acct.owners?.set(d, caller(auth));
        return ok({ status: 'merged', profileId: 'profile' });
      }
      if (url === '/v1/devices' && method === 'POST') {
        if (acct.revokedDevices.has(body.deviceId))
          return ok({ title: 'Device was unlinked' }, 409);
        const owner = acct.owners?.get(body.deviceId);
        if (owner && owner !== caller(auth))
          return ok({ title: 'Device belongs to another profile' }, 409);
        acct.owners?.set(body.deviceId, caller(auth));
        acct.devices.push(body.deviceId);
        acct.liveDevices.add(body.deviceId);
        return ok(undefined, 204);
      }
      if (url === '/v1/devices/renew') {
        const secret = acct.knownDevices.get(body.deviceId);
        if (!secret || body.deviceSecret !== secret) return ok({ title: 'Renewal refused' }, 401);
        return ok({
          profileId: 'p',
          token: `renewed-${acct.log.length}`,
          expiresAt: new Date(Date.now() + 1e9).toISOString(),
        });
      }
      if (url === '/v1/me/sessions' && method === 'GET')
        return ok({
          sessions: [
            {
              id: 's1',
              label: 'This browser',
              createdAt: new Date().toISOString(),
              lastUsedAt: new Date().toISOString(),
              current: true,
            },
            {
              id: 's2',
              label: 'Phone',
              createdAt: new Date().toISOString(),
              lastUsedAt: new Date().toISOString(),
              current: false,
            },
          ],
        });
      if (url === '/v1/me/devices' && method === 'GET')
        return ok({
          devices: acct.devices.map((id) => ({
            id,
            createdAt: new Date().toISOString(),
            revokedAt: null,
          })),
        });
      if (url === '/v1/me/export')
        return body.password === 'right-password-123'
          ? ok({ account: { email: 'x' }, evidence: [] })
          : ok({}, 401);
      if (url === '/v1/me' && method === 'DELETE') {
        if (body.password !== 'right-password-123') return ok({}, 401);
        return ok({ deleted: true });
      }
      if (url === '/v1/lessons/completions') {
        if (method === 'PUT')
          for (const c of body.completions) {
            const key = `${c.lessonId}|${c.releaseId ?? ''}`;
            const held = acct.completions.get(key);
            if (!held || c.completedAt < held) acct.completions.set(key, c.completedAt);
          }
        return ok({
          completions: [...acct.completions].map(([k, completedAt]) => {
            const [lessonId, releaseId] = k.split('|');
            return { lessonId, releaseId: releaseId || null, completedAt, stepsDone: 1 };
          }),
        });
      }
    }
    if (url === '/v1/profiles') {
      if (acct?.knownDevices.has(body.deviceId))
        return ok({ title: 'Device is already registered' }, 409);
      if (acct) {
        acct.knownDevices.set(body.deviceId, 'device-secret-0123456789');
        acct.liveDevices.add(body.deviceId);
      }
      const token = acct?.owners ? `guest-${body.deviceId}` : 't';
      acct?.owners?.set(body.deviceId, token);
      return ok(
        {
          profileId: 'p',
          token,
          expiresAt: new Date(Date.now() + 1e9).toISOString(),
          ...(acct ? { deviceSecret: 'device-secret-0123456789' } : {}),
        },
        201,
      );
    }
    if (url.split('?')[0] === '/v1/pack/keys') {
      if (state.failKeys) return ok({}, 503);
      return ok({
        packVersion: manifest.packVersion,
        contentHash: state.keysHash ?? manifest.contentHash,
        keys,
      });
    }
    if (url === '/v1/evidence') {
      const failure = state.ingestFailures?.shift();
      if (failure !== undefined) {
        state.ingestStatuses?.push(failure);
        return ok({ error: 'failed' }, failure);
      }
      state.ingestStatuses?.push(200);
      const body = JSON.parse(init?.body as string);
      // Evidence the server already holds is settled whatever device it names, as the real server does.
      const refusal = (r: { deviceId: string; evidenceId?: string }) =>
        acct?.owners && acct.owners.get(r.deviceId) !== caller(auth)
          ? 'unknown_device'
          : !acct?.enforceDevices ||
              acct.liveDevices.has(r.deviceId) ||
              (r.evidenceId !== undefined && state.seen?.has(r.evidenceId))
            ? undefined
            : acct.revokedDevices.has(r.deviceId)
              ? 'device_revoked'
              : 'unknown_device';
      state.ingested.push(
        ...body.records
          .filter((r: { deviceId: string }) => !refusal(r))
          .map((r: { evidenceId: string }) => r.evidenceId),
      );
      state.bodies?.push(...body.records);
      state.seen ??= new Set();
      return ok({
        batchId: 'b',
        receivedAt: new Date().toISOString(),
        results: body.records.map((r: { evidenceId: string; deviceId: string }) => {
          const why = refusal(r);
          if (why) {
            acct?.refused.push(r.evidenceId);
            return { evidenceId: r.evidenceId, status: 'rejected_malformed', reasonCode: why };
          }
          const duplicate = state.seen?.has(r.evidenceId);
          if (!duplicate)
            acct?.acceptedFrom.set(r.evidenceId, [
              ...(acct.acceptedFrom.get(r.evidenceId) ?? []),
              caller(auth),
            ]);
          state.seen?.add(r.evidenceId);
          return {
            evidenceId: r.evidenceId,
            status: duplicate ? 'duplicate' : 'accepted',
            ...(state.verdict?.(r as Record<string, unknown>) ?? {}),
          };
        }),
      });
    }
    if (url === '/v1/progress') {
      const objectives = state.progress ?? [];
      const counts: Record<string, number> = {};
      for (const o of objectives as { state: string }[])
        counts[o.state] = (counts[o.state] ?? 0) + 1;
      return ok({ asOf: new Date().toISOString(), paramsVersion: 'x', objectives, counts });
    }
    return ok({}, 404);
  }) as unknown as typeof fetch;
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    state.around
      ? state.around(String(input), () => serve(input, init))
      : serve(input, init)) as typeof fetch;
}
