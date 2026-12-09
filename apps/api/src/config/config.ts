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
    PACK_PUBLIC_DIR: z.string().min(1),
    PACK_KEYS_DIR: z.string().min(1),
    STORE: z.enum(['prisma', 'memory']).default('prisma'),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
    EVIDENCE_RECEIPT_WINDOW_MINUTES: z.coerce.number().positive().default(10),
    EVIDENCE_SKEW_THRESHOLD_MINUTES: z.coerce.number().positive().default(5),
    EVIDENCE_ACTIVE_FLOOR_MS: z.coerce.number().int().min(0).default(300),
    EVIDENCE_ANOMALY_PER_HOUR: z.coerce.number().int().positive().default(600),
    /** Bearer token that unlocks GET /metrics. Unset means the endpoint does not exist. */
    METRICS_TOKEN: z.string().min(24).optional(),
    STAFF_SESSION_HOURS: z.coerce.number().positive().default(8),
    STAFF_MAX_FAILED_LOGINS: z.coerce.number().int().min(1).default(5),
    STAFF_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
    /** Seeds the first platform administrator when no staff exist. Rotate the password after first sign-in. */
    BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
    PROFILE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  })
  .superRefine((c, ctx) => {
    if (c.STORE === 'prisma' && !c.DATABASE_URL)
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required when STORE=prisma',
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
