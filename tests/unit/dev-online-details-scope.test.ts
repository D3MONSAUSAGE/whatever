import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTestDb } from "@/lib/server/supabase";
import { loadBreakdownDetails } from "@/lib/server/dev-analytics/online-by-account";
import { createFakeDb, type Store } from "../api/fake-db";

let store: Store;
let reads: { table: string; inFilters: [string, unknown[]][] }[];

beforeEach(() => {
  const fake = createFakeDb();
  store = fake.store;
  reads = [];
  const base = fake.client as unknown as { from: (t: string) => Record<string, unknown> };
  const client = {
    ...(fake.client as unknown as Record<string, unknown>),
    from(table: string) {
      const q = base.from(table);
      const entry = { table, inFilters: [] as [string, unknown[]][] };
      reads.push(entry);
      const origIn = (q.in as (k: string, v: unknown[]) => unknown).bind(q);
      q.in = (k: string, v: unknown[]) => { entry.inFilters.push([k, v]); return origIn(k, v); };
      return q;
    },
  };
  setTestDb(client as unknown as SupabaseClient);
});

afterEach(() => setTestDb(null));

describe("loadBreakdownDetails query scope", () => {
  it("does not read the database at all when no account has an online TV", async () => {
    const out = await loadBreakdownDetails([]);
    expect(reads).toEqual([]);
    expect(out.displays).toEqual([]);
  });

  it("reads only the displays of accounts with an online TV", async () => {
    store.accounts.push({ id: "acc-1", name: "One", owner_user_id: null }, { id: "acc-2", name: "Two", owner_user_id: null });
    store.displays.push(
      { id: "d1", account_id: "acc-1", name: "A", status: "active", last_seen_at: null },
      { id: "d2", account_id: "acc-2", name: "B", status: "active", last_seen_at: null },
    );
    const out = await loadBreakdownDetails(["acc-1"]);
    const displayReads = reads.filter((r) => r.table === "displays");
    expect(displayReads.length).toBeGreaterThan(0);
    for (const r of displayReads) expect(r.inFilters).toContainEqual(["account_id", ["acc-1"]]);
    expect(out.displays?.map((d) => d.id)).toEqual(["d1"]);
  });
});
