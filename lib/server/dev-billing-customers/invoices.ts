import type Stripe from "stripe";
import { stripe } from "@/lib/server/stripe";

const MAX_INVOICES = 2000;
const CACHE_MS = 5 * 60_000;

export type PaidDates = { firstPaidAt: string; lastPaidAt: string };

export type InvoiceSnapshot = {
  available: boolean;
  /** account id → first and last paid invoice times. Never includes invoice or customer ids. */
  byAccount: Map<string, PaidDates>;
};

const iso = (s: number | null | undefined) => (typeof s === "number" && Number.isFinite(s) ? new Date(s * 1000).toISOString() : null);

/** Subscription id on an invoice across Stripe API shapes (Acacia `subscription`, Basil `parent`). */
export function invoiceSubscriptionId(inv: {
  subscription?: string | { id: string } | null;
  parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
}): string | null {
  const value = inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export function paidAtSeconds(inv: { created?: number; status_transitions?: { paid_at?: number | null } | null }): number | null {
  const paid = inv.status_transitions?.paid_at;
  if (typeof paid === "number" && Number.isFinite(paid)) return paid;
  if (typeof inv.created === "number" && Number.isFinite(inv.created)) return inv.created;
  return null;
}

/**
 * First and last paid dates per account from paid invoices with amount_paid > 0.
 * $0 trial invoices are ignored. Unmapped invoices (no account) are skipped.
 */
export function paidDatesFromInvoices(
  invoices: Array<{
    amount_paid?: number | null;
    created?: number;
    status_transitions?: { paid_at?: number | null } | null;
    subscription?: string | { id: string } | null;
    parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
  }>,
  accountBySubscriptionId: Map<string, string | null>,
): Map<string, PaidDates> {
  const times = new Map<string, number[]>();
  for (const inv of invoices) {
    if (typeof inv.amount_paid !== "number" || inv.amount_paid <= 0) continue;
    const subId = invoiceSubscriptionId(inv);
    const accountId = subId ? accountBySubscriptionId.get(subId) : null;
    if (!accountId) continue;
    const at = paidAtSeconds(inv);
    if (at === null) continue;
    const list = times.get(accountId) ?? [];
    list.push(at);
    times.set(accountId, list);
  }
  const out = new Map<string, PaidDates>();
  for (const [accountId, list] of times) {
    list.sort((a, b) => a - b);
    const first = iso(list[0]);
    const last = iso(list[list.length - 1]);
    if (first && last) out.set(accountId, { firstPaidAt: first, lastPaidAt: last });
  }
  return out;
}

type Loader = () => Promise<InvoiceSnapshot>;
let testLoader: Loader | null = null;
let cache: { at: number; value: InvoiceSnapshot } | null = null;

/** Tests only: replace the Stripe invoice read (null restores the real one) and clear the cache. */
export function setTestInvoiceLoader(next: Loader | null) {
  testLoader = next;
  cache = null;
}

/**
 * Read-only list of paid invoices, cached 5 minutes. Uses the server's existing Stripe key.
 * Never writes, refunds, or changes a subscription. Unavailable is reported, never guessed.
 */
export async function loadPaidInvoiceDates(
  accountBySubscriptionId: Map<string, string | null>,
  now = Date.now(),
): Promise<InvoiceSnapshot> {
  if (testLoader) return testLoader();
  if (cache && now - cache.at < CACHE_MS) return cache.value;
  const client = stripe();
  if (!client) return { available: false, byAccount: new Map() };
  try {
    const list = await client.invoices.list({ status: "paid", limit: 100 }).autoPagingToArray({ limit: MAX_INVOICES });
    const byAccount = paidDatesFromInvoices(list as Stripe.Invoice[], accountBySubscriptionId);
    const value: InvoiceSnapshot = { available: true, byAccount };
    cache = { at: now, value };
    return value;
  } catch {
    return { available: false, byAccount: new Map() };
  }
}
