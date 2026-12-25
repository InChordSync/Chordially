// The units the demo publishes. Two are written for the demo (scripts/demo/content); the others reuse existing,
// already verified source under a demo title, so nothing is copied by hand.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, STATE } from './lib.mjs';

const NOTE =
  'Synthetic demonstration content for local testing. It is machine-checked only and has not had human review.';

export const UNITS = [
  // Keeps the linear-equations id: the maths publication gate binds that id to its independent verifier.
  {
    subjectId: 'mathematics',
    unitId: 'mathematics.linear-equations',
    from: 'content/mathematics/linear-equations',
    title: 'Algebra Basics',
  },
  {
    subjectId: 'mathematics',
    unitId: 'mathematics.fractions-and-decimals',
    from: 'scripts/demo/content/mathematics/fractions-and-decimals',
  },
  {
    subjectId: 'chemistry',
    unitId: 'chemistry.introduction-to-matter',
    from: 'scripts/demo/content/chemistry/introduction-to-matter',
  },
  {
    subjectId: 'chemistry',
    unitId: 'chemistry.atomic-structure',
    from: 'content/chemistry/atoms-and-the-periodic-table',
    title: 'Atomic Structure',
  },
  // The free subject.
  {
    subjectId: 'english',
    unitId: 'english.comprehension',
    from: 'content/demo/english/comprehension',
    title: 'Reading comprehension',
  },
];

/** Writes each unit's source under `out` and returns the folders, in the order above. */
export function prepareContent(out = join(STATE, 'content')) {
  return UNITS.map((u) => {
    const dir = join(out, u.unitId);
    mkdirSync(dir, { recursive: true });
    cpSync(join(ROOT, u.from), dir, { recursive: true });
    if (u.title) {
      const file = join(dir, 'unit.json');
      const unit = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(
        file,
        `${JSON.stringify({ ...unit, id: u.unitId, title: u.title, statusNote: NOTE }, null, 2)}\n`,
      );
    }
    return dir;
  });
}
