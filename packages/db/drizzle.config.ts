import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './migrations',
  dialect: 'postgresql',
  // Generation is offline; only `migrate` needs a live database.
  dbCredentials: { url: process.env['DATABASE_URL'] ?? 'postgres://localhost:5432/myshop' },
  strict: true,
  verbose: true,
});
