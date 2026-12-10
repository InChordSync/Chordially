import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContentModule } from '../content/content.module';
import { LessonsController } from './lessons.controller';

@Module({ imports: [AuthModule, ContentModule], controllers: [LessonsController] })
export class LessonsModule {}
