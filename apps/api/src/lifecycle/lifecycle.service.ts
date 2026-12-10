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
import { PackUnit } from '@chordially/contracts';
import type { UnitSource } from '@chordially/content-tools';
import { AuditService } from '../audit/audit.service';
import { canonical, sha256Hex } from '../common/canonical';
import type { Clock } from '../common/clock';
import { fromZod } from '../common/problem.filter';
import { CLOCK, CONFIG, CONTENT_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import {
  analyse,
  buildReleasePack,
  buildView,
  parseSource,
  readiness,
  withStatus,
} from './analysis';
import { PointerMoved, ReleaseConflict } from './content.store';
import type {
  BlindSolveRecord,
  ContentStore,
  Environment,
  EvidenceGuard,
  PointerRecord,
  ReleaseRecord,
  VersionEvidence,
  VersionPatch,
  VersionRecord,
} from './content.store';
import type { NewAudit } from '../platform/platform.store';
import { ACTIONS, countedReviews, gate, openBlockingCount, TRANSITIONS } from './rules';
import type { BlindSolveSummary, LifecycleAction } from './rules';

const MAIN = 'main';
/** Independent solves one reviewer may record for one version. */
export const MAX_SOLVE_ATTEMPTS = 5;

export const summarise = (s: BlindSolveRecord): BlindSolveSummary => ({
  solverId: s.solverId,
  total: s.total,
  matched: s.matched,
  covered: s.covered,
  required: s.required,
});

/** A gate that refused inside the write, on the evidence read under the version's lock. Nothing was written. */
class GateRefusal extends Error {
  constructor(
    readonly violations: string[],
    readonly evidence: VersionEvidence,
  ) {
    super(violations.join(','));
  }
}

/** What an approval decision rests on, as counts: never a reviewer's identity, a finding's text or a private note. */
const reviewFacts = (e: VersionEvidence) => {
  const input = {
    authorId: e.version.authorId,
    versionId: e.version.id,
    contentHash: e.version.contentHash,
    reviews: e.reviews,
    findings: e.findings,
  };
  const counted = countedReviews(input);
  return {
    submittedReviews: counted.length,
    cleanReviews: counted.filter((r) => r.outcome === 'clean').length,
    openBlockingFindings: openBlockingCount(input),
  };
};

@Injectable()
export class LifecycleService {
  constructor(
    @Inject(CONTENT_STORE) private readonly store: ContentStore,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** Whether a production deployment serves the production pointer: set by the operator, never by a request. */
  private get productionAvailable() {
    return this.config.CONTENT_PRODUCTION_RELEASES === 'enabled';
  }
  private requireEnvironment(environment: Environment) {
    if (environment === 'production' && !this.productionAvailable)
      throw new ConflictException('production_unavailable');
  }

  private async load(subjectId: string, id: string): Promise<VersionRecord> {
    const v = await this.store.getVersion(id);
    // A version under another subject is reported as missing, so scope cannot be probed by id.
    if (!v || v.subjectId !== subjectId) throw new NotFoundException('Version not found');
    return v;
  }

  /** An audit entry as data: the store commits it in the same transaction as the change it describes. */
  private entry(
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    reason: string | null,
    metadata: Record<string, unknown>,
  ): NewAudit {
    return {
      at: this.clock.now(),
      actorType: 'staff',
      actorId,
      action,
      targetType,
      targetId,
      reason,
      metadata,
    };
  }

  async create(
    subjectId: string,
    actorId: string,
    input: unknown,
    reason: string,
    basedOn?: string,
  ): Promise<VersionRecord> {
    const parsed = parseSource(input);
    if (!parsed.success) throw fromZod(parsed.error);
    // A new version is a draft, so its content is a draft whatever the document claims about itself.
    const source = withStatus(parsed.data as UnitSource, 'draft');
    // The route's subject is what RBAC checked, so the content must belong to it.
    if (source.unit.subject.id !== subjectId) throw new BadRequestException('subject_mismatch');
    // A draft made by editing an existing version stays in that version's unit: the unit id is not editable.
    let siblings = 0;
    if (basedOn) {
      const parent = await this.load(subjectId, basedOn);
      if (parent.unitId !== source.unit.id) throw new BadRequestException('unit_mismatch');
      siblings = (await this.store.listVersions(subjectId)).filter(
        (v) => v.unitId === parent.unitId && v.createdAt > parent.createdAt,
      ).length;
    }
    const rec: VersionRecord = {
      id: randomUUID(),
      subjectId,
      unitId: source.unit.id,
      label: source.unit.packVersion,
      state: 'draft',
      contentHash: sha256Hex(canonical(source)),
      source,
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
    await this.store.createVersion(
      rec,
      this.entry(actorId, 'content.version.created', 'content_version', rec.id, reason, {
        subjectId,
        unitId: rec.unitId,
        label: rec.label,
        contentHash: rec.contentHash,
        validationOk: rec.validation.ok,
        ...(basedOn ? { basedOn, newerVersionsAtSave: siblings } : {}),
      }),
    );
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

  /**
   * The stored source, answer keys included. While a version is in review only its author may read it, so a reviewer
   * who also holds content.edit cannot learn the keys they are about to be tested on. Every read is audited, by
   * reference to the version only: never its content. The audit entry is written before the source is released, so a
   * failed write means no read.
   */
  async readSource(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    if (v.state === 'in_review' && v.authorId !== actorId)
      throw new ForbiddenException('source_withheld_in_review');
    await this.audit.record({
      actorType: 'staff',
      actorId,
      action: 'content.version.source_read',
      targetType: 'content_version',
      targetId: id,
      reason: null,
      metadata: { subjectId, unitId: v.unitId, state: v.state, contentHash: v.contentHash },
    });
    return v.source;
  }

  /**
   * The unit as a solver sees it: the learner-facing lessons and questions, no keys and no solutions. The author has
   * the source and so never reviews their own version through this route.
   */
  async blindView(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    if (v.authorId === actorId) throw new ForbiddenException('two_person_rule');
    if (!v.validation.ok) throw new ConflictException('validation_failed');
    const pack = buildReleasePack(v.source, v.createdAt);
    const unit = PackUnit.parse(
      JSON.parse(
        (pack.publicFiles.find((f) => f.path === 'unit.json') as { content: string }).content,
      ),
    );
    return {
      versionId: v.id,
      contentHash: v.contentHash,
      unit: {
        id: unit.id,
        title: unit.title,
        objectives: unit.objectives.map((o) => ({
          id: o.id,
          title: o.title,
          titleHtml: o.titleHtml,
        })),
        lessons: unit.lessons,
        misconceptions: unit.misconceptions,
      },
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
    expectedHash?: string,
  ) {
    const v = await this.load(subjectId, id);
    // The solve belongs to exactly the content the reviewer was shown.
    if (expectedHash && expectedHash !== v.contentHash)
      throw new ConflictException('version_changed');
    if (v.state !== 'in_review')
      throw new ConflictException(`invalid_transition:${v.state}->blind_solve`);
    if (actorId === v.authorId) throw new ForbiddenException('two_person_rule');
    if (!v.validation.ok) throw new ConflictException('validation_failed');
    // Marking feedback names the items that disagreed, so attempts are limited: it cannot be used to search for keys.
    const attempts = (await this.store.listBlindSolves(id)).filter((s) => s.solverId === actorId);
    if (attempts.length >= MAX_SOLVE_ATTEMPTS)
      throw new ConflictException('blind_solve_attempts_exhausted');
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
    const recorded = await this.store.addBlindSolve(
      rec,
      this.entry(actorId, 'content.blind_solve.recorded', 'content_version', id, null, {
        subjectId,
        contentHash: v.contentHash,
        total,
        matched: rec.matched,
        covered: rec.covered,
        required: rec.required,
        mismatches: mismatched.length,
      }),
      MAX_SOLVE_ATTEMPTS,
    );
    if (!recorded) throw new ConflictException('blind_solve_attempts_exhausted');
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
    await this.store.addNote(
      rec,
      this.entry(actorId, 'content.note.added', 'content_version', id, null, { source }),
    );
    return rec;
  }

  /** Re-runs validation on a stored source; a source that cannot even be analysed does not validate. */
  private revalidates(source: unknown): boolean {
    try {
      return analyse(source as UnitSource).ok;
    } catch {
      return false;
    }
  }

  /**
   * Development and test fixture: publishes a source as release 1 on both pointers, in one transaction, if the unit has
   * no release yet. It is a system action with its own audit entries and is refused by configuration in production.
   */
  async seed(source: UnitSource, publishedAt?: Date): Promise<void> {
    const subjectId = source.unit.subject.id;
    const existing = (await this.store.listReleases(subjectId)).filter(
      (r) => r.unitId === source.unit.id,
    );
    if (existing.length > 0) return;
    const now = publishedAt ?? this.clock.now();
    const author = 'system:seed';
    const rec: VersionRecord = {
      id: randomUUID(),
      subjectId,
      unitId: source.unit.id,
      label: source.unit.packVersion,
      state: 'approved',
      contentHash: sha256Hex(canonical(source)),
      source,
      validation: analyse(source),
      authorId: author,
      createdAt: now,
      submittedAt: now,
      decidedBy: 'system:seed-approver',
      decidedAt: now,
      decisionReason: 'seed fixture',
      publishedBy: null,
      publishedAt: null,
      withdrawnBy: null,
      withdrawnAt: null,
    };
    if (!rec.validation.ok)
      throw new Error(`Seed content failed validation: ${rec.validation.problems.join('; ')}`);
    const sys = (
      action: string,
      targetType: string,
      targetId: string,
      metadata: Record<string, unknown>,
    ): NewAudit => ({
      at: now,
      actorType: 'system',
      actorId: author,
      action,
      targetType,
      targetId,
      reason: 'seed fixture',
      metadata,
    });
    await this.store.createVersion(
      rec,
      sys('content.seed.created', 'content_version', rec.id, { unitId: rec.unitId }),
    );
    const rel = this.newRelease(rec, 1, null, author, now);
    const pointers = (['staging', 'production'] as const).map((e) =>
      this.pointer(rec, e, rel.id, author, now),
    );
    await this.store.transition(
      rec.id,
      'approved',
      'published',
      { publishedBy: 'system:seed-publisher', publishedAt: now },
      {
        release: rel,
        pointers,
        audits: [
          sys('content.seed.published', 'content_version', rec.id, {
            releaseId: rel.id,
            sequence: 1,
          }),
          ...pointers.map((p) =>
            this.moved(author, rec, p.environment, null, rel.id, 'seed fixture', 'publish'),
          ),
        ],
      },
    );
  }

  /** The version's evidence as the store holds it now. */
  private async evidence(v: VersionRecord): Promise<VersionEvidence> {
    const [solves, reviews, findings] = await Promise.all([
      this.store.listBlindSolves(v.id),
      this.store.listReviews(v.id),
      this.store.listFindings(v.id),
    ]);
    return { version: v, solves, reviews, findings };
  }

  /** Every gate for one action, on one consistent read of the version's evidence. */
  private violations(action: LifecycleAction, actorId: string, e: VersionEvidence): string[] {
    const v = e.version;
    return gate({
      action,
      state: v.state,
      actorId,
      authorId: v.authorId,
      approverId: v.decidedBy,
      // Publication re-runs the checks rather than trusting the result stored at creation.
      validationOk: action === 'publish' ? this.revalidates(v.source) : v.validation.ok,
      readyForLearners:
        action === 'approve' || action === 'publish' ? readiness(v.source).length === 0 : true,
      blindSolves: e.solves.map(summarise),
      versionId: v.id,
      contentHash: v.contentHash,
      reviews: e.reviews,
      findings: e.findings,
    });
  }

  /** A refusal changes no state, so it is audited on its own, with counts only, and then reported to the caller. */
  private async refuse(
    subjectId: string,
    actorId: string,
    id: string,
    action: LifecycleAction,
    reason: string,
    violations: string[],
    e: VersionEvidence,
  ): Promise<never> {
    await this.audit.record({
      actorType: 'staff',
      actorId,
      action: 'content.version.refused',
      targetType: 'content_version',
      targetId: id,
      reason,
      metadata: {
        subjectId,
        attempted: action,
        violations,
        ...(violations.includes('blocking_findings_open')
          ? { openBlockingFindings: reviewFacts(e).openBlockingFindings }
          : {}),
      },
    });
    if (violations.some((x) => x === 'two_person_rule' || x === 'only_author_may_submit'))
      throw new ForbiddenException(violations.join(','));
    throw new ConflictException(violations.join(','));
  }

  /**
   * Whether the caller could approve the version now, and why not: the same gate approval runs, as reason codes and
   * counts. It names no reviewer and carries no finding text or private note.
   */
  async approval(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    const e = await this.evidence(v);
    const reasons = this.violations('approve', actorId, e);
    return {
      versionId: id,
      state: v.state,
      eligible: reasons.length === 0,
      reasons,
      ...reviewFacts(e),
      reviewsInProgress: e.reviews.filter(
        (r) => r.status === 'in_progress' && r.reviewerId !== v.authorId,
      ).length,
    };
  }

  /**
   * Runs one lifecycle action: gates first, then a conditional state change with its audit entry. The gates run twice:
   * once on a plain read, to refuse early, and again inside the write on the evidence read under the version's lock,
   * so a review submitted or a finding changed concurrently can never slip past an approval or a publication.
   */
  async act(
    subjectId: string,
    actorId: string,
    id: string,
    action: LifecycleAction,
    reason: string,
  ) {
    if (!ACTIONS.includes(action)) throw new BadRequestException('unknown_action');
    const v = await this.load(subjectId, id);
    const read = await this.evidence(v);
    const before = this.violations(action, actorId, read);
    if (before.length > 0) await this.refuse(subjectId, actorId, id, action, reason, before, read);
    // Filled in by the guard from the evidence it checked, so the audit entry records what the decision rested on.
    const decided: Record<string, unknown> = {};
    const guard: EvidenceGuard = (e) => {
      const violations = this.violations(action, actorId, e);
      if (violations.length > 0) throw new GateRefusal(violations, e);
      Object.assign(decided, reviewFacts(e));
    };
    const now = this.clock.now();
    const to = TRANSITIONS[action].to;
    // Revocation changes the state only: the original approval (who, when, why) stays on the version, and the
    // revocation's own actor, time and reason are in its audit entry, written in the same transaction.
    const patch: VersionPatch =
      action === 'submit'
        ? { submittedAt: now }
        : action === 'approve' || action === 'reject'
          ? { decidedBy: actorId, decidedAt: now, decisionReason: reason }
          : action === 'publish'
            ? { publishedBy: actorId, publishedAt: now }
            : action === 'revoke_approval'
              ? {}
              : { withdrawnBy: actorId, withdrawnAt: now };
    const base = this.entry(actorId, `content.version.${action}`, 'content_version', id, reason, {
      subjectId,
      unitId: v.unitId,
      from: v.state,
      to,
      contentHash: v.contentHash,
      ...(action === 'approve' || action === 'publish' || action === 'revoke_approval'
        ? { review: decided }
        : {}),
      ...(action === 'revoke_approval'
        ? { revokedApproval: { approvedBy: v.decidedBy, approvedAt: v.decidedAt } }
        : {}),
    });
    const all = (await this.store.listReleases(subjectId)).filter((r) => r.unitId === v.unitId);
    const nextSeq = Math.max(0, ...all.map((r) => r.sequence)) + 1;
    if (action === 'publish') {
      // A release that cannot be built must never be committed: learners would get 503 for it.
      try {
        // Built exactly as learners will be served it: as approved content.
        buildReleasePack(v.source, now, 'approved');
      } catch {
        throw new ConflictException('pack_build_failed');
      }
    }
    let change: Parameters<ContentStore['transition']>[4] = { audits: [base] };
    let releaseId: string | undefined;
    let sequence: number | undefined;
    if (action === 'publish') {
      // One transaction: the state change, the release, the staging pointer and their audit entries.
      const rel = this.newRelease(v, nextSeq, null, actorId, now);
      releaseId = rel.id;
      sequence = rel.sequence;
      const before = await this.store.getPointer(subjectId, v.unitId, 'staging');
      change = {
        release: rel,
        pointers: [this.pointer(v, 'staging', rel.id, actorId, now)],
        expect: [this.expected(v, 'staging', before?.releaseId ?? null)],
        audits: [
          { ...base, metadata: { ...base.metadata, releaseId: rel.id, sequence: rel.sequence } },
          this.moved(
            actorId,
            v,
            'staging',
            before?.releaseId ?? null,
            rel.id,
            'publish',
            'publish',
          ),
        ],
      };
    } else if (action === 'withdraw') {
      change = await this.withdrawChange(v, base, all, nextSeq, actorId, now);
    }
    try {
      if (!(await this.store.transition(id, v.state, to, patch, change, guard)))
        throw new ConflictException('state_changed');
    } catch (e) {
      if (e instanceof GateRefusal)
        await this.refuse(subjectId, actorId, id, action, reason, e.violations, e.evidence);
      if (e instanceof ReleaseConflict) throw new ConflictException('release_sequence_taken_retry');
      if (e instanceof PointerMoved) throw new ConflictException(e.code);
      throw e;
    }
    return { id, state: to, ...(releaseId ? { releaseId, sequence } : {}) };
  }

  private newRelease(
    v: { id: string; subjectId: string; unitId: string; contentHash: string },
    sequence: number,
    restores: string | null,
    actorId: string,
    now: Date,
  ): ReleaseRecord {
    return {
      id: randomUUID(),
      subjectId: v.subjectId,
      unitId: v.unitId,
      versionId: v.id,
      contentHash: v.contentHash,
      sequence,
      restoresReleaseId: restores,
      createdAt: now,
      createdBy: actorId,
      withdrawnAt: null,
    };
  }

  private pointer(
    v: { subjectId: string; unitId: string },
    environment: Environment,
    releaseId: string | null,
    actorId: string,
    now: Date,
  ): PointerRecord {
    return {
      subjectId: v.subjectId,
      unitId: v.unitId,
      environment,
      releaseId,
      updatedAt: now,
      updatedBy: actorId,
    };
  }

  private expected(
    v: { subjectId: string; unitId: string },
    environment: Environment,
    releaseId: string | null,
  ) {
    return { subjectId: v.subjectId, unitId: v.unitId, environment, releaseId };
  }

  private moved(
    actorId: string,
    v: { subjectId: string; unitId: string },
    environment: Environment,
    from: string | null,
    to: string | null,
    reason: string,
    cause: PointerCause,
  ): NewAudit {
    return this.entry(
      actorId,
      'content.pointer.moved',
      'content_pointer',
      `${v.subjectId}/${v.unitId}/${environment}`,
      reason,
      { subjectId: v.subjectId, unitId: v.unitId, environment, from, to, cause },
    );
  }

  /**
   * Withdrawing a version retires every release of it. An environment that pointed at one falls back through a NEW
   * release, so release sequences never go backwards (SAD 12.7, 16.13). Each environment chooses its own fallback:
   *
   * - staging: the newest live release of another version;
   * - production: the newest live release of another version that production itself has served (see
   *   `servedInProduction`). Content that only ever reached staging is never put in front of learners this way; with
   *   no such release, production is left empty.
   *
   * When both environments fall back to the same release they share one new release; otherwise each gets its own.
   */
  private async withdrawChange(
    v: VersionRecord,
    base: NewAudit,
    all: ReleaseRecord[],
    nextSeq: number,
    actorId: string,
    now: Date,
  ): Promise<Parameters<ContentStore['transition']>[4]> {
    const retired = all.filter((r) => r.versionId === v.id && !r.withdrawnAt);
    const retiredIds = new Set(retired.map((r) => r.id));
    const others = all.filter((r) => !r.withdrawnAt && r.versionId !== v.id);
    const expect = [];
    const affected: PointerRecord[] = [];
    for (const env of ['staging', 'production'] as const) {
      const p = await this.store.getPointer(v.subjectId, v.unitId, env);
      expect.push(this.expected(v, env, p?.releaseId ?? null));
      if (p?.releaseId && retiredIds.has(p.releaseId)) affected.push(p);
    }
    const served = affected.some((p) => p.environment === 'production')
      ? await this.servedInProduction(v.subjectId, v.unitId)
      : new Set<string>();
    const fallbackFor: Record<Environment, ReleaseRecord | undefined> = {
      staging: others.at(-1),
      production: others.filter((r) => served.has(r.id)).at(-1),
    };
    // One new release per distinct fallback, numbered above every earlier release of the unit.
    const created = new Map<string, ReleaseRecord>();
    let seq = nextSeq;
    for (const p of affected) {
      const target = fallbackFor[p.environment];
      if (!target || created.has(target.id)) continue;
      created.set(
        target.id,
        this.newRelease(
          {
            id: target.versionId,
            subjectId: v.subjectId,
            unitId: v.unitId,
            contentHash: target.contentHash,
          },
          seq++,
          target.id,
          actorId,
          now,
        ),
      );
    }
    const to = (env: Environment) => {
      const target = fallbackFor[env];
      return target ? (created.get(target.id)?.id ?? null) : null;
    };
    return {
      ...(created.size ? { releases: [...created.values()] } : {}),
      ...(retired.length ? { withdrawReleaseIds: { ids: [...retiredIds], at: now } } : {}),
      expect,
      ...(created.size ? { liveReleaseIds: [...created.keys()] } : {}),
      pointers: affected.map((p) =>
        this.pointer(v, p.environment, to(p.environment), actorId, now),
      ),
      audits: [
        base,
        ...affected.map((p) =>
          this.moved(
            actorId,
            v,
            p.environment,
            p.releaseId,
            to(p.environment),
            'withdraw',
            'withdraw',
          ),
        ),
      ],
    };
  }

  /**
   * The releases production has ever served for a unit: every `to` of its `content.pointer.moved` audit events. Each
   * production pointer write (seed, promotion, rollback, withdrawal fallback) commits in the same transaction as that
   * event, and audit events can be neither changed nor deleted (database triggers), so the set only ever grows and a
   * release is in it only if production really pointed at it. A release sequence is never taken as evidence.
   */
  private async servedInProduction(subjectId: string, unitId: string): Promise<Set<string>> {
    const served = new Set<string>();
    const targetId = `${subjectId}/${unitId}/production`;
    for (let beforeId: number | undefined; ;) {
      const page = await this.audit.search({
        action: 'content.pointer.moved',
        targetType: 'content_pointer',
        targetId,
        limit: 500,
        ...(beforeId !== undefined ? { beforeId } : {}),
      });
      for (const e of page) {
        const to = (e.metadata as Record<string, unknown>)['to'];
        if (typeof to === 'string') served.add(to);
      }
      if (page.length < 500) break;
      beforeId = page[page.length - 1]!.id;
    }
    return served;
  }

  async releases(subjectId: string) {
    const [releases, pointers] = await Promise.all([
      this.store.listReleases(subjectId),
      this.store.listPointers(subjectId),
    ]);
    const served = new Map<string, Set<string>>();
    for (const unitId of new Set(releases.map((r) => r.unitId)))
      served.set(unitId, await this.servedInProduction(subjectId, unitId));
    return {
      releases: releases.map((r) => ({
        ...r,
        servedInProduction: served.get(r.unitId)?.has(r.id) ?? false,
      })),
      pointers,
      environments: { staging: true, production: this.productionAvailable },
    };
  }

  /**
   * Staging to production. Promotion only moves forward; going back is a rollback. The author of the release's content
   * never promotes it (the two-person rule that keeps them from publishing it also keeps them from making it public).
   * `expectedProductionReleaseId`, when given, is what the caller saw in production: if it has moved, nothing changes.
   */
  async promote(
    subjectId: string,
    actorId: string,
    unitId: string,
    releaseId: string,
    reason: string,
    expectedProductionReleaseId?: string | null,
  ) {
    this.requireEnvironment('production');
    const rel = await this.liveRelease(subjectId, unitId, releaseId);
    const staging = await this.store.getPointer(subjectId, unitId, 'staging');
    if (staging?.releaseId !== rel.id) throw new ConflictException('release_not_on_staging');
    const version = await this.store.getVersion(rel.versionId);
    if (!version || version.authorId === actorId) throw new ForbiddenException('two_person_rule');
    const prod = await this.store.getPointer(subjectId, unitId, 'production');
    const live = prod?.releaseId ?? null;
    if (expectedProductionReleaseId !== undefined && expectedProductionReleaseId !== live)
      throw new ConflictException('pointer_moved');
    const current = live ? await this.store.getRelease(live) : undefined;
    if (current && rel.sequence <= current.sequence)
      throw new ConflictException('not_newer_than_production_use_rollback');
    const now = this.clock.now();
    await this.apply({
      pointers: [this.pointer(rel, 'production', rel.id, actorId, now)],
      expect: [this.expected(rel, 'staging', rel.id), this.expected(rel, 'production', live)],
      liveReleaseIds: [rel.id],
      audits: [this.moved(actorId, rel, 'production', live, rel.id, reason, 'promote')],
    });
    return { environment: 'production' as const, releaseId: rel.id, sequence: rel.sequence };
  }

  /**
   * Rollback or roll-forward in one environment. Devices refuse a manifest whose sequence goes backwards, so this
   * creates a NEW release, numbered above every earlier one, that restores the chosen release's content.
   *
   * In production a rollback only goes back to a release older than the live one that production has served, and
   * never by the author of that
   * content: newer content reaches production by promotion from staging. `expectedReleaseId`, when given, is what the
   * caller saw live in that environment: if it has moved, nothing changes.
   */
  async rollback(
    subjectId: string,
    actorId: string,
    unitId: string,
    environment: Environment,
    targetId: string,
    reason: string,
    expectedReleaseId?: string | null,
  ) {
    this.requireEnvironment(environment);
    const target = await this.liveRelease(subjectId, unitId, targetId);
    const pointer = await this.store.getPointer(subjectId, unitId, environment);
    const live = pointer?.releaseId ?? null;
    if (expectedReleaseId !== undefined && expectedReleaseId !== live)
      throw new ConflictException('pointer_moved');
    const current = live ? await this.store.getRelease(live) : undefined;
    if (
      current &&
      current.contentHash === target.contentHash &&
      current.versionId === target.versionId
    )
      throw new ConflictException('already_live');
    if (environment === 'production') {
      if (!current || target.sequence >= current.sequence)
        throw new ConflictException('not_older_than_production_use_promote');
      // Going back means going back to something production served. A release that only ever reached staging goes
      // to production by promotion, whatever its number.
      if (!(await this.servedInProduction(subjectId, unitId)).has(target.id))
        throw new ConflictException('not_served_in_production');
      const version = await this.store.getVersion(target.versionId);
      if (!version || version.authorId === actorId) throw new ForbiddenException('two_person_rule');
    }
    const all = (await this.store.listReleases(subjectId)).filter((r) => r.unitId === unitId);
    const now = this.clock.now();
    const rel = this.newRelease(
      { id: target.versionId, subjectId, unitId, contentHash: target.contentHash },
      Math.max(...all.map((r) => r.sequence)) + 1,
      target.id,
      actorId,
      now,
    );
    await this.apply({
      release: rel,
      pointers: [this.pointer(rel, environment, rel.id, actorId, now)],
      expect: [this.expected(rel, environment, live)],
      liveReleaseIds: [target.id],
      audits: [
        this.entry(actorId, 'content.release.restored', 'content_release', rel.id, reason, {
          subjectId,
          unitId,
          restores: target.id,
          sequence: rel.sequence,
          environment,
        }),
        this.moved(actorId, rel, environment, live, rel.id, reason, 'rollback'),
      ],
    });
    return { environment, releaseId: rel.id, sequence: rel.sequence };
  }

  /**
   * Whether the caller could publish a version now, and why not: reason codes from the same gate publish runs, the
   * readiness problems behind `not_ready_for_learners`, the review counts, and where its releases are live. No
   * reviewer identity, finding text or private note. Advisory only: publish re-checks everything under the lock.
   */
  async publication(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    const e = await this.evidence(v);
    const [releases, pointers] = await Promise.all([
      this.store.listReleases(subjectId),
      this.store.listPointers(subjectId),
    ]);
    const unit = pointers.filter((p) => p.unitId === v.unitId);
    const live = (env: Environment) => {
      const p = unit.find((x) => x.environment === env);
      const r = p?.releaseId ? releases.find((x) => x.id === p.releaseId) : undefined;
      return r
        ? {
            releaseId: r.id,
            sequence: r.sequence,
            versionId: r.versionId,
            contentHash: r.contentHash,
          }
        : null;
    };
    const reasons = this.violations('publish', actorId, e);
    return {
      versionId: v.id,
      unitId: v.unitId,
      label: v.label,
      state: v.state,
      contentHash: v.contentHash,
      authorId: v.authorId,
      approvedAt: v.decidedAt,
      publishedAt: v.publishedAt,
      eligible: reasons.length === 0,
      reasons,
      validation: { ok: this.revalidates(v.source) },
      readiness: readiness(v.source),
      ...reviewFacts(e),
      releases: releases
        .filter((r) => r.versionId === v.id)
        .map((r) => ({
          id: r.id,
          sequence: r.sequence,
          withdrawnAt: r.withdrawnAt,
          restoresReleaseId: r.restoresReleaseId,
        })),
      staging: live('staging'),
      production: live('production'),
      environments: { staging: true, production: this.productionAvailable },
    };
  }

  /**
   * Every pointer move of one unit, newest first, from the append-only audit log: who moved which environment from
   * which release to which, why, and by what kind of action. Older entries without a recorded cause are inferred.
   */
  async history(subjectId: string, unitId: string) {
    const events = (
      await Promise.all(
        (['staging', 'production'] as const).map((env) =>
          this.audit.search({
            action: 'content.pointer.moved',
            targetType: 'content_pointer',
            targetId: `${subjectId}/${unitId}/${env}`,
            limit: 200,
          }),
        ),
      )
    ).flat();
    const releases = await this.store.listReleases(subjectId);
    const restores = (id: unknown) =>
      typeof id === 'string' && !!releases.find((r) => r.id === id)?.restoresReleaseId;
    return {
      unitId,
      moves: events
        .sort((a, b) => b.id - a.id)
        .map((a) => {
          const m = a.metadata as Record<string, unknown>;
          const cause: PointerCause =
            typeof m['cause'] === 'string'
              ? (m['cause'] as PointerCause)
              : a.reason === 'publish' || a.reason === 'withdraw'
                ? a.reason
                : restores(m['to'])
                  ? 'rollback'
                  : 'promote';
          return {
            id: a.id,
            at: a.at,
            environment: m['environment'] as Environment,
            from: (m['from'] as string | null) ?? null,
            to: (m['to'] as string | null) ?? null,
            cause,
            actorId: a.actorId,
            reason: cause === 'publish' || cause === 'withdraw' ? null : a.reason,
          };
        }),
    };
  }

  private async liveRelease(subjectId: string, unitId: string, id: string) {
    const rel = await this.store.getRelease(id);
    if (!rel || rel.subjectId !== subjectId || rel.unitId !== unitId)
      throw new NotFoundException('Release not found');
    if (rel.withdrawnAt) throw new ConflictException('release_withdrawn');
    return rel;
  }

  private async apply(c: Parameters<ContentStore['applyReleaseChange']>[0]) {
    try {
      await this.store.applyReleaseChange(c);
    } catch (e) {
      if (e instanceof ReleaseConflict) throw new ConflictException('release_sequence_taken_retry');
      if (e instanceof PointerMoved) throw new ConflictException(e.code);
      throw e;
    }
  }
}

type PointerCause = 'publish' | 'withdraw' | 'promote' | 'rollback';
