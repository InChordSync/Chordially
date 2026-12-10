import { Module } from '@nestjs/common';
import { AccountGuard, AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';

@Module({
  providers: [TokenService, AuthService, AuthGuard, AccountGuard],
  exports: [TokenService, AuthService, AuthGuard, AccountGuard],
})
export class AuthModule {}
