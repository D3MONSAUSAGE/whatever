/**
 * Per-customer billing list for the developer analytics Revenue section.
 * Client-safe (no server imports). One row per account. Only the fields below ever leave the
 * server: no passwords, tokens, Stripe ids, card numbers, last4, media, playlists, menus,
 * messages, IPs or locations. Business name and a yes/no card-on-file flag are included
 * because developers asked who is actually paying.
 */

export const BILLING_CUSTOMER_POPULATIONS = ["customers", "internal", "all"] as const;
export type BillingCustomerPopulation = (typeof BILLING_CUSTOMER_POPULATIONS)[number];

/** "paying" matches the Revenue KPI (active or past_due, including set to cancel). */
export const BILLING_CUSTOMER_FILTERS = [
  "paying",
  "card",
  "active_paying",
  "past_due",
  "set_to_cancel",
  "trialing_with_card",
  "trialing_no_card",
  "canceled",
  "billing",
  "all",
] as const;
export type BillingCustomerFilter = (typeof BILLING_CUSTOMER_FILTERS)[number];

export const BILLING_CUSTOMER_SORTS = ["status", "registered", "email", "business"] as const;
export type BillingCustomerSort = (typeof BILLING_CUSTOMER_SORTS)[number];

export const BILLING_CUSTOMERS_PAGE_SIZE = 25;
export const BILLING_CUSTOMERS_MAX_PAGE_SIZE = 100;

export const BILLING_CUSTOMER_STATUSES = [
  "active_paying",
  "past_due",
  "set_to_cancel",
  "trialing_with_card",
  "trialing_no_card",
  "canceled",
  "comp",
  "grandfathered",
  "none",
] as const;
export type BillingCustomerStatus = (typeof BILLING_CUSTOMER_STATUSES)[number];

/** true/false from stored or Stripe data; null when we have never seen a payment-method copy. */
export type CardOnFile = boolean | null;

export type BillingCustomerRow = {
  id: string;
  businessName: string | null;
  email: string;
  plan: string | null;
  status: BillingCustomerStatus;
  /** ISO end date when status is set_to_cancel (or any cancel-at-period-end subscription). */
  cancelsAt: string | null;
  cardOnFile: CardOnFile;
  registeredAt: string;
  firstPaidAt: string | null;
  lastPaidAt: string | null;
  screensActive: number;
  screensEver: number;
  internal: boolean;
};

export type BillingCustomersNoteKey =
  | "billingFromStripe"
  | "billingUnavailable"
  | "billingTestMode"
  | "cardOnFile"
  | "paymentDates"
  | "paymentDatesUnavailable"
  | "businessName";

export type BillingCustomersNote = { key: BillingCustomersNoteKey };

export type BillingCustomerCounts = {
  customers: number;
  internal: number;
  all: number;
  paying: number;
  activePaying: number;
  pastDue: number;
  setToCancel: number;
  trialingWithCard: number;
  trialingNoCard: number;
  canceled: number;
  cardOnFile: number;
  billing: number;
};

export type DevBillingCustomers = {
  generatedAt: string;
  population: BillingCustomerPopulation;
  filter: BillingCustomerFilter;
  query: string;
  sort: BillingCustomerSort;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
  total: number;
  counts: BillingCustomerCounts;
  billing: { available: boolean; livemode: boolean | null; invoicesAvailable: boolean };
  rows: BillingCustomerRow[];
  notes: BillingCustomersNote[];
};

/** Every key a row may carry. Tests assert responses never contain anything else. */
export const BILLING_CUSTOMER_ROW_KEYS = [
  "id", "businessName", "email", "plan", "status", "cancelsAt", "cardOnFile",
  "registeredAt", "firstPaidAt", "lastPaidAt", "screensActive", "screensEver", "internal",
] as const;
