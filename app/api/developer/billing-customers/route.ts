import { enforceLimit, fail, json } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { db } from "@/lib/server/supabase";
import { developerFromRequest } from "@/lib/server/dev-analytics/authz";
import { internalDomains } from "@/lib/server/dev-analytics/exclusions";
import { loadBillingIndex } from "@/lib/server/dev-analytics/stripe-source";
import { type AccountsList } from "@/lib/server/dev-accounts/build";
import { buildBillingCustomers, parseBillingCustomersQuery, type BusinessName, type PaymentFlag } from "@/lib/server/dev-billing-customers/build";
import { loadPaidInvoiceDates } from "@/lib/server/dev-billing-customers/invoices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same plain 404 as /api/developer/analytics, built outside withLocalizedErrors so a refused caller never
 * reaches requireAdmin/ensure_account (no account row is ever created by asking).
 */
const notFound = () => json({ error: "Not found.", code: "not_found" }, 404);
const RATE_WINDOW_S = 60;
const RATE_MAX = 30;

/**
 * Per-customer billing list for the developer analytics Revenue section. Read-only: existing
 * dev_accounts_list, the stored card-on-file copy, brand kit display names, the existing Stripe
 * subscription list, and a read-only Stripe invoices list for first/last paid dates. Never writes
 * to Stripe or changes billing. DEV_ANALYTICS_DISABLED=1 or DEV_ACCOUNTS_DISABLED=1 turns it off.
 *
 * POST keeps an email or business-name search out of URLs. GET works for filters, sort and paging,
 * but ignores any ?q=. Both methods are gated identically, and the body is only read after the
 * caller is confirmed a developer.
 */
export const GET = async (req: Request): Promise<Response> => {
  if (process.env.DEV_ACCOUNTS_DISABLED === "1") return notFound();
  const userId = await developerFromRequest(req);
  if (!userId) return notFound();
  return forDeveloper(req, userId, "GET");
};

export const POST = async (req: Request): Promise<Response> => {
  if (process.env.DEV_ACCOUNTS_DISABLED === "1") return notFound();
  const userId = await developerFromRequest(req);
  if (!userId) return notFound();
  return forDeveloper(req, userId, "POST");
};

const MAX_BODY_BYTES = 2048;
const BODY_FIELDS = ["population", "filter", "q", "sort", "dir", "page", "pageSize"] as const;

async function bodyParams(req: Request): Promise<URLSearchParams | null> {
  const text = await req.text().catch(() => null);
  if (text === null || text.length > MAX_BODY_BYTES) return null;
  let body: unknown;
  try { body = text ? JSON.parse(text) : {}; } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const out = new URLSearchParams();
  for (const k of BODY_FIELDS) {
    const v = (body as Record<string, unknown>)[k];
    if (typeof v === "string" || typeof v === "number") out.set(k, String(v));
  }
  return out;
}

/** Stored card copy → yes/no only. Brand and last4 are read and discarded here, never returned or logged. */
async function loadPaymentFlags(): Promise<PaymentFlag[]> {
  try {
    const r = await db().from("accounts").select("id, payment_method_brand, payment_method_last4, payment_method_synced_at").limit(20000);
    if (r.error || !Array.isArray(r.data)) return [];
    return r.data.map((row) => {
      const rec = row as { id?: unknown; payment_method_last4?: unknown; payment_method_brand?: unknown; payment_method_synced_at?: unknown };
      const last4 = String(rec.payment_method_last4 || "").trim();
      const brand = String(rec.payment_method_brand || "").trim();
      const synced = !!String(rec.payment_method_synced_at || "").trim();
      return { accountId: String(rec.id || ""), hasCard: !!(last4 || brand), synced };
    }).filter((f) => f.accountId);
  } catch {
    return [];
  }
}

async function loadBusinessNames(): Promise<BusinessName[]> {
  try {
    const r = await db().from("brand_kits").select("account_id, display_name").limit(20000);
    if (r.error || !Array.isArray(r.data)) return [];
    return r.data.map((row) => {
      const rec = row as { account_id?: unknown; display_name?: unknown };
      const name = typeof rec.display_name === "string" ? rec.display_name.trim() : "";
      return { accountId: String(rec.account_id || ""), name: name || null };
    }).filter((n) => n.accountId);
  } catch {
    return [];
  }
}

const forDeveloper = withLocalizedErrors(async function forDeveloper(req: Request, userId: string, method: "GET" | "POST") {
  const limited = await enforceLimit(`dev-billing-customers:${userId}`, RATE_WINDOW_S, RATE_MAX, "Too many requests. Wait a minute, then try again.")
    .catch(() => fail("Too many requests. Wait a minute, then try again.", 429));
  if (limited) return limited;

  let params: URLSearchParams;
  if (method === "POST") {
    const parsed = await bodyParams(req);
    if (!parsed) return fail("Send a valid request.", 400, "bad_request");
    params = parsed;
  } else {
    params = new URL(req.url).searchParams;
    params.delete("q");
  }
  const query = parseBillingCustomersQuery(params);
  const [list, index, paymentFlags, businessNames] = await Promise.all([
    db().rpc("dev_accounts_list", { p_actor: userId }),
    loadBillingIndex(Date.now()),
    loadPaymentFlags(),
    loadBusinessNames(),
  ]);
  if (list.error) {
    if (list.error.code === "42501" || /not_authorized/.test(list.error.message || "")) return notFound();
    return fail("Couldn't load paying customers.", 500);
  }
  const invoices = await loadPaidInvoiceDates(index.accountBySubscriptionId, Date.now());
  const body = buildBillingCustomers({
    list: list.data as AccountsList,
    billing: index.snapshot,
    invoices,
    paymentFlags,
    businessNames,
    query,
    domains: internalDomains(),
  });
  // Access note without identifiers, emails or query text.
  console.info(`[dev-billing-customers] population=${body.population} filter=${body.filter} rows=${body.rows.length} paying=${body.counts.paying}`);
  return json(body, 200, { "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
});
