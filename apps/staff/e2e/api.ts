import { createHmac } from 'node:crypto';

export const API = 'http://localhost:3100';
export const ADMIN = { email: 'admin@chordially.test', password: 'correct-horse-battery' };
export const PASSWORD = 'a-long-password-1';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238 code for the 30-second step containing `atMs`. `stepOffset` selects a neighbouring step. */
export function totp(secret: string, atMs = Date.now(), stepOffset = 0): string {
  const counter = Math.floor(atMs / 30_000) + stepOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = (h[h.length - 1] as number) & 0xf;
  const bin =
    (((h[o] as number) & 0x7f) << 24) |
    (((h[o + 1] as number) & 0xff) << 16) |
    (((h[o + 2] as number) & 0xff) << 8) |
    ((h[o + 3] as number) & 0xff);
  return String(bin % 1_000_000).padStart(6, '0');
}

async function post(path: string, token: string | null, body: unknown = {}) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

/** Signs in through the API and completes MFA, returning the verified session token and the user's secret. */
export async function apiSignIn(email: string, password: string, knownSecret?: string) {
  const login = await post('/v1/staff/login', null, { email, password });
  if (login.status !== 200) throw new Error(`login ${login.status}`);
  const token = login.body['sessionToken'] as string;
  let secret = knownSecret;
  if (login.body['mfa'] === 'enrol_required') {
    secret = (await post('/v1/staff/mfa/enrol', token)).body['secret'] as string;
    const r = await post('/v1/staff/mfa/enrol/confirm', token, { code: totp(secret) });
    if (r.status !== 204) throw new Error(`enrol confirm ${r.status}`);
  } else {
    const r = await post('/v1/staff/mfa/verify', token, {
      code: totp(secret as string, Date.now(), 1),
    });
    if (r.status !== 204) throw new Error(`verify ${r.status}`);
  }
  return { token, secret: secret as string };
}

export interface TestStaff {
  email: string;
  password: string;
  /** Present when MFA was already enrolled through the API, so the UI will ask for a code instead. */
  secret?: string;
}

let counter = 0;
/** Creates a staff user with one role (admin-created, reason recorded). Optionally enrols MFA via the API. */
export async function createStaff(
  adminToken: string,
  role: string,
  opts: { subjectId?: string; enrolled?: boolean } = {},
): Promise<TestStaff> {
  const email = `${role}-${Date.now()}-${counter++}@chordially.test`;
  const created = await post('/v1/console/staff', adminToken, {
    email,
    password: PASSWORD,
    reason: 'e2e setup',
  });
  if (created.status !== 201) throw new Error(`create staff ${created.status}`);
  const a = await post(
    `/v1/console/staff/${created.body['id'] as string}/assignments`,
    adminToken,
    {
      role,
      subjectId: opts.subjectId ?? 'mathematics',
      reason: 'e2e setup',
    },
  );
  if (a.status >= 300) throw new Error(`assign ${a.status}`);
  if (!opts.enrolled) return { email, password: PASSWORD };
  const { secret } = await apiSignIn(email, PASSWORD);
  return { email, password: PASSWORD, secret };
}
