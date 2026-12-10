import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// 0044 Team Access: backfill, ensure_account, constraints, RLS, re-run and rollback.
const databaseUrl = process.env.DATABASE_URL || "";
if (!databaseUrl && process.env.CI) throw new Error("CI must set DATABASE_URL so the team access Postgres test runs.");
const root = databaseUrl ? new URL(databaseUrl) : null;
const dbName = "pantalla_team_access";
const sql = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
const OWNER_A = "a1111111-1111-4111-8111-111111111111";
const OWNER_B = "b2222222-2222-4222-8222-222222222222";
const TEAMMATE = "c3333333-3333-4333-8333-333333333333";
const NEWCOMER = "d4444444-4444-4444-8444-444444444444";
const ACC_A = "e5555555-5555-4555-8555-555555555555";
const ACC_B = "f6666666-6666-4666-8666-666666666666";

function urlFor(name: string) {
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

describe.skipIf(!databaseUrl)("0044 team access", () => {
  let client: Client;

  beforeAll(async () => {
    if (!root || !/^(localhost|127\.0\.0\.1)$/.test(root.hostname)) throw new Error("DATABASE_URL must point at localhost.");
    const admin = new Client({ connectionString: urlFor(root.pathname.replace(/^\//, "") || "pantalla") });
    await admin.connect();
    try {
      await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [dbName]);
      await admin.query(`drop database if exists ${dbName}`);
      await admin.query(`create database ${dbName}`);
    } finally {
      await admin.end();
    }
    client = new Client({ connectionString: urlFor(dbName) });
    await client.connect();
    // Minimal 0001 shape: auth.users, accounts (one per owner), locations and the original ensure_account.
    await client.query(`
      do $$ begin create role anon nologin; exception when duplicate_object or unique_violation then null; end $$;
      do $$ begin create role authenticated nologin; exception when duplicate_object or unique_violation then null; end $$;
      do $$ begin create role service_role nologin; exception when duplicate_object or unique_violation then null; end $$;
      grant usage on schema public to anon, authenticated, service_role;
      create schema auth;
      grant usage on schema auth to anon, authenticated, service_role;
      create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.accounts (
        id uuid primary key default gen_random_uuid(),
        name text not null,
        owner_user_id uuid not null unique references auth.users(id) on delete cascade,
        created_at timestamptz not null default now()
      );
      create table public.locations (
        id uuid primary key default gen_random_uuid(),
        account_id uuid not null references public.accounts(id) on delete cascade,
        name text not null
      );
      insert into auth.users values ('${OWNER_A}', 'a@x.test'), ('${OWNER_B}', 'b@x.test'), ('${TEAMMATE}', 't@x.test'), ('${NEWCOMER}', 'n@x.test');
      insert into public.accounts (id, name, owner_user_id, created_at) values
        ('${ACC_A}', 'Cafe A', '${OWNER_A}', now() - interval '2 days'),
        ('${ACC_B}', 'Cafe B', '${OWNER_B}', now() - interval '1 day');
    `);
    await client.query(sql("supabase/migrations/0044_team_access.sql"));
    await client.query(sql("supabase/migrations/0044_team_access.sql")); // safe to re-run
  });

  afterAll(async () => { await client?.end(); });

  const ensure = async (user: string, name = "New") =>
    (await client.query(`select public.ensure_account($1, $2) as id`, [user, name])).rows[0].id as string;

  it("backfills every existing owner as 'owner' exactly once and leaves owner_user_id alone", async () => {
    const rows = (await client.query(`select account_id, user_id, role from public.account_members order by account_id`)).rows;
    expect(rows).toEqual([
      { account_id: ACC_A, user_id: OWNER_A, role: "owner" },
      { account_id: ACC_B, user_id: OWNER_B, role: "owner" },
    ]);
    const owners = (await client.query(`select id, owner_user_id from public.accounts order by id`)).rows;
    expect(owners).toEqual([{ id: ACC_A, owner_user_id: OWNER_A }, { id: ACC_B, owner_user_id: OWNER_B }]);
  });

  it("ensure_account: owners keep their account; a teammate resolves to the team; a new user gets an account + owner row", async () => {
    expect(await ensure(OWNER_A)).toBe(ACC_A);
    await client.query(`insert into public.account_members (account_id, user_id, role, invited_by) values ($1, $2, 'editor', $3)`, [ACC_A, TEAMMATE, OWNER_A]);
    const before = (await client.query(`select count(*)::int as n from public.accounts`)).rows[0].n;
    expect(await ensure(TEAMMATE)).toBe(ACC_A);
    expect((await client.query(`select count(*)::int as n from public.accounts`)).rows[0].n).toBe(before);
    const fresh = await ensure(NEWCOMER, "Newcomer Co");
    expect(fresh).not.toBe(ACC_A);
    expect((await client.query(`select role from public.account_members where account_id = $1 and user_id = $2`, [fresh, NEWCOMER])).rows).toEqual([{ role: "owner" }]);
    expect((await client.query(`select count(*)::int as n from public.locations where account_id = $1`, [fresh])).rows[0].n).toBe(1);
    expect(await ensure(NEWCOMER)).toBe(fresh);
  });

  it("constraints: valid roles only, one membership per (account, user), owner never invitable, one open invite per email", async () => {
    await expect(client.query(`insert into public.account_members (account_id, user_id, role) values ($1, $2, 'boss')`, [ACC_B, TEAMMATE])).rejects.toMatchObject({ code: "23514" });
    await expect(client.query(`insert into public.account_members (account_id, user_id, role) values ($1, $2, 'admin')`, [ACC_A, TEAMMATE])).rejects.toMatchObject({ code: "23505" });
    const invite = (email: string, hash: string, role = "editor") => client.query(
      `insert into public.account_invites (account_id, email, role, token_hash, invited_by, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days') returning id`,
      [ACC_B, email, role, hash, OWNER_B],
    );
    await expect(invite("x@y.test", "h-owner", "owner")).rejects.toMatchObject({ code: "23514" });
    const first = (await invite("Pat@Y.test", "h1")).rows[0].id;
    await expect(invite("pat@y.test", "h2")).rejects.toMatchObject({ code: "23505" });
    await expect(invite("other@y.test", "h1")).rejects.toMatchObject({ code: "23505" }); // token_hash unique
    await client.query(`update public.account_invites set revoked_at = now() where id = $1`, [first]);
    await invite("pat@y.test", "h3"); // revoked invites don't block a new one
  });

  it("RLS: a signed-in user reads only their own memberships; invites are server-only", async () => {
    const asUser = async <T>(fn: () => Promise<T>) => {
      await client.query("begin");
      try {
        await client.query(`set local role authenticated`);
        await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [TEAMMATE]);
        return await fn();
      } finally {
        await client.query("rollback");
      }
    };
    const mine = await asUser(async () => (await client.query(`select account_id, role from public.account_members`)).rows);
    expect(mine).toEqual([{ account_id: ACC_A, role: "editor" }]);
    await asUser(() => expect(client.query(`insert into public.account_members (account_id, user_id, role) values ('${ACC_B}', '${TEAMMATE}', 'admin')`)).rejects.toMatchObject({ code: "42501" }));
    await asUser(() => expect(client.query(`select * from public.account_invites`)).rejects.toMatchObject({ code: "42501" }));
    for (const table of ["account_members", "account_invites"]) {
      expect((await client.query(`select relrowsecurity from pg_class where oid = $1::regclass`, [`public.${table}`])).rows[0].relrowsecurity).toBe(true);
    }
    const priv = (await client.query(`select has_function_privilege('authenticated', 'public.ensure_account(uuid, text)', 'execute') as a,
      has_function_privilege('service_role', 'public.ensure_account(uuid, text)', 'execute') as s`)).rows[0];
    expect(priv).toEqual({ a: false, s: true });
  });

  it("cascades: deleting an account removes its members and invites", async () => {
    await client.query(`delete from public.accounts where id = $1`, [ACC_B]);
    expect((await client.query(`select count(*)::int as n from public.account_members where account_id = $1`, [ACC_B])).rows[0].n).toBe(0);
    expect((await client.query(`select count(*)::int as n from public.account_invites where account_id = $1`, [ACC_B])).rows[0].n).toBe(0);
  });

  it("rollback restores the original ensure_account and drops only the new tables", async () => {
    await client.query(sql("supabase/rollback/0044_team_access.sql"));
    const tables = (await client.query(`select to_regclass('public.account_members') as m, to_regclass('public.account_invites') as i, to_regclass('public.accounts') as a`)).rows[0];
    expect(tables).toEqual({ m: null, i: null, a: "accounts" });
    expect(await ensure(OWNER_A)).toBe(ACC_A);
    // Re-applying after a rollback works and backfills again.
    await client.query(sql("supabase/migrations/0044_team_access.sql"));
    expect((await client.query(`select role from public.account_members where user_id = $1`, [OWNER_A])).rows).toEqual([{ role: "owner" }]);
  });
});
