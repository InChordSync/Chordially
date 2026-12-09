import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { Requires } from '../access/decorators';
import { StaffGuard } from '../staff/staff.guard';

/** Studio API surface. Every route needs MFA plus a permission in the subject's scope. */
@Controller('v1/studio')
@UseGuards(StaffGuard)
export class StudioController {
  @Get('subjects/:subjectId')
  @Requires('content.read')
  subject(@Param('subjectId') subjectId: string) {
    return { subjectId };
  }
}
