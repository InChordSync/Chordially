import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  buildPack,
  ContentValidationError,
  renderBlock,
  renderInline,
  validateSource,
} from '../src';
import {
  SourceItem,
  SourceLesson,
  SourceMisconceptions,
  SourceUnit,
  SourceWorkedExample,
} from '../src';
import type { UnitSource } from '../src';
import { verifyContentBinding } from '@chordially/extension-math';

const dir = join(__dirname, '../../../content/mathematics/quadratic-equations');
const read = <T extends z.ZodTypeAny>(f: string, s: T): z.infer<T> =>
  s.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
const load = (): UnitSource => ({
  unit: read('unit.json', SourceUnit),
  items: read('items.json', z.array(SourceItem)),
  lessons: read('lessons.json', z.array(SourceLesson)),
  workedExamples: read('worked-examples.json', z.array(SourceWorkedExample)),
  misconceptions: read('misconceptions.json', SourceMisconceptions),
});
const when = new Date('2026-12-09T00:00:00Z');

describe('rendering', () => {
  it('escapes HTML and renders maths and emphasis', () => {
    const html = renderInline('a < b & **bold** $x^2$');
    expect(html).toContain('a &lt; b &amp; <strong>bold</strong>');
    expect(html).toContain('katex');
    expect(html).not.toContain('<script');
  });
  it('renders blanks in faded examples', () => {
    expect(renderInline('$3x^2 + ▢x$')).toContain('katex');
  });
  it('rejects invalid TeX rather than shipping broken maths', () => {
    expect(() => renderInline('$\\frac{1$')).toThrow();
  });
  it('renders lists and paragraphs', () => {
    expect(renderBlock('Intro\n- one\n- two\n1. first')).toBe(
      '<p>Intro</p><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol>',
    );
  });
});

describe('Quadratic Equations source', () => {
  const src = load();
  it('validates cleanly', () => expect(validateSource(src)).toEqual([]));
  it('has 7 objectives, an exam set and a mock bank', () => {
    expect(src.unit.objectives).toHaveLength(7);
    expect(src.items.filter((i) => i.bank === 'mock')).toHaveLength(8);
    expect(src.unit.examSets[0]?.itemIds).toHaveLength(8);
  });
  it('is not marked approved: human review is pending', () => {
    expect(src.unit.status).toBe('draft');
    expect(src.items.every((i) => i.status === 'draft')).toBe(true);
  });
  it('flags problems instead of silently dropping them', () => {
    const broken = structuredClone(src);
    (broken.items[0] as { objectiveId: string }).objectiveId = 'NOPE';
    broken.lessons[0]?.checkItemIds.push('ghost');
    expect(() => buildPack(broken, when)).toThrow(ContentValidationError);
    expect(validateSource(broken).join()).toContain('ghost');
  });
});

describe('pack build', () => {
  const pack = buildPack(load(), when);
  it('is deterministic for the same input', () => {
    expect(buildPack(load(), when).manifest.contentHash).toBe(pack.manifest.contentHash);
  });
  it('keeps answers out of the public payload', () => {
    const publicText = pack.publicFiles.map((f) => f.content).join('');
    expect(publicText).not.toContain('correctChoiceId');
    expect(publicText).not.toContain('commonWrong');
    expect(publicText).not.toContain('misconceptionId');
    expect(pack.keyFiles[0]?.content).toContain('correctChoiceId');
  });
  it('lists hashes for the public files only', () => {
    expect(pack.manifest.files.map((f) => f.path).sort()).toEqual(['items.json', 'unit.json']);
    expect(pack.manifest.status).toBe('draft');
  });
  it('derives the hardest difficulty per objective from the main bank', () => {
    const unit = JSON.parse(pack.publicFiles.find((f) => f.path === 'unit.json')?.content ?? '{}');
    expect(unit.objectives[1].highestDifficulty).toBe('challenging');
    expect(unit.objectives[0].highestDifficulty).toBe('intermediate');
  });
});

describe('extension validators gate publication (AC-R0-1)', () => {
  const gate = [(s: UnitSource) => verifyContentBinding(s.items)];
  it('publishes the golden unit when the verifier agrees', () => {
    expect(() => buildPack(load(), when, gate)).not.toThrow();
  });
  it('blocks publication when a key is corrupted', () => {
    const src = load();
    const q = src.items.find((i) => i.id === 'Q2.1');
    if (q?.responseType !== 'multiple_choice') throw new Error('fixture');
    for (const c of q.choices) c.correct = c.id === 'c';
    expect(() => buildPack(src, when, gate)).toThrow(/Q2\.1: content key c disagrees/);
  });
});
