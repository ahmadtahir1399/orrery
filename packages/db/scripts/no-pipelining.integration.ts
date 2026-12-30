/**
 * Real-Postgres verification that the transaction-pooler client settings
 * (`max_pipeline: 0`, see postgresPoolOptions) stop postgres.js from
 * pipelining while transactions keep working (patches/postgres@3.4.7.patch).
 *
 * Usage:
 *   TEST_DATABASE_URL=postgres://... pnpm --filter @orrery/db \
 *     test:integration:no-pipelining
 *
 * Read-only: it runs SELECT/pg_sleep statements and read-only transactions,
 * so it is safe against a pooler in front of a real database.
 */
import postgres from 'postgres';
import { postgresPoolOptions } from '../src/utils/connection-string';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('TEST_DATABASE_URL is required; refusing to run against an implicit database');
}
const url: string = databaseUrl;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Two connections: a slow and a fast query occupy both, then a third quick
 * query is queued. With pipelining it is sent behind the slow query; without
 * it, it waits for the first free connection. Returns the third query's
 * latency in ms.
 */
async function queuedQueryLatency(options: postgres.Options<Record<string, never>>) {
  const sql = postgres(url, { ...options, max: 2 });
  try {
    // Open both connections first so the measurement is not connect time.
    await Promise.all([sql`select 1`, sql`select 1`]);
    const slow = sql`select pg_sleep(1.0)`.execute();
    const fast = sql`select pg_sleep(0.1)`.execute();
    const start = Date.now();
    // Behind Supabase's transaction pooler a pipelined query never answers
    // (the production bug), so a bounded wait counts as "stuck".
    const answered = await Promise.race([
      sql`select 1 as queued`.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), QUEUED_LIMIT_MS)),
    ]);
    const latency = answered ? Date.now() - start : Number.POSITIVE_INFINITY;
    await Promise.race([
      Promise.all([slow, fast]),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    return latency;
  } finally {
    await sql.end({ timeout: 2 });
  }
}

const QUEUED_LIMIT_MS = 10_000;

async function main() {
  // Pooler-style options regardless of the target port, so the check covers
  // exactly what production uses behind port 6543.
  const poolerOptions = postgresPoolOptions('postgresql://u:p@pooler.invalid:6543/db', {});
  assert(poolerOptions.max_pipeline === 0, 'pooler options must disable pipelining');
  const { max_pipeline: maxPipeline, prepare, connect_timeout: connectTimeout } = poolerOptions;
  const noPipeline = { max_pipeline: maxPipeline, prepare, connect_timeout: connectTimeout };

  const pipelined = await queuedQueryLatency({ prepare: false, connect_timeout: connectTimeout });
  const notPipelined = await queuedQueryLatency(noPipeline);
  const show = (ms: number) =>
    Number.isFinite(ms) ? `${ms}ms` : `no answer in ${QUEUED_LIMIT_MS}ms`;
  console.log(
    `queued query latency: stock ${show(pipelined)}, max_pipeline 0 ${show(notPipelined)}`
  );
  assert(
    pipelined >= 800,
    `stock postgres.js should pipeline behind the slow query (${pipelined}ms)`
  );
  assert(
    notPipelined < 700,
    `max_pipeline 0 must not wait behind the slow query (${notPipelined}ms)`
  );

  const sql = postgres(url, { ...noPipeline, max: 2 });
  try {
    // More transactions than connections, each with several statements and a
    // savepoint: BEGIN must be reserved (no UNSAFE_TRANSACTION) and no
    // statement may run outside its transaction.
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        sql.begin('read only', async (tx) => {
          const [a] = await tx`select ${i}::int as n, txid_current_if_assigned() as txid`;
          const [{ inTx }] = await tx`select now() = statement_timestamp() as "inTx"`;
          const nested = await tx.savepoint(
            async (sp) => (await sp`select ${i * 2}::int as m`)[0]!.m
          );
          const [b] = await tx`select pg_backend_pid() as pid`;
          return {
            n: a!.n as number,
            inTx: inTx as boolean,
            nested: nested as number,
            pid: b!.pid as number,
          };
        })
      )
    );
    assert(
      results.every((r, i) => r.n === i && r.nested === i * 2),
      'transactions returned wrong values'
    );
    // Inside a transaction now() is fixed at BEGIN, so a later statement sees
    // statement_timestamp() move on: inTx must be false for the 2nd statement.
    assert(
      results.every((r) => r.inTx === false),
      'statements ran outside their transaction'
    );

    const many = await Promise.all(
      Array.from({ length: 40 }, (_, i) => sql`select ${i}::int as n`.then((rows) => rows[0]!.n))
    );
    assert(
      many.every((n, i) => n === i),
      'concurrent queries returned wrong values'
    );
    console.log(
      `transactions: ${results.length} concurrent with savepoints ok; 40 concurrent queries ok`
    );
  } finally {
    await sql.end({ timeout: 2 });
  }
  console.log('no-pipelining integration checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
