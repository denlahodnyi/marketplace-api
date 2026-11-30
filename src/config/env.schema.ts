import { z } from 'zod';

const PORT_DEFAULT = 3000;

export const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(PORT_DEFAULT),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_NAME: z.string().min(1),
  DB_PORT: z.coerce.number().int().min(1).max(65535),
  DB_HOST: z.string().min(1),
  DB_URL: z.url({ protocol: /^postgre|sql$/ }),
  TEST_DB_URL: z
    .xor([
      z.literal('').transform((v) => (v.length ? v : undefined)),
      z.url({ protocol: /^postgre|sql$/ }),
    ])
    .optional(),
  PACT_BROKER_URL: z.url().optional(),
  TYPE_ORM_LOG_LEVEL: z.string().optional(),
  RABBITMQ_URL: z.url({ protocol: /^amqp$/ }),
  REDIS_URL: z.url({ protocol: /^redis$/ }),
  REDIS_JOBS_URL: z.url({ protocol: /^redis$/ }),
  RATE_LIMIT_TTL: z.coerce.number().int().min(0).optional(),
  RATE_LIMIT_LIMIT: z.coerce.number().int().min(0).optional(),
  JWT_KID: z.string().min(1),
  JWT_PRIVATE_KEY: z.base64(),
  JWT_PUBLIC_KEY: z.base64(),
  JWT_PUBLIC_KEYS: z.base64().optional(),
  // JWT_HS_SECRET: z.base64(),
  REFRESH_TOKEN_PEPPER: z.base64(),
  JWT_TTL_SEC: z.coerce.number().min(1),
  REFRESH_TOKEN_TTL_SEC: z.coerce.number().min(1),
  AWS_REGION: z.string().min(1),
  AWS_ACCESS_KEY_ID: z.string().min(1),
  AWS_SECRET_ACCESS_KEY: z.string().min(1),
  S3_ENDPOINT: z.url().optional(),
  S3_PRIVATE_BUCKET: z.string().min(1),
  CDN_URL: z.url().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, any>) {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const error = new Error(z.prettifyError(result.error));
    error.name = 'InvalidEnv';
    throw error;
  }
  return result.data;
}
