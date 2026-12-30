import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { getDatabaseConnectionString, postgresPoolOptions } from './utils/connection-string';

// Database connection - DATABASE_URL must be set at runtime
const connectionString = getDatabaseConnectionString();

// Create postgres client. Works with local Postgres and hosted Postgres such
// as Supabase; TLS comes from `?sslmode=require` in DATABASE_URL. See
// postgresPoolOptions for the transaction-pooler settings.
const client = postgres(connectionString, postgresPoolOptions(connectionString));

// Create drizzle instance
export const db = drizzle(client, { schema });

// Export types
export type Database = typeof db;
