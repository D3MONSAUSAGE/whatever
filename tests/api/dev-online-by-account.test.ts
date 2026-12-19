import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/developer/analytics/route";
import { setTestBillingLoader } from "@/lib/server/dev-analytics/stripe-source";
import { setTestDb } from "@/lib/server/supabase";
import { billing, ID, NOW, snapshot } from "../fixtures/dev-analytics";
import { createFakeDb, type Store } from "./fake-db";

const DEV = "d0000000-0000-4000-8000-00000000000d";
const OTHER = "11111111-1111-4111-8111-111111111111";
let store: Store;
let developers: Set<string>;
let tableReads: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const fake = createFakeDb();
  fake.addUser("token-dev", DEV, "dev@example.com");
  fake.addUser("token-other", OTHER, "owner@public-mail.test");
  developers = new Set([DEV]);
  tableReads = [];
  store = fake.store;
  const base = fake.client as unknown as Record<string, unknown> & {
    rpc: (n: string, a?: Record<string, unknown>) => Promise<unknown>;
    from: (t: string) => unknown;
  };
  const client = {
    ...base,
    from(table: string) { tableReads.push(table); return base.from(table); },
    async rpc(name: string, args: Record<string, unknown> = {}) {
      if (name === "is_developer") return { data: developers.has(String(args.p_user)), error: null };
      if (name === "dev_analytics_snapshot") {
        if (!developers.has(String(args.p_actor))) return { data: null, error: { code: "42501", message: "not_authorized" } };
        return { data: snapshot(), error: null };
      }
      return base.rpc(name, args);
    },
  };
  setTestDb(client as unknown as SupabaseClient);
  setTestBillingLoader(async () => billing());
});

afterEach(() => {
  vi.useRealTimers();
  setTestDb(null);
  setTestBillingLoader(null);
});

const req = (token?: string, query = "") =>
  new Request("https://pekkotv.com/api/developer/analytics" + query, { headers: token ? { Authorization: "Bearer " + token } : {} });

describe("GET /api/developer/analytics onlineByAccount (additive)", () => {
  it("adds overview.screens.onlineByAccount that matches onlineNow and keeps existing fields", async () => {
    const res = await GET(req("token-dev"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const b = body.overview.screens.onlineByAccount;
    expect(b).toBeDefined();
    expect(b.onlineWindowSeconds).toBe(90);
    expect(body.overview.screens.onlineNow).toBe(1);
    expect(b.onlineTvs).toBe(body.overview.screens.onlineNow);
    expect(typeof body.overview.screens.connected).toBe("number");
    expect(typeof body.engagement.screens.onlineNow).toBe("number");
    // Fixture: c1 checked in recently; qa is internal and excluded by default.
    expect(b.accounts.map((a: { accountId: string }) => a.accountId)).toEqual([ID.c1]);
    expect(b.accounts[0].onlineCount).toBe(1);
    expect(b.accounts[0].totalCount).toBe(1);
  });

  it("includes account name, owner email and online screen names from existing tables", async () => {
    const seen = new Date(NOW.getTime() - 20_000).toISOString();
    store.accounts.push({ id: ID.c1, name: "Casa Uno", owner_user_id: "u-c1" });
    store.users.set("unused", { id: "u-c1", email: "casa@customer.test" });
    store.locations.push({ id: "loc-1", account_id: ID.c1, name: "Main St" });
    store.displays.push({ id: "disp-1", account_id: ID.c1, name: "Front TV", status: "active", last_seen_at: seen, orientation: "portrait", location_id: "loc-1" });
    store.displays.push({ id: "disp-2", account_id: ID.c1, name: "Old TV", status: "active", last_seen_at: new Date(NOW.getTime() - 3_600_000).toISOString(), orientation: "landscape", location_id: null });
    const body = await (await GET(req("token-dev"))).json();
    const row = body.overview.screens.onlineByAccount.accounts[0];
    expect(row.accountName).toBe("Casa Uno");
    expect(row.ownerEmail).toBe("casa@customer.test");
    expect(row.onlineDisplays).toEqual([{ id: "disp-1", name: "Front TV", lastSeenAt: seen, orientation: "portrait", locationName: "Main St" }]);
  });

  it("includes internal accounts' TVs only with include=internal", async () => {
    const body = await (await GET(req("token-dev", "?include=internal"))).json();
    const ids = body.overview.screens.onlineByAccount.accounts.map((a: { accountId: string }) => a.accountId);
    expect(ids).toContain(ID.qa);
    expect(body.overview.screens.onlineByAccount.onlineTvs).toBe(body.overview.screens.onlineNow);
  });

  it("returns an empty breakdown when no TV is online", async () => {
    vi.setSystemTime(new Date(NOW.getTime() + 86_400_000));
    const body = await (await GET(req("token-dev", "?include=internal"))).json();
    expect(body.overview.screens.onlineNow).toBe(0);
    expect(body.overview.screens.onlineByAccount.accounts).toEqual([]);
    expect(body.overview.screens.onlineByAccount.onlineTvs).toBe(0);
  });

  it("never reads breakdown tables or returns data to non-developers or signed-out visitors", async () => {
    for (const token of [undefined, "nope", "token-other"]) {
      tableReads = [];
      const res = await GET(req(token));
      expect(res.status).toBe(404);
      expect(tableReads.filter((t) => ["displays", "accounts", "locations"].includes(t))).toEqual([]);
      expect(JSON.stringify(await res.json())).not.toMatch(/onlineByAccount|@/);
    }
  });
});
