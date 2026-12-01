import { z } from 'zod';

export const envSchema = z.object({
  SOROBAN_RPC_URL: z.string().url('SOROBAN_RPC_URL must be a valid URL'),
  CONTRACT_NAME: z.string().min(1, 'CONTRACT_NAME must not be empty'),
  POLL_INTERVAL_MS: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 5000))
    .refine((val) => !Number.isNaN(val) && val > 0, {
      message: 'POLL_INTERVAL_MS must be a positive number',
    }),
  FAILURE_WINDOW_MIN: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 5))
    .refine((val) => !Number.isNaN(val) && val > 0, {
      message: 'FAILURE_WINDOW_MIN must be a positive number',
    }),
  FAILURE_THRESHOLD: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 5))
    .refine((val) => !Number.isNaN(val) && val > 0, {
      message: 'FAILURE_THRESHOLD must be a positive number',
    }),
  FAILURE_TOPIC_PATTERNS: z
    .string()
    .optional()
    .transform((val) => (val ? val.split(',').map((s) => s.trim()) : ['error', 'failed'])),
  STATUS_PORT: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 8080))
    .refine((val) => !Number.isNaN(val) && val > 0 && val < 65536, {
      message: 'STATUS_PORT must be a valid port number',
    }),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ');
    console.error(JSON.stringify({ level: 'fatal', event: 'config_validation_failed', issues }));
    process.exit(1);
  }
  return result.data;
}
