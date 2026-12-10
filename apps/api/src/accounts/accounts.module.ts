import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProgressModule } from '../progress/progress.module';
import { AccountsService } from './accounts.service';
import { AuthController, MeController } from './accounts.controller';

@Module({
  imports: [AuthModule, ProgressModule],
  controllers: [AuthController, MeController],
  providers: [AccountsService],
})
export class AccountsModule {}
