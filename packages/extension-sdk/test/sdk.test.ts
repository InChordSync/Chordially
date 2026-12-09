import { describe, expect, it } from 'vitest';
import { conformanceProblems, defineExtension, ExtensionRegistry } from '../src';
import type { SubjectExtension } from '../src';

const ext = (over: Partial<SubjectExtension> = {}): SubjectExtension =>
  defineExtension({
    id: 'sample',
    version: '1.0.0',
    itemTypes: [{ id: 'sample.pick@1', responseType: 'multiple_choice', marking: 'O' }],
    contentChecks: [() => []],
    ...over,
  });

describe('extension conformance', () => {
  it('accepts a well-formed extension', () => expect(conformanceProblems(ext())).toEqual([]));
  it('requires an id, a semver version, namespaced versioned item types and at least one check', () => {
    expect(conformanceProblems(ext({ id: 'Bad Id' }))).toHaveLength(1);
    expect(conformanceProblems(ext({ version: '1' }))).toHaveLength(1);
    expect(conformanceProblems(ext({ itemTypes: [] }))).toContain('declares no item types');
    expect(
      conformanceProblems(
        ext({ itemTypes: [{ id: 'pick', responseType: 'numeric', marking: 'O' }] }),
      )[0],
    ).toMatch(/namespaced/);
    expect(conformanceProblems(ext({ contentChecks: [] }))[0]).toMatch(/no content checks/);
  });
  it('refuses marking classes that are designed only in R0', () => {
    const problems = conformanceProblems(
      ext({ itemTypes: [{ id: 'sample.essay@1', responseType: 'numeric', marking: 'H' }] }),
    );
    expect(problems[0]).toMatch(/designed only/);
  });
});

describe('extension registry', () => {
  it('registers, looks up and runs a subject’s checks', () => {
    const r = new ExtensionRegistry();
    r.register(ext({ contentChecks: [() => ['bad key']] }));
    expect(r.get('sample')?.version).toBe('1.0.0');
    expect(r.check('sample', {})).toEqual(['bad key']);
    expect(r.check('unregistered', {})).toEqual([]);
  });
  it('refuses a duplicate subject, a clashing item type and a non-conforming extension', () => {
    const r = new ExtensionRegistry();
    r.register(ext());
    expect(() => r.register(ext())).toThrow(/already registered/);
    expect(() => r.register(ext({ id: 'other' }))).toThrow(/already provided by sample/);
    expect(() => r.register(ext({ id: 'x', version: 'nope' }))).toThrow(/does not conform/);
  });
});
