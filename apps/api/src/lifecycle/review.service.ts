import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { UnitSource } from '@chordially/content-tools';
import type { Clock } from '../common/clock';
import { CLOCK, CONTENT_STORE } from '../common/tokens';
import type { NewAudit } from '../platform/platform.store';
import { blocksApproval } from './rules';
import type {
  BlindSolveRecord,
  ContentStore,
  EvidenceGuard,
  FindingCategory,
  FindingPatch,
  FindingRecord,
  FindingSeverity,
  FindingVisibility,
  LocationKind,
  ReviewOutcome,
  ReviewRecord,
  VersionEvidence,
  VersionRecord,
} from './content.store';

/** What a reviewer sees of their own review. Never the keys, and never anyone else's notes. */
export type ReviewStatusLabel = 'not_started' | 'in_progress' | 'returned' | 'complete';

export interface NewFinding {
  locationKind: LocationKind;
  locationId: string;
  category: FindingCategory;
  severity: FindingSeverity;
  text: string;
  visibility: FindingVisibility;
}

/** The label a reviewer's review shows: not started, in progress, or its submitted outcome. */
export const statusOf = (r: ReviewRecord | undefined): ReviewStatusLabel =>
  !r
    ? 'not_started'
    : r.status === 'in_progress'
      ? 'in_progress'
      : r.outcome === 'clean'
        ? 'complete'
        : 'returned';

/** The ids of everything a finding can point at, taken from the stored source and never sent to the caller. */
function locations(source: UnitSource): Set<string> {
  const ids = new Set<string>([`unit:${source.unit.id}`]);
  for (const i of source.items) ids.add(`item:${i.id}`);
  for (const l of source.lessons) ids.add(`lesson:${l.id}`);
  for (const w of source.workedExamples) ids.add(`example:${w.id}`);
  for (const m of source.misconceptions) ids.add(`misconception:${m.id}`);
  return ids;
}

/**
 * The reviewer's side of the content lifecycle: opening a review, structured findings and private notes, and
 * submitting the review. It never moves a version between lifecycle states; approval stays with the lifecycle rules.
 * Every check here is the security boundary, whatever the UI does.
 */
@Injectable()
export class ReviewService {
  constructor(
    @Inject(CONTENT_STORE) private readonly store: ContentStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async load(subjectId: string, id: string): Promise<VersionRecord> {
    const v = await this.store.getVersion(id);
    if (!v || v.subjectId !== subjectId) throw new NotFoundException('Version not found');
    return v;
  }

  private entry(
    actorId: string,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ): NewAudit {
    return {
      at: this.clock.now(),
      actorType: 'staff',
      actorId,
      action,
      targetType: 'content_version',
      targetId: id,
      reason: null,
      metadata,
    };
  }

  /** The author reviews nothing of their own: not through the UI, and not by calling the API directly. */
  private independent(v: VersionRecord, actorId: string) {
    if (v.authorId === actorId) throw new ForbiddenException('two_person_rule');
  }

  /** Versions awaiting this reviewer, and those they have already reviewed. Their own versions never appear. */
  async queue(subjectId: string, actorId: string) {
    const rows = [];
    for (const v of await this.store.listVersions(subjectId)) {
      if (v.authorId === actorId) continue;
      const mine = (await this.store.listReviews(v.id)).find((r) => r.reviewerId === actorId);
      if (v.state !== 'in_review' && !mine) continue;
      const solves = (await this.store.listBlindSolves(v.id)).filter((s) => s.solverId === actorId);
      rows.push({
        id: v.id,
        unitId: v.unitId,
        label: v.label,
        state: v.state,
        submittedAt: v.submittedAt,
        validation: { ok: v.validation.ok, problems: v.validation.problems.length },
        review: statusOf(mine),
        solved: solves.length > 0,
      });
    }
    return rows;
  }

  /** Opens a review. Repeating it returns the same review; it is audited once. */
  async start(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    this.independent(v, actorId);
    const existing = (await this.store.listReviews(id)).find((r) => r.reviewerId === actorId);
    if (existing) return this.mine(subjectId, actorId, id);
    if (v.state !== 'in_review')
      throw new ConflictException(`invalid_transition:${v.state}->review`);
    if (!v.validation.ok) throw new ConflictException('validation_failed');
    const { created } = await this.store.startReview(
      {
        id: randomUUID(),
        versionId: id,
        reviewerId: actorId,
        contentHash: v.contentHash,
        status: 'in_progress',
        outcome: null,
        startedAt: this.clock.now(),
        submittedAt: null,
      },
      this.entry(actorId, 'content.review.started', id, {
        subjectId,
        unitId: v.unitId,
        contentHash: v.contentHash,
      }),
    );
    void created;
    return this.mine(subjectId, actorId, id);
  }

  private solveView(s: BlindSolveRecord) {
    return {
      id: s.id,
      contentHash: s.contentHash,
      createdAt: s.createdAt,
      total: s.total,
      matched: s.matched,
      covered: s.covered,
      required: s.required,
      mismatchedItemIds: s.mismatchedItemIds,
      clean: s.mismatchedItemIds.length === 0 && s.covered >= s.required,
    };
  }

  /** The caller's own review: its status, their latest solve and all of their findings, notes included. */
  async mine(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    this.independent(v, actorId);
    const review = (await this.store.listReviews(id)).find((r) => r.reviewerId === actorId);
    const solves = (await this.store.listBlindSolves(id)).filter((s) => s.solverId === actorId);
    const findings = (await this.store.listFindings(id)).filter((f) => f.reviewerId === actorId);
    return {
      versionId: id,
      contentHash: v.contentHash,
      state: v.state,
      status: statusOf(review),
      outcome: review?.outcome ?? null,
      startedAt: review?.startedAt ?? null,
      submittedAt: review?.submittedAt ?? null,
      solve: solves.length ? this.solveView(solves[solves.length - 1] as BlindSolveRecord) : null,
      attempts: solves.length,
      findings: findings.map(({ reviewerId: _r, ...f }) => ({
        ...f,
        blocksApproval: blocksApproval(f),
      })),
    };
  }

  /** The review the writer may still change: it must be theirs, open, and on a version still in review. */
  private async open(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    this.independent(v, actorId);
    const review = (await this.store.listReviews(id)).find((r) => r.reviewerId === actorId);
    if (!review) throw new ConflictException('review_not_started');
    if (review.status !== 'in_progress') throw new ConflictException('review_already_submitted');
    if (v.state !== 'in_review')
      throw new ConflictException(`invalid_transition:${v.state}->review`);
    return { v, review };
  }

  /**
   * The same conditions as `open`, checked again inside the write on the evidence read under the version's lock, so a
   * finding cannot be added to, or changed in, a review that was submitted or a version that left review meanwhile.
   */
  private stillOpen(actorId: string): EvidenceGuard {
    return (e) => {
      if (e.version.state !== 'in_review')
        throw new ConflictException(`invalid_transition:${e.version.state}->review`);
      const review = e.reviews.find((r) => r.reviewerId === actorId);
      if (!review) throw new ConflictException('review_not_started');
      if (review.status !== 'in_progress') throw new ConflictException('review_already_submitted');
    };
  }

  /** What a reviewer's submission would record, computed from their own solve and findings only. */
  private assess(e: Pick<VersionEvidence, 'solves' | 'findings'>, actorId: string) {
    const solves = e.solves.filter((s) => s.solverId === actorId);
    const latest = solves.length
      ? this.solveView(solves[solves.length - 1] as BlindSolveRecord)
      : null;
    const findings = e.findings.filter((f) => f.reviewerId === actorId);
    // The same definition the approval gate uses, so a clean review never meets a finding that blocks approval.
    const openBlocking = findings.filter(blocksApproval).length;
    const outcome: ReviewOutcome =
      latest?.clean && openBlocking === 0 ? 'clean' : 'changes_requested';
    return {
      solved: latest !== null,
      solveClean: latest?.clean ?? false,
      findings: findings.length,
      openBlocking,
      outcome,
    };
  }

  async addFinding(subjectId: string, actorId: string, id: string, f: NewFinding) {
    const { v } = await this.open(subjectId, actorId, id);
    if (!locations(v.source as UnitSource).has(`${f.locationKind}:${f.locationId}`))
      throw new ConflictException('unknown_location');
    const now = this.clock.now();
    const rec: FindingRecord = {
      id: randomUUID(),
      versionId: id,
      reviewerId: actorId,
      ...f,
      resolved: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.addFinding(
      rec,
      this.entry(actorId, 'content.review.finding_added', id, {
        subjectId,
        findingId: rec.id,
        locationKind: f.locationKind,
        locationId: f.locationId,
        category: f.category,
        severity: f.severity,
        visibility: f.visibility,
        blocksApproval: blocksApproval(rec),
      }),
      this.stillOpen(actorId),
    );
    const { reviewerId: _r, ...out } = rec;
    return { ...out, blocksApproval: blocksApproval(rec) };
  }

  async updateFinding(
    subjectId: string,
    actorId: string,
    id: string,
    findingId: string,
    patch: FindingPatch,
  ) {
    await this.open(subjectId, actorId, id);
    const found = (await this.store.listFindings(id)).find((f) => f.id === findingId);
    // Another reviewer's finding is reported as missing, so notes cannot be probed by id.
    if (!found || found.reviewerId !== actorId) throw new NotFoundException('Finding not found');
    // Filled in under the lock from the finding as it stood, so the entry records what actually changed.
    const change: Record<string, unknown> = {};
    const open = this.stillOpen(actorId);
    const ok = await this.store.updateFinding(
      findingId,
      patch,
      this.clock.now(),
      this.entry(actorId, 'content.review.finding_updated', id, {
        subjectId,
        findingId,
        changed: Object.keys(patch).sort(),
        ...(patch.resolved === undefined ? {} : { resolved: patch.resolved }),
        change,
      }),
      (e) => {
        open(e);
        const before = e.findings.find((x) => x.id === findingId);
        if (!before) throw new NotFoundException('Finding not found');
        const after = { ...before, ...patch };
        Object.assign(change, {
          ...(patch.resolved === undefined || patch.resolved === before.resolved
            ? {}
            : { resolution: patch.resolved ? 'resolved' : 'reopened' }),
          blocksApprovalBefore: blocksApproval(before),
          blocksApprovalAfter: blocksApproval(after),
        });
      },
    );
    if (!ok) throw new ConflictException('review_already_submitted');
    const now = (await this.store.listFindings(id)).find(
      (f) => f.id === findingId,
    ) as FindingRecord;
    const { reviewerId: _r, ...out } = now;
    return { ...out, blocksApproval: blocksApproval(now) };
  }

  /**
   * Submits the review. The independent solve must be done first. The outcome is computed here from the solve and the
   * open findings, never taken from the client. This does not approve or reject the version.
   */
  async submit(subjectId: string, actorId: string, id: string) {
    const { v, review } = await this.open(subjectId, actorId, id);
    const read = this.assess(
      {
        solves: await this.store.listBlindSolves(id),
        findings: await this.store.listFindings(id),
      },
      actorId,
    );
    if (!read.solved) throw new ConflictException('blind_solve_required');
    const open = this.stillOpen(actorId);
    const ok = await this.store.submitReview(
      review.id,
      read.outcome,
      this.clock.now(),
      this.entry(actorId, 'content.review.submitted', id, {
        subjectId,
        unitId: v.unitId,
        contentHash: v.contentHash,
        outcome: read.outcome,
        solveClean: read.solveClean,
        findings: read.findings,
        openBlocking: read.openBlocking,
      }),
      (e) => {
        open(e);
        // The outcome is recorded only if it still matches the reviewer's solve and findings as they stand under the
        // lock; a change that raced the submission makes the reviewer look again instead.
        const now = this.assess(e, actorId);
        if (
          now.outcome !== read.outcome ||
          now.findings !== read.findings ||
          now.openBlocking !== read.openBlocking ||
          now.solveClean !== read.solveClean
        )
          throw new ConflictException('review_changed');
      },
    );
    if (!ok) throw new ConflictException('review_already_submitted');
    return this.mine(subjectId, actorId, id);
  }

  /**
   * What the version's author may see: the outcome of each submitted review and its author-visible findings. Never a
   * reviewer's identity, their private notes, their solve or any unsubmitted work.
   */
  async feedback(subjectId: string, actorId: string, id: string) {
    const v = await this.load(subjectId, id);
    if (v.authorId !== actorId) throw new ForbiddenException('only_author_may_read_feedback');
    const submitted = (await this.store.listReviews(id)).filter((r) => r.status === 'submitted');
    const findings = await this.store.listFindings(id);
    return {
      versionId: id,
      status: statusOf(submitted[0]),
      reviews: submitted.map((r, n) => ({
        label: `Reviewer ${n + 1}`,
        outcome: r.outcome,
        submittedAt: r.submittedAt,
        findings: findings
          .filter((f) => f.reviewerId === r.reviewerId && f.visibility === 'author')
          .map((f) => ({
            id: f.id,
            locationKind: f.locationKind,
            locationId: f.locationId,
            category: f.category,
            severity: f.severity,
            text: f.text,
            resolved: f.resolved,
            blocksApproval: blocksApproval(f),
          })),
      })),
    };
  }
}
