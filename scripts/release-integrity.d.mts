export interface Build {
  name: string;
  dir: string;
}
export interface ProvenanceInput {
  builds: Build[];
  commit: string;
  ref: string;
  repository: string;
  runId?: string;
  runAttempt?: string;
  lockfile?: string;
  node: string;
}
export interface ProvenanceRecord {
  _type: string;
  subject: { name: string; digest: { sha256: string } }[];
  predicateType: string;
  predicate: {
    buildDefinition: { externalParameters: { repository: string; ref: string; commit: string } };
  } & Record<string, unknown>;
}
export interface Pointer {
  current: string;
  history: { buildId: string; from: string | null; at: string; reason: string }[];
}
export function buildDigest(dir: string): string;
export function provenance(input: ProvenanceInput): ProvenanceRecord;
export function verifyProvenance(
  record: unknown,
  builds: Build[],
  expect?: { commit?: string },
): string[];
export function stage(
  dir: string,
  root: string,
  buildId: string,
): { buildId: string; path: string; digest: string };
export function verifyStaged(root: string, buildId: string): string[];
export function promote(root: string, buildId: string, reason: string, now?: Date): Pointer;
export function embeddedKeys(dir: string): string[];
export function checkTrustRoots(dir: string, rootsFile: string): string[];
