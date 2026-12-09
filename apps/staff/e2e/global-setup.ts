import { mkdirSync, writeFileSync } from 'node:fs';
import { ADMIN, apiSignIn } from './api';

/** Enrols the bootstrap administrator once and shares the verified session with the tests that create staff. */
export default async function globalSetup() {
  const { token } = await apiSignIn(ADMIN.email, ADMIN.password);
  mkdirSync('e2e/.state', { recursive: true });
  writeFileSync('e2e/.state/admin.json', JSON.stringify({ token }));
}
