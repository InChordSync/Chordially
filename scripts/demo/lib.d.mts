export const ACCOUNTS: Record<'admin' | 'editor' | 'finance' | 'learner1' | 'learner2', string>;
export const DB: { name: string; user: string; host: string; container: string; label: string };
export function loadSecrets(file?: string): {
  dbPassword: string;
  tokenSecret: string;
  passwords: Record<string, string>;
  totp: Record<string, string>;
  staffReady?: boolean;
};
export function totpCode(base32: string, atMs?: number): string;
export function assertDemoDatabase(url: string, env?: Record<string, string | undefined>): void;
export function readConfig(file?: string): Record<string, string>;
