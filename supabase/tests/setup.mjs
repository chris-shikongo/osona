import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import fs from 'node:fs';

// Boots an in-process Postgres with minimal stand-ins for Supabase's auth and
// storage schemas, then applies schema.sql.
export async function createDb(schemaPath) {
  const db = new PGlite({ extensions: { pg_trgm } });
  for (const st of [
    `create role anon`, `create role authenticated`, `create role service_role`,
    `create schema auth`, `create schema storage`,
    `create table auth.users (id uuid primary key, phone text)`,
    `create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$`,
    `create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[])`,
    `create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now())`,
    `create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$`,
  ]) await db.exec(st);
  await db.exec(fs.readFileSync(schemaPath, 'utf8'));
  return db;
}

export function checker() {
  let failures = 0;
  const ok = (cond, label) => {
    if (!cond) failures++;
    console.log(cond ? 'OK  ' : 'FAIL', label);
  };
  const rejects = async (promise, code, label) => {
    try {
      await promise;
      ok(false, `${label} (expected ${code}, but it succeeded)`);
    } catch (e) {
      ok(String(e.message).includes(code), `${label} -> ${e.message}`);
    }
  };
  const finish = (name) => {
    console.log(failures ? `${failures} ${name} CHECK(S) FAILED` : `ALL ${name} CHECKS PASSED`);
    process.exit(failures ? 1 : 0);
  };
  return { ok, rejects, finish };
}
