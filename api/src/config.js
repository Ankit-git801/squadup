import { z } from 'zod';
import { existsSync } from 'node:fs';

// Load .env for local development. In production the host injects real environment variables.
if (existsSync('.env')) process.loadEnvFile('.env');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Empty = embedded Postgres stored in PGLITE_DIR (zero-install local dev).
  DATABASE_URL: z.string().optional(),
  PGLITE_DIR: z.string().default('./.data/pg'),
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  // Comma-separated list of allowed browser origins. "*" allows any (development only).
  CORS_ORIGINS: z.string().default('*'),
  // Empty = the agent runs in deterministic fallback mode (no LLM calls).
  ANTHROPIC_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  // Which provider the concierge uses. Unset = groq if only GROQ_API_KEY is set, else anthropic.
  LLM_PROVIDER: z.enum(['anthropic', 'groq']).optional(),
  // Unset = the provider's default model (see DEFAULT_MODELS below).
  LLM_MODEL: z.string().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  AGENT_RUNS_PER_MINUTE: z.coerce.number().int().positive().default(6),
  PUSH_ENABLED: z.enum(['true', 'false']).default('true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

const env = parsed.data;
if (env.NODE_ENV === 'production') {
  const problems = [];
  if (env.JWT_SECRET.startsWith('dev-only')) problems.push('JWT_SECRET must be set');
  if (!env.DATABASE_URL) problems.push('DATABASE_URL must be set');
  if (env.CORS_ORIGINS === '*') problems.push('CORS_ORIGINS must list the web app origin');
  if (problems.length) {
    console.error(`Refusing to start in production: ${problems.join('; ')}`);
    process.exit(1);
  }
}

const DEFAULT_MODELS = { anthropic: 'claude-opus-5-5', groq: 'openai/gpt-oss-120b' };
const llmProvider = env.LLM_PROVIDER || (env.GROQ_API_KEY && !env.ANTHROPIC_API_KEY ? 'groq' : 'anthropic');
const llmApiKey = (llmProvider === 'groq' ? env.GROQ_API_KEY : env.ANTHROPIC_API_KEY) || null;

export const config = Object.freeze({
  env: env.NODE_ENV,
  port: env.PORT,
  databaseUrl: env.DATABASE_URL || null,
  pgliteDir: env.PGLITE_DIR,
  jwt: { secret: env.JWT_SECRET, expiresIn: env.JWT_EXPIRES_IN },
  corsOrigins: env.CORS_ORIGINS === '*' ? '*' : env.CORS_ORIGINS.split(',').map((s) => s.trim()),
  llm: {
    provider: llmProvider,
    apiKey: llmApiKey,
    model: env.LLM_MODEL || DEFAULT_MODELS[llmProvider],
    timeoutMs: env.LLM_TIMEOUT_MS,
  },
  agentRunsPerMinute: env.AGENT_RUNS_PER_MINUTE,
  pushEnabled: env.PUSH_ENABLED === 'true',
});
