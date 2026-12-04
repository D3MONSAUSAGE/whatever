import { describe, expect, it } from "vitest";
import { BILLING_CUSTOMER_ROW_KEYS } from "@/lib/dev-billing-customers";
import {
  billingStatus, buildBillingCustomers, cardOnFileFromStore, isPayingStatus,
  parseBillingCustomersQuery,
} from "@/lib/server/dev-billing-customers/build";
import { A, acct, billing, list, sub, DOMAINS } from "../fixtures/dev-accounts";
import type { InvoiceSnapshot } from "@/lib/server/dev-billing-customers/invoices";

const noInvoices = (): InvoiceSnapshot => ({ available: true, byAccount: new Map() });

describe("billingStatus", () => {
  it("classifies Stripe and Pekko states in the order the table shows", () => {
    const base = { plan: "multi" as string | null, sub: null, storedStatus: null as string | null, storedCancelAtPeriodEnd: false, storedPeriodEnd: null as string | null, billingAvailable: true, cardOnFile: false as boolean | null };
    expect(billingStatus({ ...base, sub: sub(A.paid, "past_due", { cancelAtPeriodEnd: true }) })).toBe("past_due");
    expect(billingStatus({ ...base, sub: sub(A.paid, "active", { cancelAtPeriodEnd: true }) })).toBe("set_to_cancel");
    expect(billingStatus({ ...base, sub: sub(A.paid, "trialing", { cancelAtPeriodEnd: true }), cardOnFile: true })).toBe("set_to_cancel");
    expect(billingStatus({ ...base, sub: sub(A.paid, "active") })).toBe("active_paying");
    expect(billingStatus({ ...base, sub: sub(A.paid, "trialing"), cardOnFile: true })).toBe("trialing_with_card");
    expect(billingStatus({ ...base, sub: sub(A.paid, "trialing"), cardOnFile: false })).toBe("trialing_no_card");
    expect(billingStatus({ ...base, sub: sub(A.paid, "canceled") })).toBe("canceled");
    expect(billingStatus({ ...base, plan: "comp", sub: null })).toBe("comp");
    expect(billingStatus({ ...base, plan: "grandfathered", sub: null })).toBe("grandfathered");
    expect(billingStatus({ ...base, plan: "trial", sub: null, cardOnFile: false })).toBe("trialing_no_card");
    expect(billingStatus({ ...base, plan: "trial", sub: null, cardOnFile: true })).toBe("trialing_with_card");
    expect(billingStatus({ ...base, plan: "starter", sub: null })).toBe("none");
  });
  it("falls back to the stored copy when Stripe is unavailable", () => {
    const s = billingStatus({
      plan: "business", sub: null, storedStatus: "active", storedCancelAtPeriodEnd: true,
      storedPeriodEnd: "2026-12-01T18:00:00Z", billingAvailable: false, cardOnFile: true,
    });
    expect(s).toBe("set_to_cancel");
  });
  it("treats active and past_due (including set to cancel) as paying, but not trials", () => {
    expect(isPayingStatus("active_paying", "active")).toBe(true);
    expect(isPayingStatus("past_due", "past_due")).toBe(true);
    expect(isPayingStatus("set_to_cancel", "active")).toBe(true);
    expect(isPayingStatus("set_to_cancel", "trialing")).toBe(false);
    expect(isPayingStatus("trialing_with_card", "trialing")).toBe(false);
  });
});

describe("cardOnFileFromStore", () => {
  it("is yes when a card copy exists, no after a sync without a card, and unknown if never synced", () => {
    expect(cardOnFileFromStore({ accountId: "a", hasCard: true, synced: true })).toBe(true);
    expect(cardOnFileFromStore({ accountId: "a", hasCard: false, synced: true })).toBe(false);
    expect(cardOnFileFromStore({ accountId: "a", hasCard: false, synced: false })).toBe(null);
    expect(cardOnFileFromStore(undefined)).toBe(null);
  });
});

describe("buildBillingCustomers", () => {
  it("defaults to the paying filter and counts only real customers toward paying", () => {
    const data = buildBillingCustomers({
      list: list(),
      billing: billing(),
      invoices: noInvoices(),
      paymentFlags: [{ accountId: A.paid, hasCard: true, synced: true }],
      businessNames: [{ accountId: A.paid, name: "Smoke & Wheels" }],
      query: parseBillingCustomersQuery(new URLSearchParams()),
      domains: DOMAINS,
    });
    expect(data.filter).toBe("paying");
    expect(data.population).toBe("customers");
    expect(data.counts.paying).toBe(1);
    expect(data.counts.activePaying).toBe(1);
    expect(data.total).toBe(1);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({
      id: A.paid, email: "owner.one@public-mail.test", businessName: "Smoke & Wheels",
      status: "active_paying", plan: "multi", cardOnFile: true, screensActive: 2, screensEver: 3,
    });
  });

  it("lists set-to-cancel, past due, and trial-with-card separately, and does not count a carded trial as paying", () => {
    const trialId = A.trial;
    const snap = billing();
    snap.subs = [
      sub(A.paid, "active", { cancelAtPeriodEnd: true, currentPeriodEnd: "2026-12-01T18:00:00Z" }),
      sub(trialId, "trialing", { plan: "starter" }),
    ];
    const data = buildBillingCustomers({
      list: list(),
      billing: snap,
      invoices: { available: true, byAccount: new Map([[A.paid, { firstPaidAt: "2026-11-01T18:00:00Z", lastPaidAt: "2026-11-01T18:00:00Z" }]]) },
      paymentFlags: [
        { accountId: A.paid, hasCard: true, synced: true },
        { accountId: trialId, hasCard: true, synced: true },
      ],
      businessNames: [],
      query: parseBillingCustomersQuery(new URLSearchParams({ filter: "billing" })),
      domains: DOMAINS,
    });
    expect(data.counts.paying).toBe(1);
    expect(data.counts.setToCancel).toBe(1);
    expect(data.counts.trialingWithCard).toBe(1);
    expect(data.counts.cardOnFile).toBe(2);
    const paid = data.rows.find((r) => r.id === A.paid)!;
    expect(paid.status).toBe("set_to_cancel");
    expect(paid.cancelsAt).toBe("2026-12-01T18:00:00Z");
    expect(paid.firstPaidAt).toBe("2026-11-01T18:00:00Z");
    const trial = data.rows.find((r) => r.id === trialId)!;
    expect(trial.status).toBe("trialing_with_card");
    expect(trial.firstPaidAt).toBeNull();
  });

  it("never includes fields outside the allowlist, and never card numbers, Stripe ids or last4", () => {
    const data = buildBillingCustomers({
      list: list(),
      billing: billing(),
      invoices: noInvoices(),
      paymentFlags: [{ accountId: A.paid, hasCard: true, synced: true }],
      businessNames: [{ accountId: A.paid, name: "Smoke & Wheels" }],
      query: parseBillingCustomersQuery(new URLSearchParams({ filter: "all", population: "all" })),
      domains: DOMAINS,
    });
    for (const r of data.rows) expect(Object.keys(r).sort()).toEqual([...BILLING_CUSTOMER_ROW_KEYS].sort());
    const json = JSON.stringify(data);
    expect(json).not.toMatch(/4242|cus_|sub_|in_|pm_|last4|payment_method_brand|stripe_customer|stripe_subscription/i);
    expect(json).not.toContain("ffffffff-0000");
  });

  it("searches by email or business name and keeps the query out of GET parsing when q is deleted", () => {
    const params = new URLSearchParams({ filter: "all", q: "SMOKE" });
    const withQ = parseBillingCustomersQuery(params);
    expect(withQ.q).toBe("smoke");
    params.delete("q");
    expect(parseBillingCustomersQuery(params).q).toBe("");
    const data = buildBillingCustomers({
      list: list(),
      billing: billing(),
      invoices: noInvoices(),
      paymentFlags: [],
      businessNames: [{ accountId: A.paid, name: "Smoke & Wheels" }],
      query: withQ,
      domains: DOMAINS,
    });
    expect(data.rows.map((r) => r.id)).toEqual([A.paid]);
  });

  it("can be built from a stored-only copy when a screen is past due with no live Stripe", () => {
    const accounts = list();
    accounts.accounts = [
      acct(A.paid, "owner.one@public-mail.test", "2026-11-01T18:00:00Z", {
        plan: "starter", subscription_status: "past_due", current_period_end: "2026-11-20T18:00:00Z",
      }),
    ];
    const data = buildBillingCustomers({
      list: accounts,
      billing: { available: false, livemode: null, subs: [] },
      invoices: { available: false, byAccount: new Map() },
      paymentFlags: [{ accountId: A.paid, hasCard: true, synced: true }],
      businessNames: [],
      query: parseBillingCustomersQuery(new URLSearchParams()),
      domains: DOMAINS,
    });
    expect(data.rows[0].status).toBe("past_due");
    expect(data.billing.available).toBe(false);
    expect(data.billing.invoicesAvailable).toBe(false);
    expect(data.notes.map((n) => n.key)).toEqual(expect.arrayContaining(["billingUnavailable", "paymentDatesUnavailable", "cardOnFile"]));
  });
});
