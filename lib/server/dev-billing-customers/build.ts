import {
  BILLING_CUSTOMER_FILTERS, BILLING_CUSTOMER_POPULATIONS, BILLING_CUSTOMER_SORTS,
  BILLING_CUSTOMERS_MAX_PAGE_SIZE, BILLING_CUSTOMERS_PAGE_SIZE,
  type BillingCustomerCounts, type BillingCustomerFilter, type BillingCustomerPopulation,
  type BillingCustomerRow, type BillingCustomerSort, type BillingCustomerStatus,
  type BillingCustomersNote, type CardOnFile, type DevBillingCustomers,
} from "@/lib/dev-billing-customers";
import { classifyAccount } from "@/lib/server/dev-analytics/exclusions";
import { currentSub, type AccountsList, type ListAccount } from "@/lib/server/dev-accounts/build";
import type { BillingSnapshot, BillingSub } from "@/lib/server/dev-analytics/stripe-source";
import type { InvoiceSnapshot } from "./invoices";

export type PaymentFlag = { accountId: string; hasCard: boolean; synced: boolean };
export type BusinessName = { accountId: string; name: string | null };

export type BillingCustomersQuery = {
  population: BillingCustomerPopulation;
  filter: BillingCustomerFilter;
  q: string;
  sort: BillingCustomerSort;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
};

export function parseBillingCustomersQuery(params: URLSearchParams): BillingCustomersQuery {
  const pick = <T extends string>(v: string | null, list: readonly T[], d: T): T =>
    (list as readonly string[]).includes(v || "") ? (v as T) : d;
  const int = (v: string | null, d: number, min: number, max: number) => {
    const n = Number.parseInt(v || "", 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : d;
  };
  const sort = pick(params.get("sort"), BILLING_CUSTOMER_SORTS, "status");
  return {
    population: pick(params.get("population"), BILLING_CUSTOMER_POPULATIONS, "customers"),
    filter: pick(params.get("filter"), BILLING_CUSTOMER_FILTERS, "paying"),
    q: (params.get("q") || "").trim().toLowerCase().slice(0, 100),
    sort,
    dir: params.get("dir") === "asc" ? "asc" : params.get("dir") === "desc" ? "desc" : sort === "email" || sort === "business" ? "asc" : "desc",
    page: int(params.get("page"), 1, 1, 10_000),
    pageSize: int(params.get("pageSize"), BILLING_CUSTOMERS_PAGE_SIZE, 1, BILLING_CUSTOMERS_MAX_PAGE_SIZE),
  };
}

/** Card on file from Pekko's stored Stripe copy only. last4/brand never leave this function. */
export function cardOnFileFromStore(flag: PaymentFlag | undefined): CardOnFile {
  if (!flag) return null;
  if (flag.hasCard) return true;
  if (flag.synced) return false;
  return null;
}

/**
 * Status the Revenue table shows. Order matters: past due wins over a scheduled cancel; a scheduled
 * cancel wins over active/trialing; a Pekko free trial with no Stripe subscription is trialing_no_card
 * (or trialing_with_card if a card copy exists).
 */
export function billingStatus(input: {
  plan: string | null;
  sub: BillingSub | null;
  storedStatus: string | null;
  storedCancelAtPeriodEnd: boolean;
  storedPeriodEnd: string | null;
  billingAvailable: boolean;
  cardOnFile: CardOnFile;
}): BillingCustomerStatus {
  const status = input.billingAvailable ? (input.sub?.status ?? null) : (input.storedStatus ?? input.sub?.status ?? null);
  const cancelAtPeriodEnd = input.billingAvailable
    ? !!input.sub?.cancelAtPeriodEnd
    : !!(input.sub?.cancelAtPeriodEnd || input.storedCancelAtPeriodEnd);
  const live = status === "active" || status === "trialing" || status === "past_due";
  if (status === "past_due") return "past_due";
  if (cancelAtPeriodEnd && (status === "active" || status === "trialing")) return "set_to_cancel";
  if (status === "active") return "active_paying";
  if (status === "trialing") return input.cardOnFile === true ? "trialing_with_card" : "trialing_no_card";
  if (status === "canceled" || status === "unpaid" || status === "incomplete_expired") return "canceled";
  if (input.plan === "comp") return "comp";
  if (input.plan === "grandfathered") return "grandfathered";
  if (input.plan === "trial" && !live) {
    return input.cardOnFile === true ? "trialing_with_card" : "trialing_no_card";
  }
  return "none";
}

/** Matches the Revenue "Paying customers" KPI: unique accounts with an active or past_due Stripe subscription. */
export function isPayingStatus(status: BillingCustomerStatus, subStatus: string | null): boolean {
  if (status === "active_paying" || status === "past_due") return true;
  if (status === "set_to_cancel") return subStatus === "active" || subStatus === "past_due";
  return false;
}

export function isBillingStatus(status: BillingCustomerStatus): boolean {
  return status !== "none";
}

function matchesFilter(row: BillingCustomerRow, subStatus: string | null, filter: BillingCustomerFilter): boolean {
  if (filter === "all") return true;
  if (filter === "paying") return isPayingStatus(row.status, subStatus);
  if (filter === "card") return row.cardOnFile === true;
  if (filter === "billing") return isBillingStatus(row.status);
  return row.status === filter;
}

const STATUS_ORDER: Record<BillingCustomerStatus, number> = {
  past_due: 0,
  set_to_cancel: 1,
  active_paying: 2,
  trialing_with_card: 3,
  trialing_no_card: 4,
  canceled: 5,
  comp: 6,
  grandfathered: 7,
  none: 8,
};

export function billingCustomerRow(input: {
  account: ListAccount;
  billing: BillingSnapshot;
  subs: BillingSub[];
  card: CardOnFile;
  businessName: string | null;
  firstPaidAt: string | null;
  lastPaidAt: string | null;
  domains: readonly string[];
}): BillingCustomerRow {
  const a = input.account;
  const sub = currentSub(input.subs);
  const status = billingStatus({
    plan: a.plan,
    sub,
    storedStatus: a.subscription_status,
    storedCancelAtPeriodEnd: a.cancel_at_period_end,
    storedPeriodEnd: a.current_period_end,
    billingAvailable: input.billing.available,
    cardOnFile: input.card,
  });
  const periodEnd = sub?.currentPeriodEnd ?? a.current_period_end;
  const cancelAtPeriodEnd = input.billing.available ? !!sub?.cancelAtPeriodEnd : !!(sub?.cancelAtPeriodEnd || a.cancel_at_period_end);
  const plan = sub?.plan || a.plan || null;
  const classified = classifyAccount({
    id: a.id, created_at: a.created_at, comp: a.comp, email_domain: a.email_domain,
    plus_alias: a.plus_alias, excluded_reason: a.excluded_reason,
  }, input.domains);
  return {
    id: a.id,
    businessName: input.businessName,
    email: a.email || "",
    plan: plan ?? null,
    status,
    cancelsAt: cancelAtPeriodEnd ? periodEnd : null,
    cardOnFile: input.card,
    registeredAt: a.user_created_at || a.created_at,
    firstPaidAt: input.firstPaidAt,
    lastPaidAt: input.lastPaidAt,
    screensActive: a.screens_active,
    screensEver: a.screens_ever,
    internal: classified.excluded,
  };
}

export function emptyCounts(): BillingCustomerCounts {
  return {
    customers: 0, internal: 0, all: 0, paying: 0, activePaying: 0, pastDue: 0, setToCancel: 0,
    trialingWithCard: 0, trialingNoCard: 0, canceled: 0, cardOnFile: 0, billing: 0,
  };
}

export function buildBillingCustomers(input: {
  list: AccountsList;
  billing: BillingSnapshot;
  invoices: InvoiceSnapshot;
  paymentFlags: PaymentFlag[];
  businessNames: BusinessName[];
  query: BillingCustomersQuery;
  domains: readonly string[];
}): DevBillingCustomers {
  const { list, billing, invoices, query, domains } = input;
  const flags = new Map(input.paymentFlags.map((f) => [f.accountId, f]));
  const names = new Map(input.businessNames.map((n) => [n.accountId, n.name]));
  const byAccount = new Map<string, BillingSub[]>();
  for (const s of billing.subs) {
    if (!s.accountId) continue;
    byAccount.set(s.accountId, [...(byAccount.get(s.accountId) ?? []), s]);
  }

  const subStatusById = new Map<string, string | null>();
  const rowsAll: BillingCustomerRow[] = list.accounts.map((a) => {
    const subs = byAccount.get(a.id) ?? [];
    const sub = currentSub(subs);
    const storedWhenDown = !billing.available ? a.subscription_status : (sub?.status ?? a.subscription_status);
    subStatusById.set(a.id, billing.available ? (sub?.status ?? null) : storedWhenDown);
    const paid = invoices.byAccount.get(a.id);
    return billingCustomerRow({
      account: a,
      billing,
      subs,
      card: cardOnFileFromStore(flags.get(a.id)),
      businessName: names.get(a.id)?.trim() || null,
      firstPaidAt: paid?.firstPaidAt ?? null,
      lastPaidAt: paid?.lastPaidAt ?? null,
      domains,
    });
  });

  const counts = emptyCounts();
  counts.all = rowsAll.length;
  for (const r of rowsAll) {
    if (r.internal) counts.internal++;
    else counts.customers++;
  }

  const inPop = rowsAll.filter((r) => query.population === "all" || (query.population === "internal" ? r.internal : !r.internal));
  for (const r of inPop) {
    const subStatus = subStatusById.get(r.id) ?? null;
    if (isPayingStatus(r.status, subStatus)) counts.paying++;
    if (r.status === "active_paying") counts.activePaying++;
    if (r.status === "past_due") counts.pastDue++;
    if (r.status === "set_to_cancel") counts.setToCancel++;
    if (r.status === "trialing_with_card") counts.trialingWithCard++;
    if (r.status === "trialing_no_card") counts.trialingNoCard++;
    if (r.status === "canceled") counts.canceled++;
    if (r.cardOnFile === true) counts.cardOnFile++;
    if (isBillingStatus(r.status)) counts.billing++;
  }
  const inFilter = inPop.filter((r) => matchesFilter(r, subStatusById.get(r.id) ?? null, query.filter));
  const matched = query.q
    ? inFilter.filter((r) => r.email.toLowerCase().includes(query.q) || (r.businessName || "").toLowerCase().includes(query.q))
    : inFilter;

  const sign = query.dir === "asc" ? 1 : -1;
  const key = (r: BillingCustomerRow): string =>
    query.sort === "email" ? r.email.toLowerCase()
    : query.sort === "business" ? (r.businessName || "").toLowerCase()
    : query.sort === "registered" ? r.registeredAt
    : String(STATUS_ORDER[r.status]).padStart(2, "0");
  const sorted = [...matched].sort((x, y) => {
    const kx = key(x), ky = key(y);
    if (query.sort === "business" && (!kx || !ky)) return kx === ky ? x.email.localeCompare(y.email) * sign : kx ? -1 : 1;
    return (kx < ky ? -1 : kx > ky ? 1 : x.email.localeCompare(y.email)) * sign;
  });
  const pages = Math.max(1, Math.ceil(sorted.length / query.pageSize));
  const page = Math.min(query.page, pages);
  const rows = sorted.slice((page - 1) * query.pageSize, page * query.pageSize);

  const notes: BillingCustomersNote[] = [];
  if (!billing.available) notes.push({ key: "billingUnavailable" });
  else {
    notes.push({ key: "billingFromStripe" });
    if (billing.livemode === false) notes.push({ key: "billingTestMode" });
  }
  notes.push({ key: "cardOnFile" });
  notes.push({ key: "businessName" });
  notes.push({ key: invoices.available ? "paymentDates" : "paymentDatesUnavailable" });

  return {
    generatedAt: list.generated_at,
    population: query.population,
    filter: query.filter,
    query: query.q,
    sort: query.sort,
    dir: query.dir,
    page,
    pageSize: query.pageSize,
    total: sorted.length,
    counts,
    billing: { available: billing.available, livemode: billing.livemode, invoicesAvailable: invoices.available },
    rows,
    notes,
  };
}
