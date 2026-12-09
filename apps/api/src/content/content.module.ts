import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformModule } from '../platform/platform.module';
import { ContentController, DistributionController } from './content.controller';
import { ContentRepository } from './content.repository';
import { ContentSeeder } from './content.seeder';

@Module({
  imports: [AuthModule, PlatformModule],
  controllers: [ContentController, DistributionController],
  providers: [ContentRepository, ContentSeeder],
  exports: [ContentRepository],
})
export class ContentModule {}
