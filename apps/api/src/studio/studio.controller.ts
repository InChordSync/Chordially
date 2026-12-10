import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Requires } from '../access/decorators';
import { unavailable } from '../content/content.controller';
import { ReleaseServingService } from '../distribution/release-serving.service';
import { fromZod } from '../common/problem.filter';
import { CATEGORIES, LOCATION_KINDS, SEVERITIES } from '../lifecycle/content.store';
import type { VersionRecord } from '../lifecycle/content.store';
import { ReviewService } from '../lifecycle/review.service';
import { LifecycleService } from '../lifecycle/lifecycle.service';
import type { LifecycleAction } from '../lifecycle/rules';
import { StaffGuard } from '../staff/staff.guard';
import type { StaffRequest } from '../staff/staff.guard';
import type { StaffContext } from '../staff/staff.service';

const Reason = z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500);
const WithReason = z.object({ reason: Reason }).strict();
const CreateVersion = z
  .object({ source: z.unknown(), reason: Reason, basedOn: z.string().uuid().optional() })
  .strict();
const Solve = z
  .object({
    answers: z.record(z.string().min(1).max(64), z.string().max(200)),
    /** The content hash the reviewer was shown; the solve is refused if the version is not that content. */
    contentHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
const NewFinding = z
  .object({
    locationKind: z.enum(LOCATION_KINDS),
    locationId: z.string().min(1).max(128),
    category: z.enum(CATEGORIES),
    severity: z.enum(SEVERITIES),
    text: z.string().trim().min(1).max(2000),
    visibility: z.enum(['author', 'internal']),
  })
  .strict();
const FindingChange = z
  .object({
    category: z.enum(CATEGORIES).optional(),
    severity: z.enum(SEVERITIES).optional(),
    text: z.string().trim().min(1).max(2000).optional(),
    visibility: z.enum(['author', 'internal']).optional(),
    resolved: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
const Note = z
  .object({ source: z.enum(['human', 'ai']), text: z.string().trim().min(1).max(4000) })
  .strict();
/** What the caller saw live: given, the change is refused with `pointer_moved` if it no longer holds. */
const Expected = z.string().uuid().nullable().optional();
const Promote = z
  .object({
    unitId: z.string().min(1).max(128),
    releaseId: z.string().uuid(),
    reason: Reason,
    expectedProductionReleaseId: Expected,
  })
  .strict();
const Rollback = z
  .object({
    unitId: z.string().min(1).max(128),
    environment: z.enum(['staging', 'production']),
    releaseId: z.string().uuid(),
    reason: Reason,
    expectedReleaseId: Expected,
  })
  .strict();

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success) throw fromZod(r.error);
  return r.data;
};
const actor = (req: StaffRequest) => (req.staff as StaffContext).staff.id;
/** Lists never carry the (large, immutable) source document. */
const summary = ({ source: _source, ...rest }: VersionRecord) => rest;

/**
 * Studio API: authoring, review and release of content. Every route needs MFA and a permission in the subject's
 * scope (the guard reads :subjectId); every state change is gated by the lifecycle rules and audited.
 */
@Controller('v1/studio/subjects/:subjectId')
@UseGuards(StaffGuard)
export class StudioController {
  constructor(
    @Inject(LifecycleService) private readonly lifecycle: LifecycleService,
    @Inject(ReviewService) private readonly reviews: ReviewService,
    @Inject(ReleaseServingService) private readonly serving: ReleaseServingService,
  ) {}

  @Get()
  @Requires('content.read')
  subject(@Param('subjectId') subjectId: string) {
    return { subjectId };
  }

  @Get('versions')
  @Requires('content.read')
  async versions(@Param('subjectId') subjectId: string) {
    return { versions: (await this.lifecycle.list(subjectId)).map(summary) };
  }

  @Post('versions')
  @HttpCode(201)
  @Requires('content.edit')
  async create(
    @Param('subjectId') subjectId: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    const b = parse(CreateVersion, body);
    return summary(
      await this.lifecycle.create(subjectId, actor(req), b.source, b.reason, b.basedOn),
    );
  }

  @Get('versions/:id')
  @Requires('content.read')
  async detail(@Param('subjectId') subjectId: string, @Param('id') id: string) {
    const d = await this.lifecycle.detail(subjectId, id);
    // A reviewer's per-item disagreements and their notes are theirs; the shared record carries only the tallies.
    return {
      ...d,
      version: summary(d.version),
      solves: d.solves.map(({ mismatchedItemIds: _m, ...rest }) => rest),
    };
  }

  /**
   * The stored source, for authors to edit or to base a new draft on. Authoring needs the answer keys, so this needs
   * content.edit, and while a version is in review only its author may read it (whatever else the caller holds).
   * Reads are audited, and the response is never cached.
   */
  @Get('versions/:id/source')
  @Requires('content.edit')
  async source(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const source = await this.lifecycle.readSource(subjectId, actor(req), id);
    res.setHeader('Cache-Control', 'no-store');
    return { source };
  }

  @Get('review-queue')
  @Requires('content.review')
  async queue(@Param('subjectId') subjectId: string, @Req() req: StaffRequest) {
    return { reviews: await this.reviews.queue(subjectId, actor(req)) };
  }

  @Get('versions/:id/blind-view')
  @Requires('content.review')
  blindView(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.lifecycle.blindView(subjectId, actor(req), id);
  }

  @Post('versions/:id/blind-solves')
  @HttpCode(201)
  @Requires('content.review')
  blindSolve(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    const b = parse(Solve, body);
    return this.lifecycle.blindSolve(subjectId, actor(req), id, b.answers, b.contentHash);
  }

  /** Opens (or reopens) the caller's review of a version. */
  @Post('versions/:id/review')
  @HttpCode(200)
  @Requires('content.review')
  startReview(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
  ) {
    return this.reviews.start(subjectId, actor(req), id);
  }

  /** The caller's own review: status, their solve and their findings, private notes included. */
  @Get('versions/:id/review')
  @Requires('content.review')
  async myReview(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.reviews.mine(subjectId, actor(req), id);
  }

  @Post('versions/:id/review/findings')
  @HttpCode(201)
  @Requires('content.review')
  addFinding(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.reviews.addFinding(subjectId, actor(req), id, parse(NewFinding, body));
  }

  @Post('versions/:id/review/findings/:findingId')
  @HttpCode(200)
  @Requires('content.review')
  updateFinding(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Param('findingId') findingId: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.reviews.updateFinding(
      subjectId,
      actor(req),
      id,
      findingId,
      parse(FindingChange, body),
    );
  }

  @Post('versions/:id/review/submit')
  @HttpCode(200)
  @Requires('content.review')
  submitReview(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
  ) {
    return this.reviews.submit(subjectId, actor(req), id);
  }

  /** The review outcome and author-visible findings for the version's author. */
  @Get('versions/:id/feedback')
  @Requires('content.edit')
  feedback(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
  ) {
    return this.reviews.feedback(subjectId, actor(req), id);
  }

  @Post('versions/:id/notes')
  @HttpCode(201)
  @Requires('content.review')
  async note(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    const b = parse(Note, body);
    return this.lifecycle.addNote(subjectId, actor(req), id, b.source, b.text);
  }

  private act(
    action: LifecycleAction,
    subjectId: string,
    id: string,
    body: unknown,
    req: StaffRequest,
  ) {
    return this.lifecycle.act(subjectId, actor(req), id, action, parse(WithReason, body).reason);
  }

  @Post('versions/:id/submit')
  @HttpCode(200)
  @Requires('content.edit')
  submit(
    @Param('subjectId') s: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.act('submit', s, id, body, req);
  }

  /**
   * Whether the caller could approve the version now and, if not, why: reason codes and counts from the same gate the
   * approve route runs. No reviewer identity, finding text or private note. Advisory only: approve re-checks it all.
   */
  @Get('versions/:id/approval')
  @Requires('content.review')
  approval(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.lifecycle.approval(subjectId, actor(req), id);
  }

  @Post('versions/:id/approve')
  @HttpCode(200)
  @Requires('content.review')
  approve(
    @Param('subjectId') s: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.act('approve', s, id, body, req);
  }

  @Post('versions/:id/reject')
  @HttpCode(200)
  @Requires('content.review')
  reject(
    @Param('subjectId') s: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.act('reject', s, id, body, req);
  }

  /**
   * Revokes an approval that was never published: approved -> rejected. Same permission as approve and reject, never
   * by the author, with a reason. It creates no release and moves no pointer; the author recovers with a new draft.
   */
  @Post('versions/:id/revoke-approval')
  @HttpCode(200)
  @Requires('content.review')
  revokeApproval(
    @Param('subjectId') s: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.act('revoke_approval', s, id, body, req);
  }

  @Post('versions/:id/publish')
  @HttpCode(200)
  @Requires('content.publish')
  publish(
    @Param('subjectId') s: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.act('publish', s, id, body, req);
  }

  @Post('versions/:id/withdraw')
  @HttpCode(200)
  @Requires('content.publish')
  withdraw(
    @Param('subjectId') s: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    return this.act('withdraw', s, id, body, req);
  }

  /** What a learner of that environment would receive: used for staging smoke tests before promotion (SAD 12.7). */
  @Get('serve/:environment/:unitId/manifest')
  @Requires('content.read')
  async serveManifest(
    @Param('subjectId') subjectId: string,
    @Param('environment') environment: string,
    @Param('unitId') unitId: string,
  ) {
    if (environment !== 'staging' && environment !== 'production') throw new NotFoundException();
    return (await this.serving.resolve(environment, subjectId, unitId).catch(unavailable)).manifest;
  }

  @Get('releases')
  @Requires('content.read')
  releases(@Param('subjectId') subjectId: string) {
    return this.lifecycle.releases(subjectId);
  }

  /** Pointer moves of one unit from the audit log: environment, from, to, cause, actor id and reason. */
  @Get('releases/history')
  @Requires('content.read')
  history(
    @Param('subjectId') subjectId: string,
    @Query('unitId') unitId: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const u = parse(z.string().min(1).max(128), unitId);
    res.setHeader('Cache-Control', 'no-store');
    return this.lifecycle.history(subjectId, u);
  }

  /**
   * Whether the caller could publish the version now and, if not, why; its releases and what each environment serves.
   * Advisory only: publish re-checks it all under the version's lock.
   */
  @Get('versions/:id/publication')
  @Requires('content.read')
  publication(
    @Param('subjectId') subjectId: string,
    @Param('id') id: string,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.lifecycle.publication(subjectId, actor(req), id);
  }

  @Post('promote')
  @HttpCode(204)
  @Requires('content.publish')
  async promote(
    @Param('subjectId') subjectId: string,
    @Body() body: unknown,
    @Req() req: StaffRequest,
  ) {
    const b = parse(Promote, body);
    await this.lifecycle.promote(
      subjectId,
      actor(req),
      b.unitId,
      b.releaseId,
      b.reason,
      b.expectedProductionReleaseId,
    );
  }

  @Post('rollback')
  @HttpCode(200)
  @Requires('content.publish')
  rollback(@Param('subjectId') subjectId: string, @Body() body: unknown, @Req() req: StaffRequest) {
    const b = parse(Rollback, body);
    return this.lifecycle.rollback(
      subjectId,
      actor(req),
      b.unitId,
      b.environment,
      b.releaseId,
      b.reason,
      b.expectedReleaseId,
    );
  }
}
