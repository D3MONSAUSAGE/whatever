import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/developer/billing-customers/route";
import { BILLING_CUSTOMER_ROW_KEYS } from "@/lib/dev-billing-customers";
import { setTestBillingLoader } from "@/lib/server/dev-analytics/stripe-source";
import { setTestInvoiceLoader } from "@/lib/server/dev-billing-customers/invoices";
import { setTestDb } from "@/lib/server/supabase";
import { A, billing, list } from "../fixtures/dev-accounts";
import { createFakeDb, type Store } from "./fake-db";

const DEV = "d0000000-0000-4000-8000-00000000000d";
const OTHER = "11111111-1111-4111-8111-111111111111";
let developers: Set<string>;
let listCalls: unknown[];
let dbRecheckRejects: boolean;
let listError: { code: string; message: string } | null;
let rpcCalls: string[];
let rateLimited: boolean;
let current: ReturnType<typeof list>;
let store: Store;
const prev = { a: process.env.DEV_ANALYTICS_DISABLED, b: process.env.DEV_ACCOUNTS_DISABLED, d: process.env.DEV_ANALYTICS_INTERNAL_DOMAINS };

beforeEach(() => {
  const fake = createFakeDb();
  fake.addUser("token-dev", DEV, "dev@example.com");
  fake.addUser("token-other", OTHER, "owner@public-mail.test");
  developers = new Set([DEV]);
  listCalls = [];
  dbRecheckRejects = false;
  listError = null;
  rpcCalls = [];
  rateLimited = false;
  current = list();
  store = fake.store;
  store.accounts.push({
    id: A.paid,
    payment_method_brand: "visa",
    payment_method_last4: "4242",
    payment_method_synced_at: "2026-11-15T12:00:00Z",
  });
  store.brand_kits.push({ account_id: A.paid, display_name: "Smoke & Wheels" });
  const base = fake.client as unknown as Record<string, unknown> & { rpc: (n: string, a?: Record<string, unknown>) => Promise<unknown> };
  const client = {
    ...base,
    async rpc(name: string, args: Record<string, unknown> = {}) {
      rpcCalls.push(name);
      if (name === "rate_limit_hit" && rateLimited) return { data: false, error: null };
      if (name === "is_developer") return { data: developers.has(String(args.p_user)), error: null };
      if (name === "dev_accounts_list") {
        listCalls.push(args.p_actor);
        if (listError) return { data: null, error: listError };
        if (dbRecheckRejects || !developers.has(String(args.p_actor))) return { data: null, error: { code: "42501", message: "not_authorized" } };
        return { data: current, error: null };
      }
      return base.rpc(name, args);
    },
  };
  setTestDb(client as unknown as SupabaseClient);
  setTestBillingLoader(async () => billing());
  setTestInvoiceLoader(async () => ({
    available: true,
    byAccount: new Map([[A.paid, { firstPaidAt: "2026-11-01T18:00:00Z", lastPaidAt: "2026-11-15T18:00:00Z" }]]),
  }));
  delete process.env.DEV_ANALYTICS_DISABLED;
  delete process.env.DEV_ACCOUNTS_DISABLED;
  process.env.DEV_ANALYTICS_INTERNAL_DOMAINS = "internal-qa.test";
});

afterEach(() => {
  setTestDb(null);
  setTestBillingLoader(null);
  setTestInvoiceLoader(null);
  for (const [k, v] of [["DEV_ANALYTICS_DISABLED", prev.a], ["DEV_ACCOUNTS_DISABLED", prev.b], ["DEV_ANALYTICS_INTERNAL_DOMAINS", prev.d]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const post = (token?: string, body: unknown = {}) =>
  new Request("https://pekkotv.com/api/developer/billing-customers", {
    method: "POST",
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const req = (token?: string, query = "") =>
  new Request(`https://pekkotv.com/api/developer/billing-customers${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const NOT_FOUND = { error: "Not found.", code: "not_found" };

describe(" /api/developer/billing-customers authorization", () => {
  it("answers the plain 404 to signed-out visitors, bad tokens and non-developers, without reading data", async () => {
    for (const token of [undefined, "nope", "token-other"]) {
      for (const query of ["", "?filter=all", "?filter=paying&q=a"]) {
        const res = await GET(req(token, query));
        expect(res.status).toBe(404);
        expect(res.headers.get("cache-control")).toContain("no-store");
        expect(await res.json()).toEqual(NOT_FOUND);
      }
    }
    expect(listCalls).toEqual([]);
  });
  it("creates no account for a signed-in non-developer (no ensure_account on the 404)", async () => {
    const res = await GET(new Request("https://pekkotv.com/api/developer/billing-customers", { headers: { Authorization: "Bearer token-other", "Accept-Language": "es" } }));
    expect(res.status).toBe(404);
    expect(rpcCalls).toEqual(["is_developer"]);
    expect(store.accounts.filter((a) => a.id !== A.paid)).toHaveLength(0);
  });
  it("answers 404 when the database re-check refuses the caller", async () => {
    dbRecheckRejects = true;
    expect((await GET(req("token-dev"))).status).toBe(404);
    expect(listCalls).toEqual([DEV]);
  });
  it("answers 404 to everyone when either kill switch is on", async () => {
    process.env.DEV_ACCOUNTS_DISABLED = "1";
    expect((await GET(req("token-dev"))).status).toBe(404);
    delete process.env.DEV_ACCOUNTS_DISABLED;
    process.env.DEV_ANALYTICS_DISABLED = "1";
    expect((await GET(req("token-dev"))).status).toBe(404);
    expect(listCalls).toEqual([]);
  });
  it("answers 429 when the 60 s window is full", async () => {
    rateLimited = true;
    const res = await GET(req("token-dev"));
    expect(res.status).toBe(429);
    expect(listCalls).toEqual([]);
  });
});

describe("/api/developer/billing-customers for developers", () => {
  it("lists paying customers by default, with business name, card flag, dates, no-store and noindex", async () => {
    const res = await GET(req("token-dev"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const body = await res.json();
    expect(body.filter).toBe("paying");
    expect(body.counts.paying).toBe(1);
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({
      id: A.paid,
      email: "owner.one@public-mail.test",
      businessName: "Smoke & Wheels",
      status: "active_paying",
      cardOnFile: true,
      firstPaidAt: "2026-11-01T18:00:00Z",
      lastPaidAt: "2026-11-15T18:00:00Z",
      screensActive: 2,
    });
    expect(listCalls).toEqual([DEV]);
  });
  it("never returns last4, Stripe ids or any field outside the allowlist", async () => {
    const res = await GET(req("token-dev", "?filter=all&population=all&pageSize=100"));
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["billing", "counts", "dir", "filter", "generatedAt", "notes", "page", "pageSize", "population", "query", "rows", "sort", "total"]);
    for (const r of body.rows) expect(Object.keys(r).sort()).toEqual([...BILLING_CUSTOMER_ROW_KEYS].sort());
    const json = JSON.stringify(body);
    expect(json).not.toMatch(/4242|cus_|sub_|pm_|last4|payment_method_brand|stripe_customer|stripe_subscription/i);
    expect(json).not.toContain("ffffffff-0000");
  });
  it("answers 500, never 404, to a confirmed developer when the list can't be read", async () => {
    listError = { code: "PGRST202", message: "Could not find the function" };
    const res = await GET(req("token-dev"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Couldn't load paying customers.");
  });
});

describe("POST /api/developer/billing-customers (search kept out of URLs)", () => {
  it("is gated exactly like GET: plain 404, no data read, no body read, no ensure_account", async () => {
    for (const token of [undefined, "nope", "token-other"]) {
      const res = await POST(post(token, { filter: "all", q: "public-mail" }));
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(await res.json()).toEqual(NOT_FOUND);
    }
    expect((await POST(post("token-other", "{not json"))).status).toBe(404);
    expect(listCalls).toEqual([]);
    expect(rpcCalls.filter((n) => n !== "is_developer")).toEqual([]);
  });
  it("searches by email or business name from the body for a developer", async () => {
    const res = await POST(post("token-dev", { filter: "all", q: "SMOKE" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.query).toBe("smoke");
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].businessName).toBe("Smoke & Wheels");
  });
  it("GET ignores ?q= so a search can't ride in a URL", async () => {
    const body = await (await GET(req("token-dev", "?filter=all&population=all&q=public-mail"))).json();
    expect(body.query).toBe("");
    expect(body.total).toBeGreaterThan(1);
  });
  it("answers 400 to a developer for a malformed or oversized body", async () => {
    expect((await POST(post("token-dev", "{not json"))).status).toBe(400);
    expect((await POST(post("token-dev", "[1]"))).status).toBe(400);
    expect((await POST(post("token-dev", { q: "x".repeat(3000) }))).status).toBe(400);
  });
});
