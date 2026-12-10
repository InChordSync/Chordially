import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  DeviceCredentialsController,
  DevicesController,
  ProfilesController,
} from './profiles.controller';
import { DeviceCredentialService } from './device-credential.service';

@Module({
  imports: [AuthModule],
  controllers: [ProfilesController, DeviceCredentialsController, DevicesController],
  providers: [DeviceCredentialService],
  exports: [DeviceCredentialService],
})
export class ProfilesModule {}
