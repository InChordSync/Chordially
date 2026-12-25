import {
  Controller,
  Get,
  GoneException,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { SubjectAccessService } from '../commerce/access.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthedRequest } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';
import { CONFIG, CONTENT_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import {
  ContentUnavailable,
  PACK_FILES,
  ReleaseServingService,
} from '../distribution/release-serving.service';
import type { PackFile } from '../distribution/release-serving.service';
import type { ContentStore } from '../lifecycle/content.store';
import { ContentRepository } from './content.repository';

/** Maps "cannot serve" to a response that says nothing about stored state beyond what a client needs. */
export function unavailable(e: unknown): never {
  if (e instanceof ContentUnavailable)
    throw e.inconsistent
      ? new ServiceUnavailableException('content_unavailable')
      : new NotFoundException('no_release');
  throw e;
}

/**
 * Learner-facing content. The environment is the deployment's own setting, never a request parameter, so a learner
 * cannot read staging content from production (SAD 12.7).
 */
@Controller('v1/content')
export class DistributionController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ReleaseServingService) private readonly serving: ReleaseServingService,
    @Inject(CONTENT_STORE) private readonly store: ContentStore,
    @Inject(SubjectAccessService) private readonly access: SubjectAccessService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /**
   * A free subject stays public and cacheable. A paid one needs the signed-in account that bought it, and its replies
   * are never stored by a shared cache. Returns the Cache-Control value for the reply.
   */
  private async gate(subjectId: string, req: AuthedRequest): Promise<string> {
    if (!(await this.access.isPaid(subjectId))) return 'public, max-age=60';
    const token = /^Bearer (\S+)$/.exec(req.headers['authorization'] ?? '')?.[1];
    const accountId = token ? (await this.auth.resolve(token)).accountId : null;
    await this.access.assertAccess(subjectId, accountId);
    return 'private, no-store';
  }

  /** The manifest of the release the pointer names, with that release's own sequence. */
  @Get(':subjectId/:unitId/manifest')
  async manifest(
    @Param('subjectId') subjectId: string,
    @Param('unitId') unitId: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cache = await this.gate(subjectId, req);
    const served = await this.serving
      .resolve(this.config.CONTENT_ENVIRONMENT, subjectId, unitId)
      .catch(unavailable);
    res.setHeader('Cache-Control', cache);
    res.setHeader('ETag', `"${served.releaseId}"`);
    return served.manifest;
  }

  /** A pack file, only from the live release. A superseded, withdrawn or unknown release is never served. */
  @Get(':subjectId/:unitId/releases/:releaseId/files/:file')
  async file(
    @Param('subjectId') subjectId: string,
    @Param('unitId') unitId: string,
    @Param('releaseId') releaseId: string,
    @Param('file') file: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cache = await this.gate(subjectId, req);
    if (!(PACK_FILES as readonly string[]).includes(file)) throw new NotFoundException();
    const served = await this.serving
      .resolve(this.config.CONTENT_ENVIRONMENT, subjectId, unitId)
      .catch(unavailable);
    if (served.releaseId !== releaseId) {
      const known = await this.store.getRelease(releaseId);
      if (!known || known.subjectId !== subjectId || known.unitId !== unitId)
        throw new NotFoundException();
      throw new GoneException('release_superseded');
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cache);
    // Returned, not sent: with passthrough Nest writes the reply, and a second write fails after headers are sent. A string
    // body goes out byte for byte, so the pack's hashes still cover exactly what is served.
    return served.files[file as PackFile];
  }
}

@Controller('v1/pack')
@UseGuards(AuthGuard)
export class ContentController {
  constructor(
    @Inject(ContentRepository) private readonly content: ContentRepository,
    @Inject(SubjectAccessService) private readonly access: SubjectAccessService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Answer keys for on-device marking, so the app works offline. R0 limitation (accepted): the keys reach the device,
   * so local marking is provisional; the server re-marks every record on ingest. Keys come from the live release of
   * the unit asked for (`subjectId` and `unitId` together), else of the deployment's own unit.
   */
  @Get('keys')
  async keys(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
    @Query('subjectId') subjectId?: string,
    @Query('unitId') unitId?: string,
  ) {
    // Without a unit, the deployment's own unit (clients that predate several units). With one, that unit's live release.
    if ((subjectId === undefined) !== (unitId === undefined))
      throw new HttpException('subjectId_and_unitId_together', 400);
    const idLike = /^[A-Za-z0-9._-]{1,128}$/;
    if (subjectId !== undefined && !(idLike.test(subjectId) && idLike.test(unitId as string)))
      throw new HttpException('invalid_unit', 400);
    const subject = subjectId ?? this.config.ACTIVE_SUBJECT_ID;
    await this.access.assertAccess(subject, req.accountId);
    res.setHeader(
      'Cache-Control',
      (await this.access.isPaid(subject)) ? 'private, no-store' : 'private, max-age=60',
    );
    const active = await this.content.active(
      subjectId !== undefined ? { subjectId, unitId: unitId as string } : undefined,
    );
    if (!active) throw new HttpException('no_release', 404);
    return {
      packVersion: active.manifest.packVersion,
      contentHash: active.manifest.contentHash,
      releaseId: active.releaseId,
      releaseSequence: active.sequence,
      keys: active.allKeys(),
    };
  }
}
