/**
 * Centralized env configuration. Reads from process.env (populated by
 * @nestjs/config, which loads the repo-root .env).
 *
 * Auth settings (BETTER_AUTH_SECRET, BETTER_AUTH_URL, TRUST_PROXY) are read
 * directly by src/auth/auth.ts and src/main.ts.
 */
export interface AppConfig {
  nodeEnv: string;
  apiPort: number;
  databaseUrl: string;
  corsOrigin: string;
}

export default (): AppConfig => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  apiPort: Number(process.env.API_PORT ?? 4100),
  databaseUrl: process.env.DATABASE_URL ?? '',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
});
