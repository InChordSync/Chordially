import { describe, expect, it } from 'vitest';
import { ACTIONS, STATES, TRANSITIONS, gate } from '../src/lifecycle/rules';
import type { GateInput } from '../src/lifecycle/rules';

const clean = { solverId: 'reviewer', total: 10, matched: 10, covered: 10, required: 10 };
const input = (over: Partial<GateInput> = {}): GateInput => ({
  action: 'approve',
  state: 'in_review',
  actorId: 'reviewer',
  authorId: 'author',
  approverId: null,
  validationOk: true,
  blindSolves: [clean],
  ...over,
});

describe('lifecycle state machine', () => {
  it('allows each action only from its own state', () => {
    for (const action of ACTIONS)
      for (const state of STATES) {
        const ok = TRANSITIONS[action].from.includes(state);
        const violations = gate(
          input({
            action,
            state,
            approverId: 'reviewer',
            actorId: action === 'submit' ? 'author' : 'reviewer',
          }),
        );
        expect(
          violations.some((v) => v.startsWith('invalid_transition')),
          `${action} from ${state}`,
        ).toBe(!ok);
      }
  });
  it('has no way out of rejected or withdrawn, and nothing goes back to draft', () => {
    for (const t of Object.values(TRANSITIONS)) expect(t.to).not.toBe('draft');
    for (const action of ACTIONS)
      for (const dead of ['rejected', 'withdrawn'] as const)
        expect(TRANSITIONS[action].from).not.toContain(dead);
  });
});

describe('two-person rule', () => {
  it('the author cannot approve, reject or publish their own version', () => {
    expect(gate(input({ actorId: 'author' }))).toContain('two_person_rule');
    expect(gate(input({ action: 'reject', actorId: 'author' }))).toContain('two_person_rule');
    expect(
      gate(
        input({ action: 'publish', state: 'approved', actorId: 'author', approverId: 'reviewer' }),
      ),
    ).toContain('two_person_rule');
  });
  it('only the author submits', () => {
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'author', blindSolves: [] })),
    ).toEqual([]);
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'someone', blindSolves: [] })),
    ).toContain('only_author_may_submit');
  });
  it('publication needs an approver who is not the author', () => {
    expect(
      gate(input({ action: 'publish', state: 'approved', actorId: 'publisher', approverId: null })),
    ).toContain('two_person_rule');
    expect(
      gate(
        input({ action: 'publish', state: 'approved', actorId: 'publisher', approverId: 'author' }),
      ),
    ).toContain('two_person_rule');
    expect(
      gate(
        input({
          action: 'publish',
          state: 'approved',
          actorId: 'publisher',
          approverId: 'reviewer',
        }),
      ),
    ).toEqual([]);
  });
});

describe('blind-solve gate', () => {
  it('refuses approval without any independent solve', () => {
    expect(gate(input({ blindSolves: [] }))).toEqual(['blind_solve_required']);
  });
  it('does not count the author’s own solve', () => {
    expect(gate(input({ blindSolves: [{ ...clean, solverId: 'author' }] }))).toEqual([
      'blind_solve_required',
    ]);
  });
  it('refuses a solve that disagreed with any key, or did not cover the whole main bank', () => {
    expect(gate(input({ blindSolves: [{ ...clean, matched: 9 }] }))).toEqual([
      'blind_solve_not_clean',
    ]);
    expect(gate(input({ blindSolves: [{ ...clean, total: 8, matched: 8, covered: 8 }] }))).toEqual([
      'blind_solve_not_clean',
    ]);
    expect(
      gate(input({ blindSolves: [{ ...clean, total: 0, matched: 0, covered: 0, required: 0 }] })),
    ).toEqual(['blind_solve_not_clean']);
  });
  it('one clean independent solve is enough, even beside a failed one', () => {
    expect(gate(input({ blindSolves: [{ ...clean, solverId: 'x', matched: 3 }, clean] }))).toEqual(
      [],
    );
  });
});

describe('validation gate', () => {
  it('blocks submit, approve and publish when validation fails', () => {
    expect(
      gate(input({ action: 'submit', state: 'draft', actorId: 'author', validationOk: false })),
    ).toContain('validation_failed');
    expect(gate(input({ validationOk: false }))).toContain('validation_failed');
    expect(
      gate(
        input({
          action: 'publish',
          state: 'approved',
          actorId: 'publisher',
          approverId: 'reviewer',
          validationOk: false,
        }),
      ),
    ).toContain('validation_failed');
  });
  it('does not block withdrawal, which must always be possible', () => {
    expect(
      gate(
        input({
          action: 'withdraw',
          state: 'published',
          actorId: 'publisher',
          validationOk: false,
        }),
      ),
    ).toEqual([]);
  });
});
