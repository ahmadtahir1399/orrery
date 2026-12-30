import * as dotenv from 'dotenv';
import { resolve } from 'path';

dotenv.config({ path: resolve(__dirname, '../../../../.env') });

export function getDatabaseConnectionString() {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required in production');
  }

  const user = process.env.POSTGRES_USER || 'postgres';
  const password = process.env.POSTGRES_PASSWORD || 'postgres';
  const host = process.env.POSTGRES_HOST || 'localhost';
  const port = process.env.DB_PORT || process.env.POSTGRES_PORT || '5432';
  const database = process.env.POSTGRES_DB || 'orrery';

  return `postgresql://${user}:${password}@${host}:${port}/${database}`;
}

/**
 * Migrations need a session connection (advisory locks, multi-statement
 * transactions). With a transaction pooler such as Supabase's port 6543, set
 * DATABASE_MIGRATION_URL to the direct or session-pooler connection string.
 */
export function getMigrationConnectionString() {
  return process.env.DATABASE_MIGRATION_URL || getDatabaseConnectionString();
}

/**
 * Transaction-mode poolers (Supabase Supavisor on port 6543, PgBouncer in
 * transaction mode) cannot keep prepared statements between queries. Detect
 * the Supabase pooler port, or honour an explicit DATABASE_PREPARE=false.
 */
export function usesTransactionPooler(connectionString: string) {
  if (process.env.DATABASE_PREPARE === 'false') return true;
  try {
    return new URL(connectionString).port === '6543';
  } catch {
    return false;
  }
}

export type PostgresPoolOptions = {
  max: number;
  idle_timeout: number;
  connect_timeout: number;
  prepare: boolean;
  max_pipeline?: number;
};

/**
 * Pool settings for the shared application client.
 *
 * Behind a transaction pooler (Supabase Supavisor on port 6543) queries are
 * never pipelined (`max_pipeline: 0`): when every connection was busy,
 * postgres.js sent extra queries down busy connections and the pooler left
 * such a query half-delivered until Postgres cancelled it with a statement
 * timeout (seen on production as stalled issue-detail parts). Without
 * pipelining, extra queries wait in the client for a free connection.
 * postgres.js only supports 0 here with patches/postgres@3.4.7.patch, which
 * keeps it reserving connections for transactions.
 */
export function postgresPoolOptions(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env
): PostgresPoolOptions {
  const transactionPooler = usesTransactionPooler(connectionString);
  return {
    max: Number(env.DATABASE_POOL_MAX) || 10,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: !transactionPooler,
    ...(transactionPooler ? { max_pipeline: 0 } : {}),
  };
}
