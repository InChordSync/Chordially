import { describe, expect, it } from 'vitest';
import {
  locatePath,
  locateProblem,
  looksLikeUnit,
  mathIssues,
  parseJson,
  replaceEntity,
  sameDocument,
  subjectName,
  unitName,
  withItem,
} from '../src/lib/unit';
import { groupByUnit } from '../src/routes/authoring/AuthoringHome';
import { UNIT, VERSION } from './fake-api';

describe('locating server problems', () => {
  it.each([
    [
      'Q1.1: needs exactly one correct choice, has 0',
      'item',
      'Q1.1',
      'Question Q1.1',
      /exactly one option/,
    ],
    [
      'Q1.1/a: unknown misconception M9',
      'item',
      'Q1.1',
      'Question Q1.1 · option a',
      /misconception/,
    ],
    ['lesson L1: unknown check item Q9', 'lesson', 'L1', 'Lesson L1', /Link a question/],
    ['duplicate item id Q1.2', 'item', 'Q1.2', 'Question Q1.2', /unique id/],
  ])('%s', (message, kind, id, label, hint) => {
    const r = locateProblem(UNIT, message);
    expect(r.where).toEqual({ kind, id });
    expect(r.label).toBe(label);
    expect(r.hint).toMatch(hint);
    expect(r.message).toBe(message);
  });
  it('places unit-level problems on the unit and leaves unknown ones unplaced', () => {
    expect(locateProblem(UNIT, 'objective QE1 has no main-bank items').where).toEqual({
      kind: 'unit',
      id: '',
    });
    expect(locateProblem(UNIT, 'exam set S1: unknown item Z').label).toBe('Exam set S1');
    const r = locateProblem(UNIT, 'verifier: key a equals independent solution');
    expect(r.where).toBeNull();
    expect(r.hint).toBeNull();
  });
  it('does not claim an item that does not exist', () => {
    expect(locateProblem(UNIT, 'Z9: something').where).toBeNull();
  });
});

describe('locating rejected document paths', () => {
  it('maps an array index to the entity at that index', () => {
    expect(locatePath(UNIT, 'items.1.difficulty')).toEqual({
      where: { kind: 'item', id: 'Q1.2' },
      label: 'Question Q1.2',
    });
    expect(locatePath(UNIT, 'lessons.0.title').where).toEqual({ kind: 'lesson', id: 'L1' });
    expect(locatePath(UNIT, 'unit.title').where).toEqual({ kind: 'unit', id: '' });
    expect(locatePath(UNIT, 'items.9.stem').where).toBeNull();
  });
});

describe('browser-side notation checks', () => {
  it('is empty for the sample unit', () => {
    expect(mathIssues(UNIT)).toEqual([]);
  });
  it('names the field that would fail the release build', () => {
    const bad = withItem(UNIT, 'Q1.1', (i) => ({ ...i, stem: 'Try $\\frac{1}{$' }));
    const issues = mathIssues(bad);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.label).toBe('Question Q1.1 · stem');
    expect(issues[0]!.where).toEqual({ kind: 'item', id: 'Q1.1' });
  });
});

describe('documents', () => {
  it('recognises a unit document by its five parts', () => {
    expect(looksLikeUnit(UNIT)).toBe(true);
    expect(looksLikeUnit({ unit: {} })).toBe(false);
    expect(looksLikeUnit(null)).toBe(false);
  });
  it('parses JSON without throwing', () => {
    expect(parseJson('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJson('{').ok).toBe(false);
  });
  it('compares documents by content', () => {
    expect(sameDocument(UNIT, JSON.parse(JSON.stringify(UNIT)))).toBe(true);
    expect(
      sameDocument(
        UNIT,
        withItem(UNIT, 'Q1.1', (i) => ({ ...i, stem: 'x' })),
      ),
    ).toBe(false);
  });
  it('replaces an entity from JSON but never lets its id change', () => {
    const item = { ...UNIT.items[0]!, stem: 'new' };
    expect(replaceEntity(UNIT, { kind: 'item', id: 'Q1.1' }, item).items[0]!.stem).toBe('new');
    expect(() => replaceEntity(UNIT, { kind: 'item', id: 'Q1.1' }, { ...item, id: 'Q9' })).toThrow(
      /id must stay/,
    );
  });
  it('titles units and subjects for people', () => {
    expect(unitName('mathematics.quadratic-equations')).toBe('Quadratic equations');
    expect(subjectName('mathematics')).toBe('Mathematics');
    expect(subjectName('*')).toBe('All subjects');
  });
});

describe('grouping versions by unit', () => {
  it('orders units by latest change and versions newest first', () => {
    const mk = (id: string, unitId: string, at: string) => ({
      ...VERSION,
      id,
      unitId,
      createdAt: at,
    });
    const groups = groupByUnit([
      mk('a', 'm.one', '2026-01-01T00:00:00Z'),
      mk('b', 'm.two', '2026-03-01T00:00:00Z'),
      mk('c', 'm.one', '2026-02-01T00:00:00Z'),
    ]);
    expect(groups.map((g) => g.unitId)).toEqual(['m.two', 'm.one']);
    expect(groups[1]!.versions.map((v) => v.id)).toEqual(['c', 'a']);
  });
});
