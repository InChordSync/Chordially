import { Body, Controller, Get, HttpCode, Inject, Put, Req, UseGuards } from '@nestjs/common';
import { LessonCompletionsRequest } from '@chordially/contracts';
import type { LessonCompletionsResponse } from '@chordially/contracts';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { SubjectAccessService } from '../commerce/access.service';
import { fromZod } from '../common/problem.filter';
import type { Clock } from '../common/clock';
import { CLOCK, CONFIG, CONTENT_STORE, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import type { ContentStore } from '../lifecycle/content.store';
import { ContentRepository } from '../content/content.repository';
import type { LessonCompletionRecord, Store } from '../store/store';

const SKEW_MS = 5 * 60_000;
const EARLIEST = Date.parse('2020-01-01T00:00:00Z');
/** More lessons than any unit has: a ceiling on what one profile can store here. */
const MAX_PER_PROFILE = 500;

const toWire = (c: LessonCompletionRecord) => ({
  lessonId: c.lessonId,
  releaseId: c.releaseId || null,
  completedAt: c.completedAt.toISOString(),
  stepsDone: c.stepsDone,
});

/**
 * Lesson activity (FR-057): which lessons a learner finished, in which content release. It is not evidence: nothing here
 * is read by the mastery engine, so completing a lesson can never raise or lower a mastery state.
 */
@Controller('v1/lessons/completions')
@UseGuards(AuthGuard)
export class LessonsController {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SubjectAccessService) private readonly access: SubjectAccessService,
    @Inject(CONTENT_STORE) private readonly releases: ContentStore,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** The learner's completions, leaving out lessons of paid subjects this caller cannot open. Nothing is deleted. */
  private async visible(req: AuthedRequest) {
    const rows = await this.store.listCompletions(req.profileId as string);
    const allowed = new Map<string, boolean>();
    for (const releaseId of new Set(rows.map((r) => r.releaseId))) {
      const subjectId = releaseId
        ? ((await this.releases.getRelease(releaseId))?.subjectId ?? this.config.ACTIVE_SUBJECT_ID)
        : this.config.ACTIVE_SUBJECT_ID;
      allowed.set(releaseId, await this.access.canAccess(subjectId, req.accountId));
    }
    return rows.filter((r) => allowed.get(r.releaseId)).map(toWire);
  }

  @Get()
  async list(@Req() req: AuthedRequest): Promise<LessonCompletionsResponse> {
    return { completions: await this.visible(req) };
  }

  /** Idempotent: repeating a completion changes nothing, and the earliest completion is the one kept. */
  @Put()
  @HttpCode(200)
  async put(@Body() body: unknown, @Req() req: AuthedRequest): Promise<LessonCompletionsResponse> {
    const parsed = LessonCompletionsRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    const profileId = req.profileId as string;
    const now = this.clock.now();
    const known = new Map<string, Set<string> | 'locked' | null>();
    const lessonsOf = async (releaseId: string | undefined) => {
      const key = releaseId ?? '';
      if (!known.has(key)) {
        const c = releaseId ? await this.content.byRelease(releaseId) : await this.content.active();
        known.set(
          key,
          !c || 'unavailable' in c
            ? null
            : (await this.access.canAccess(c.subjectId, req.accountId))
              ? new Set(c.unit.objectives.map((o) => o.id))
              : 'locked',
        );
      }
      return known.get(key) ?? null;
    };
    const existing = await this.store.listCompletions(profileId);
    const have = new Set(existing.map((c) => `${c.lessonId}|${c.releaseId}`));
    const rows: Omit<LessonCompletionRecord, 'receivedAt'>[] = [];
    const rejected: { lessonId: string; reason: string }[] = [];
    for (const c of parsed.data.completions) {
      const at = Date.parse(c.completedAt);
      const lessons = await lessonsOf(c.releaseId);
      const key = `${c.lessonId}|${c.releaseId ?? ''}`;
      if (!lessons) rejected.push({ lessonId: c.lessonId, reason: 'unknown_release' });
      else if (lessons === 'locked')
        rejected.push({ lessonId: c.lessonId, reason: 'subject_locked' });
      else if (!lessons.has(c.lessonId))
        rejected.push({ lessonId: c.lessonId, reason: 'unknown_lesson' });
      else if (at > now.getTime() + SKEW_MS || at < EARLIEST)
        rejected.push({ lessonId: c.lessonId, reason: 'implausible_time' });
      else if (!have.has(key) && have.size >= MAX_PER_PROFILE)
        rejected.push({ lessonId: c.lessonId, reason: 'limit' });
      else {
        have.add(key);
        rows.push({
          lessonId: c.lessonId,
          releaseId: c.releaseId ?? '',
          completedAt: new Date(at),
          stepsDone: c.stepsDone ?? 0,
        });
      }
    }
    await this.store.upsertCompletions(profileId, rows, now);
    return {
      completions: await this.visible(req),
      ...(rejected.length ? { rejected } : {}),
    };
  }
}
