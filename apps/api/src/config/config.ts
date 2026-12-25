import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().optional(),
    TOKEN_SECRET: z.string().min(32, 'TOKEN_SECRET must be at least 32 characters'),
    TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(3650).default(365),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    /** Which environment's release pointer this deployment serves to learners. Never taken from a request. */
    CONTENT_ENVIRONMENT: z.enum(['staging', 'production']).default('production'),
    /**
     * Whether a production deployment serves the production pointer, so Studio may promote to it or roll it back.
     * `disabled` refuses both on the server and Studio shows production as unavailable.
     */
    CONTENT_PRODUCTION_RELEASES: z.enum(['enabled', 'disabled']).default('enabled'),
    /** The unit the R0 learner app serves and marks against. */
    ACTIVE_SUBJECT_ID: z.string().min(1).default('mathematics'),
    ACTIVE_UNIT_ID: z.string().min(1).default('mathematics.quadratic-equations'),
    /**
     * Development and test only: publishes the unit source in this directory as release 1 on both pointers when the
     * unit has none, through an audited system action. Refused in production.
     */
    CONTENT_SEED_DIR: z
      .string()
      .optional()
      .transform((v) => (v ? v : undefined)),
    CONTENT_SEED_PUBLISHED_AT: z.string().datetime().optional(),
    STORE: z.enum(['prisma', 'memory']).default('prisma'),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
    EVIDENCE_RECEIPT_WINDOW_MINUTES: z.coerce.number().positive().default(10),
    EVIDENCE_SKEW_THRESHOLD_MINUTES: z.coerce.number().positive().default(5),
    EVIDENCE_ACTIVE_FLOOR_MS: z.coerce.number().int().min(0).default(300),
    EVIDENCE_ANOMALY_PER_HOUR: z.coerce.number().int().positive().default(600),
    /** Bearer token that unlocks GET /metrics. Unset means the endpoint does not exist. */
    /**
     * The Stellar Testnet account that receives USDC for subject purchases (a public key; no secret is ever
     * configured). Unset or invalid keeps checkout closed. There is no setting for the network or the asset.
     */
    STELLAR_TREASURY_PUBLIC_KEY: z
      .string()
      .optional()
      .transform((v) => (v ? v.trim() : undefined)),
    METRICS_TOKEN: z.string().min(24).optional(),
    STAFF_SESSION_HOURS: z.coerce.number().positive().default(8),
    /**
     * Whether an administrator may switch staff multi-factor authentication off from the Console (the
     * `staff.mfa.waived` flag). Set by the operator, never by a request; `forbidden` keeps MFA mandatory.
     */
    STAFF_MFA_WAIVER: z.enum(['allowed', 'forbidden']).default('forbidden'),
    STAFF_MAX_FAILED_LOGINS: z.coerce.number().int().min(1).default(5),
    STAFF_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
    /** Seeds the first platform administrator when no staff exist. Rotate the password after first sign-in. */
    BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
    /** Learner accounts (L3). The access token is short; the refresh cookie slides. */
    /** Name of the refresh cookie. Cookies ignore ports, so two servers on one host need different names. */
    ACCOUNT_COOKIE_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .default('chordially_rt'),
    ACCOUNT_ACCESS_MINUTES: z.coerce.number().positive().default(15),
    ACCOUNT_SESSION_DAYS: z.coerce.number().positive().default(60),
    ACCOUNT_MAX_FAILED_LOGINS: z.coerce.number().int().min(1).default(5),
    ACCOUNT_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
    /** A rotated refresh token presented again within this window is a lost response, not theft. */
    REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().min(0).default(30),
    /** How long after expiry a guest token still proves its holder for renewal. */
    DEVICE_RENEWAL_GRACE_DAYS: z.coerce.number().min(0).default(90),
    PROFILE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  })
  .superRefine((c, ctx) => {
    if (c.STORE === 'prisma' && !c.DATABASE_URL)
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required when STORE=prisma',
      });
    if (c.NODE_ENV === 'production' && c.CONTENT_SEED_DIR)
      ctx.addIssue({
        code: 'custom',
        path: ['CONTENT_SEED_DIR'],
        message:
          'CONTENT_SEED_DIR is not allowed in production: content reaches learners only through the lifecycle',
      });
    if (c.NODE_ENV === 'production' && c.STORE === 'memory')
      ctx.addIssue({
        code: 'custom',
        path: ['STORE'],
        message: 'STORE=memory is not allowed in production',
      });
  });

export type AppConfig = z.infer<typeof schema>;

/** Fails fast at startup with every problem listed, and never echoes secret values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `${i.path.join('.') || 'config'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n- ${lines.join('\n- ')}`);
  }
  return parsed.data;
}
