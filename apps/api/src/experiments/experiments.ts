import { createHash } from 'node:crypto';

export interface Variant {
  name: string;
  weight: number;
}
export interface Experiment {
  key: string;
  variants: readonly Variant[];
}

/** Experiments the platform knows about. An experiment runs only while the feature flag `experiment.<key>` is on. */
export const EXPERIMENTS: readonly Experiment[] = [
  {
    key: 'practice_hint_style',
    variants: [
      { name: 'control', weight: 50 },
      { name: 'worked_step', weight: 50 },
    ],
  },
];

/**
 * Deterministic assignment: the same profile always gets the same variant of an experiment, with no stored state,
 * and variants are spread in proportion to their weights.
 */
export function assign(experiment: Experiment, profileId: string): string {
  const total = experiment.variants.reduce((n, v) => n + v.weight, 0);
  const digest = createHash('sha256').update(`${experiment.key}:${profileId}`).digest();
  let point = (digest.readUInt32BE(0) / 2 ** 32) * total;
  for (const v of experiment.variants) {
    if (point < v.weight) return v.name;
    point -= v.weight;
  }
  return experiment.variants[experiment.variants.length - 1]!.name;
}
