export const ACCOUNTS: Record<'admin' | 'editor' | 'finance' | 'learner1' | 'learner2', string>;
export interface DemoNames {
  name: string;
  user: string;
  host: string;
  project: string;
  container: string;
  volume: string;
  cookie: string;
  label: string;
}
export const DB: DemoNames;
export function demoNames(instance?: string): DemoNames;
export function loadSecrets(file?: string): {
  dbPassword: string;
  tokenSecret: string;
  passwords: Record<string, string>;
  totp: Record<string, string>;
  staffReady?: boolean;
};
export function totpCode(base32: string, atMs?: number): string;
export function assertDemoDatabase(
  url: string,
  env?: Record<string, string | undefined>,
  db?: DemoNames,
): void;
export function readConfig(file?: string): Record<string, string>;
