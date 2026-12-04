import { describe, expect, it } from "vitest";
import { invoiceSubscriptionId, paidAtSeconds, paidDatesFromInvoices } from "@/lib/server/dev-billing-customers/invoices";

const ACCOUNT = "a1000000-0000-4000-8000-000000000001";
const SUB = "sub_paid_1";

describe("paidDatesFromInvoices", () => {
  it("maps paid invoices with amount_paid > 0 onto the account and ignores $0 trials", () => {
    const map = new Map<string, string | null>([[SUB, ACCOUNT], ["sub_other", null]]);
    const dates = paidDatesFromInvoices([
      { amount_paid: 0, created: 1_000, subscription: SUB },
      { amount_paid: 5900, created: 2_000, status_transitions: { paid_at: 2_100 }, subscription: SUB },
      { amount_paid: 5900, created: 3_000, parent: { subscription_details: { subscription: { id: SUB } } } },
      { amount_paid: 1200, created: 4_000, subscription: "sub_unknown" },
    ], map);
    expect(dates.get(ACCOUNT)).toEqual({
      firstPaidAt: new Date(2_100 * 1000).toISOString(),
      lastPaidAt: new Date(3_000 * 1000).toISOString(),
    });
    expect(dates.size).toBe(1);
  });
  it("reads Basil and Acacia subscription ids", () => {
    expect(invoiceSubscriptionId({ subscription: "sub_a" })).toBe("sub_a");
    expect(invoiceSubscriptionId({ parent: { subscription_details: { subscription: { id: "sub_b" } } } })).toBe("sub_b");
    expect(invoiceSubscriptionId({})).toBeNull();
  });
  it("prefers status_transitions.paid_at over created", () => {
    expect(paidAtSeconds({ created: 10, status_transitions: { paid_at: 20 } })).toBe(20);
    expect(paidAtSeconds({ created: 10, status_transitions: { paid_at: null } })).toBe(10);
  });
});
