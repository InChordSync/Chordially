import { SetMetadata } from '@nestjs/common';
import type { Permission } from './permissions';

export const REQUIRES_KEY = 'requires-permission';
export const PRE_MFA_KEY = 'allow-pre-mfa';

/** The route needs this permission. Without @PreMfa() it also needs a session that has passed MFA. */
export const Requires = (permission: Permission) => SetMetadata(REQUIRES_KEY, permission);
/** The route may be used by a signed-in staff session that has not completed MFA (enrolment and verification only). */
export const PreMfa = () => SetMetadata(PRE_MFA_KEY, true);
