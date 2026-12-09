import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContentController } from './content.controller';
import { ContentRepository } from './content.repository';

@Module({
  imports: [AuthModule],
  controllers: [ContentController],
  providers: [ContentRepository],
  exports: [ContentRepository],
})
export class ContentModule {}
