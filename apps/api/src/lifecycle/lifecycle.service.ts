import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mark } from '@chordially/assessment-core';
import type { UnitSource } from '@chordially/content-tools';
import { AuditService } from '../audit/audit.service';
import { canonical, sha256Hex } from '../common/canonical';
import type { Clock } from '../common/clock';
import { fromZod } from '../common/problem.filter';
import { CLOCK, CONTENT_STORE } from '../common/tokens';
import { analyse, buildView, parseSource } from './analysis';
import type {
  BlindSolveRecord,
  ContentStore,
  PointerRecord,
  ReleaseRecord,
  VersionPatch,
  VersionRecord,
} from './content.store';
import { ACTIONS, gate, TRANSITIONS } from './rules';
import type { BlindSolveSummary, LifecycleAction } from './rules';

const MAIN = 'main';

export const summarise = (s: BlindSolveRecord): BlindSolveSummary => ({
  solverId: s.solverId,
  total: s.total,
  matched: s.matched,
  covered: s.covered,
  required: s.required,
});

@Injectable()
export class LifecycleService {
  constructor(
    @Inject(CONTENT_STORE) private readonly store: ContentStore,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async load(subjectId: string, id: string): Promise<VersionRecord> {
    const v = await this.store.getVersion(id);
    // A version under another subject is reported as missing, so scope cannot be probed by id.
    if (!v || v.subjectId !== subjectId) throw new NotFoundException('Version not found');
    return v;
  }

  private log(
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    reason: string | null,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.record({
      actorType: 'staff',
      actorId,
      action,
      targetType,
      targetId,
      reason,
      metadata,
    });
  }

  async create(
    subjectId: string,
    actorId: string,
    input: unknown,
    reason: string,
  ): Promise<VersionRecord> {
    const parsed = parseSource(input);
    if (!parsed.success) throw fromZod(parsed.error);
    const source = parsed.data as UnitSource;
    // The route's subject is what RBAC checked, so the content must belong to it.
    if (source.unit.subject.id !== subjectId) throw new BadRequestException('subject_mismatch');
    const rec: VersionRecord = {
      id: randomUUID(),
      subjectId,
      unitId: source.unit.id,
      label: source.unit.packVersion,
      state: 'draft',
      contentHash: sha256Hex(canonical(source)),
      source: parsed.data,
      validation: analyse(source),
      authorId: actorId,
      createdAt: this.clock.now(),
      submittedAt: null,
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      publishedBy: null,
      publishedAt: null,
      withdrawnBy: null,
      withdrawnAt: null,
    };
    await this.store.createVersion(rec);
    await this.log(actorId, 'content.version.created', 'content_version', rec.id, reason, {
      subjectId,
      unitId: rec.unitId,
      label: rec.label,
      contentHash: rec.contentHash,
      validationOk: rec.validation.ok,
    });
    return rec;
  }

  list(subjectId: string) {
    return this.store.listVersions(subjectId);
  }

  async detail(subjectId: string, id: string) {
    const version = await this.load(subjectId, id);
    const [solves, notes] = await Promise.all([
      this.store.listBlindSolves(id),
      this.store.listNotes(id),
    ]);
    return { version, solves, notes };
  }

  /** The unit as a solver sees it: questions only, no keys and no solutions. */
  async blindView(subjectId: string, id: string) {
    const v = await this.load(subjectId, id);
    if (!v.validation.ok) throw new ConflictException('validation_failed');
    return {
      versionId: v.id,
      contentHash: v.contentHash,
      items: buildView(v.source as UnitSource, v.createdAt).items.filter((i) => i.bank === MAIN),
    };
  }

  /**
   * An independent solve of the main bank, marked by the server against the keys. The gate to approval is a
   * solve by someone other than the author that agrees with every key.
   */
  async blindSolve(
    subjectId: string,
    actorId: string,
    id: string,
    answers: Record<string, string>,
  ) {
    const v = await this.load(subjectId, id);
    if (v.state !== 'in_review')
      throw new ConflictException(`invalid_transition:${v.state}->blind_solve`);
    if (actorId === v.authorId) throw new ForbiddenException('two_person_rule');
    if (!v.validation.ok) throw new ConflictException('validation_failed');
    const view = buildView(v.source as UnitSource, v.createdAt);
    const main = view.items.filter((i) => i.bank === MAIN);
    const mainIds = new Set(main.map((i) => i.id));
    const unknown = Object.keys(answers).filter((k) => !mainIds.has(k));
    if (unknown.length > 0)
      throw new BadRequestException(`unknown_items:${unknown.slice(0, 5).join(',')}`);
    const mismatched = Object.entries(answers)
      .filter(([itemId, response]) => {
        const key = view.keys.get(itemId);
        const result = key ? mark(key, response) : null;
        return !result || !result.recognised || !result.correct;
      })
      .map(([itemId]) => itemId)
      .sort();
    const total = Object.keys(answers).length;
    const rec: BlindSolveRecord = {
      id: randomUUID(),
      versionId: id,
      solverId: actorId,
      contentHash: v.contentHash,
      createdAt: this.clock.now(),
      total,
      matched: total - mismatched.length,
      covered: total,
      required: main.length,
      mismatchedItemIds: mismatched,
    };
    await this.store.addBlindSolve(rec);
    await this.log(actorId, 'content.blind_solve.recorded', 'content_version', id, null, {
      subjectId,
      contentHash: v.contentHash,
      total,
      matched: rec.matched,
      covered: rec.covered,
      required: rec.required,
      mismatches: mismatched.length,
    });
    // The solver learns only how many disagreed and which items, never the keys.
    return {
      total,
      matched: rec.matched,
      covered: rec.covered,
      required: rec.required,
      mismatchedItemIds: mismatched,
      clean: mismatched.length === 0 && rec.covered >= rec.required,
    };
  }

  async addNote(
    subjectId: string,
    actorId: string,
    id: string,
    source: 'human' | 'ai',
    text: string,
  ) {
    await this.load(subjectId, id);
    const rec = {
      id: randomUUID(),
      versionId: id,
      authorId: actorId,
      source,
      text,
      createdAt: this.clock.now(),
    };
    await this.store.addNote(rec);
    await this.log(actorId, 'content.note.added', 'content_version', id, null, { source });
    return rec;
  }

  /** Runs one lifecycle action: gates first, then a conditional state change, then the audit entry. */
  async act(
    subjectId: string,
    actorId: string,
    id: string,
    action: LifecycleAction,
    reason: string,
  ) {
    if (!ACTIONS.includes(action)) throw new BadRequestException('unknown_action');
    const v = await this.load(subjectId, id);
    const solves = await this.store.listBlindSolves(id);
    // Publication re-runs the checks rather than trusting the result stored at creation.
    const validationOk =
      action === 'publish' ? analyse(v.source as UnitSource).ok : v.validation.ok;
    const violations = gate({
      action,
      state: v.state,
      actorId,
      authorId: v.authorId,
      approverId: v.decidedBy,
      validationOk,
      blindSolves: solves.map(summarise),
    });
    if (violations.length > 0) {
      await this.log(actorId, 'content.version.refused', 'content_version', id, reason, {
        subjectId,
        attempted: action,
        violations,
      });
      if (violations.some((x) => x === 'two_person_rule' || x === 'only_author_may_submit'))
        throw new ForbiddenException(violations.join(','));
      throw new ConflictException(violations.join(','));
    }
    const now = this.clock.now();
    const to = TRANSITIONS[action].to;
    const patch: VersionPatch =
      action === 'submit'
        ? { submittedAt: now }
        : action === 'approve' || action === 'reject'
          ? { decidedBy: actorId, decidedAt: now, decisionReason: reason }
          : action === 'publish'
            ? { publishedBy: actorId, publishedAt: now }
            : { withdrawnBy: actorId, withdrawnAt: now };
    if (!(await this.store.transition(id, v.state, to, patch)))
      throw new ConflictException('state_changed');

    let releaseId: string | undefined;
    if (action === 'publish') releaseId = await this.release(v, actorId, now);
    if (action === 'withdraw') await this.unrelease(v, actorId, now);
    await this.log(actorId, `content.version.${action}`, 'content_version', id, reason, {
      subjectId,
      unitId: v.unitId,
      from: v.state,
      to,
      contentHash: v.contentHash,
      ...(releaseId ? { releaseId } : {}),
    });
    return { id, state: to, ...(releaseId ? { releaseId } : {}) };
  }

  private async release(v: VersionRecord, actorId: string, now: Date): Promise<string> {
    const rel: ReleaseRecord = {
      id: randomUUID(),
      subjectId: v.subjectId,
      unitId: v.unitId,
      versionId: v.id,
      contentHash: v.contentHash,
      createdAt: now,
      createdBy: actorId,
      withdrawnAt: null,
    };
    await this.store.createRelease(rel);
    const before = await this.store.getPointer(v.subjectId, v.unitId);
    await this.store.setPointer({
      subjectId: v.subjectId,
      unitId: v.unitId,
      releaseId: rel.id,
      updatedAt: now,
      updatedBy: actorId,
    });
    await this.log(
      actorId,
      'content.pointer.moved',
      'content_pointer',
      `${v.subjectId}/${v.unitId}`,
      'publish',
      { from: before?.releaseId ?? null, to: rel.id },
    );
    return rel.id;
  }

  /** Withdrawing a published version retires its release; the pointer falls back to the latest earlier live release. */
  private async unrelease(v: VersionRecord, actorId: string, now: Date) {
    const releases = await this.store.listReleases(v.subjectId);
    const mine = releases.find((r) => r.versionId === v.id && !r.withdrawnAt);
    if (!mine) return;
    await this.store.withdrawRelease(mine.id, now);
    const pointer = await this.store.getPointer(v.subjectId, v.unitId);
    if (pointer?.releaseId !== mine.id) return;
    const fallback = releases
      .filter(
        (r) =>
          r.unitId === v.unitId &&
          r.id !== mine.id &&
          !r.withdrawnAt &&
          r.createdAt <= mine.createdAt,
      )
      .at(-1);
    await this.store.setPointer({
      subjectId: v.subjectId,
      unitId: v.unitId,
      releaseId: fallback?.id ?? null,
      updatedAt: now,
      updatedBy: actorId,
    });
    await this.log(
      actorId,
      'content.pointer.moved',
      'content_pointer',
      `${v.subjectId}/${v.unitId}`,
      'withdraw',
      { from: mine.id, to: fallback?.id ?? null },
    );
  }

  async releases(subjectId: string) {
    const [releases, versions] = await Promise.all([
      this.store.listReleases(subjectId),
      this.store.listVersions(subjectId),
    ]);
    const units = [...new Set(versions.map((v) => v.unitId))];
    const pointers = (
      await Promise.all(units.map((u) => this.store.getPointer(subjectId, u)))
    ).filter((p): p is PointerRecord => !!p);
    return { releases, pointers };
  }

  /** Rollback or roll-forward: point a unit at any live release of that unit. */
  async movePointer(
    subjectId: string,
    actorId: string,
    unitId: string,
    releaseId: string,
    reason: string,
  ) {
    const rel = await this.store.getRelease(releaseId);
    if (!rel || rel.subjectId !== subjectId || rel.unitId !== unitId)
      throw new NotFoundException('Release not found');
    if (rel.withdrawnAt) throw new ConflictException('release_withdrawn');
    const before = await this.store.getPointer(subjectId, unitId);
    await this.store.setPointer({
      subjectId,
      unitId,
      releaseId,
      updatedAt: this.clock.now(),
      updatedBy: actorId,
    });
    await this.log(
      actorId,
      'content.pointer.moved',
      'content_pointer',
      `${subjectId}/${unitId}`,
      reason,
      { from: before?.releaseId ?? null, to: releaseId },
    );
  }
}
