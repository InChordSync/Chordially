// Shared pieces of the local demo: paths, the demo database's identity, secrets and one-time codes.
import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LOCAL = join(ROOT, '.local');
export const STATE = join(LOCAL, 'demo');
export const SECRETS_FILE = join(STATE, 'secrets.json');
export const CREDENTIALS_FILE = join(LOCAL, 'demo-credentials.txt');
export const CONFIG_FILE = join(ROOT, '.env.demo.local');
export const COMPOSE_FILE = join(ROOT, 'deploy', 'demo', 'compose.yml');

/** The only database the demo ever touches. */
export const DB = {
  name: 'chordially_demo',
  user: 'chordially_demo',
  host: '127.0.0.1',
  container: 'chordially-demo-postgres',
  label: 'com.chordially.demo',
};

export const ACCOUNTS = {
  admin: 'demo-admin@chordially.test',
  editor: 'demo-editor@chordially.test',
  finance: 'demo-finance@chordially.test',
  learner1: 'demo-learner1@chordially.test',
  learner2: 'demo-learner2@chordially.test',
};

export const PRICES = { mathematics: '2.5', chemistry: '3' };

const DEFAULTS = {
  DEMO_API_PORT: '3300',
  DEMO_WEB_PORT: '4300',
  DEMO_STUDIO_PORT: '4301',
  DEMO_DB_PORT: '55432',
  STELLAR_TREASURY_PUBLIC_KEY: '',
};

/** Local configuration. Only the keys above are read, so nothing else in the file can reach the apps. */
export function readConfig(file = CONFIG_FILE) {
  const given = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) out[key] = given[key]?.trim() || fallback;
  for (const key of Object.keys(DEFAULTS).filter((k) => k.endsWith('_PORT'))) {
    const port = Number(out[key]);
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error(`${key} must be a port between 1024 and 65535`);
  }
  return out;
}

export const databaseUrl = (config, password) =>
  `postgresql://${DB.user}:${password}@${DB.host}:${config.DEMO_DB_PORT}/${DB.name}?schema=public`;

/** Refuses anything but the isolated, loopback demo database. Called before every write or destructive step. */
export function assertDemoDatabase(url, env = process.env) {
  if (env.NODE_ENV === 'production')
    throw new Error('Refusing to run the demo with NODE_ENV=production');
  const u = new URL(url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
    throw new Error(`Refusing: the database host ${u.hostname} is not this machine`);
  if (u.pathname !== `/${DB.name}` || u.username !== DB.user)
    throw new Error(`Refusing: only the ${DB.name} database, owned by ${DB.user}, may be used`);
}

const random = (bytes = 18) => randomBytes(bytes).toString('base64url');

export function writePrivate(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Generated once and kept: a second run never rotates a password or a key. */
export function loadSecrets(file = SECRETS_FILE) {
  const secrets = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  secrets.dbPassword ??= random();
  secrets.tokenSecret ??= random(48);
  secrets.passwords ??= {};
  for (const who of Object.keys(ACCOUNTS)) secrets.passwords[who] ??= random();
  secrets.totp ??= {};
  writePrivate(file, `${JSON.stringify(secrets, null, 2)}\n`);
  return secrets;
}

export const saveSecrets = (secrets, file = SECRETS_FILE) =>
  writePrivate(file, `${JSON.stringify(secrets, null, 2)}\n`);

/** RFC 6238 (SHA-1, 30 seconds, 6 digits): what an authenticator app computes from the same secret. */
export function totpCode(base32, atMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const key = [];
  for (const ch of base32.replace(/=+$/, '').toUpperCase()) {
    value = ((value << 5) | alphabet.indexOf(ch)) & 0xffffff;
    bits += 5;
    if (bits >= 8) {
      key.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const mac = createHmac('sha1', Buffer.from(key)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, '0');
}
