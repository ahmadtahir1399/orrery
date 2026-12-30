import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postgresPoolOptions } from './connection-string';

const POOLER = 'postgresql://user:secret@pooler.example.com:6543/postgres';
const DIRECT = 'postgresql://user:secret@db.example.com:5432/postgres';

test('never pipelines or prepares behind a transaction pooler', () => {
  const options = postgresPoolOptions(POOLER, {});
  assert.equal(options.prepare, false);
  assert.equal(options.max_pipeline, 0);
});

test('keeps postgres.js defaults for pipelining and prepared statements on a direct connection', () => {
  const options = postgresPoolOptions(DIRECT, {});
  assert.equal(options.prepare, true);
  assert.equal('max_pipeline' in options, false);
});

test('honours DATABASE_PREPARE=false as a transaction pooler', () => {
  const previous = process.env.DATABASE_PREPARE;
  process.env.DATABASE_PREPARE = 'false';
  try {
    assert.equal(postgresPoolOptions(DIRECT, {}).max_pipeline, 0);
  } finally {
    if (previous === undefined) delete process.env.DATABASE_PREPARE;
    else process.env.DATABASE_PREPARE = previous;
  }
});

test('keeps the existing pool size and timeouts', () => {
  const options = postgresPoolOptions(POOLER, {});
  assert.equal(options.max, 10);
  assert.equal(options.idle_timeout, 20);
  assert.equal(options.connect_timeout, 10);
  assert.equal(postgresPoolOptions(DIRECT, { DATABASE_POOL_MAX: '4' }).max, 4);
  assert.equal(postgresPoolOptions(DIRECT, { DATABASE_POOL_MAX: 'nope' }).max, 10);
});
