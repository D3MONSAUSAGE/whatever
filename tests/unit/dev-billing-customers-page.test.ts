import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

describe("Who is paying table (Revenue section)", () => {
  it("loads rows only from the gated POST API and keeps search out of URLs", () => {
    const view = read("components/developer/billing-customers-view.tsx");
    expect(view.match(/fetch\(/g)).toHaveLength(1);
    expect(view).toContain('fetch("/api/developer/billing-customers", {');
    expect(view).toContain('method: "POST"');
    expect(view).not.toMatch(/\/api\/developer\/billing-customers\?|URLSearchParams/);
  });
  it("sits on the Revenue section; the aggregate client does not call the billing-customers API itself", () => {
    const analytics = read("app/developer/analytics/client.tsx");
    expect(analytics).toContain("<BillingCustomersView />");
    expect(analytics).toContain('id="revenue"');
    expect(analytics).not.toContain("/api/developer/billing-customers");
    expect(analytics).not.toContain("/api/developer/accounts");
  });
  it("does not change Stripe write paths or the existing aggregate billing loader contract", () => {
    const route = read("app/api/developer/billing-customers/route.ts");
    expect(route).toContain("loadPaidInvoiceDates");
    expect(route).toContain("loadBillingIndex");
    expect(route).not.toMatch(/subscriptions\.(create|update|cancel)|invoices\.(pay|create)|refunds|customers\.create|checkout\.sessions\.create/i);
    const invoices = read("lib/server/dev-billing-customers/invoices.ts");
    expect(invoices).toContain('invoices.list({ status: "paid", limit: 100 })');
    expect(invoices).not.toMatch(/\.create\(|\.update\(|\.del\(|\.cancel\(/);
  });
});
