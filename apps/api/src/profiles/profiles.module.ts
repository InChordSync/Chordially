import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DevicesController, ProfilesController } from './profiles.controller';

@Module({ imports: [AuthModule], controllers: [ProfilesController, DevicesController] })
export class ProfilesModule {}
