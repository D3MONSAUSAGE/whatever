import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OnlineTvsBreakdown, relativeSeen } from "@/components/developer/online-tvs-breakdown";
import { LocaleProvider } from "@/lib/i18n/client";
import type { OnlineTvBreakdown } from "@/lib/dev-analytics";
import { buildOnlineByAccount, isOnline, type BreakdownDetails } from "@/lib/server/dev-analytics/online-by-account";
import type { SnapAccount, Snapshot } from "@/lib/server/dev-analytics/metrics";

const NOW = new Date("2026-12-18T20:00:00Z");
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();
const A = "a0000000-0000-4000-8000-000000000001";
const B = "b0000000-0000-4000-8000-000000000002";
const C = "c0000000-0000-4000-8000-000000000003";
const D = "d0000000-0000-4000-8000-000000000005";
const QA = "e0000000-0000-4000-8000-000000000004";

const acct = (id: string, domain = "public-mail.test"): SnapAccount => ({
  id, created_at: ago(86400), plan: "trial", trial_started_at: ago(86400), trial_ends_at: null, subscription_status: null,
  comp: false, user_created_at: ago(86400), user_confirmed: true, email_domain: domain, plus_alias: false, excluded_reason: null,
  utm_source: null, utm_medium: null, utm_campaign: null, referrer_host: null, attribution_at: null,
});
const disp = (account_id: string, status: string, last: string | null) => ({ account_id, created_at: ago(86400), status, last_seen_at: last, ever_confirmed: true });

const snapshot: Pick<Snapshot, "accounts" | "displays"> = {
  accounts: [acct(A), acct(B), acct(C), acct(D), acct(QA, "mail.grokbot.com")],
  displays: [
    disp(A, "active", ago(5)), disp(A, "active", ago(60)), disp(A, "active", ago(600)), disp(A, "revoked", ago(1)),
    disp(B, "active", ago(30)), disp(B, "active", ago(89)), disp(B, "active", ago(91)),
    disp(C, "active", ago(3600)), disp(C, "active", null),
    disp(D, "active", ago(10)),
    disp(QA, "active", ago(2)), disp(QA, "active", ago(3)), disp(QA, "active", ago(4)),
  ],
};

const details: BreakdownDetails = {
  displays: [
    { id: "d-a1", account_id: A, name: "Front counter", status: "active", last_seen_at: ago(5), orientation: "landscape", location_id: "loc-1" },
    { id: "d-a2", account_id: A, name: "Drive thru", status: "active", last_seen_at: ago(60), orientation: "portrait", location_id: null },
    { id: "d-a3", account_id: A, name: "Office", status: "active", last_seen_at: ago(600), orientation: "landscape", location_id: null },
    { id: "d-b1", account_id: B, name: "Menu board", status: "active", last_seen_at: ago(30), orientation: "landscape", location_id: null },
    { id: "d-b2", account_id: B, name: "Patio", status: "active", last_seen_at: ago(89), orientation: "landscape", location_id: null },
    { id: "d-b3", account_id: B, name: "Bar", status: "active", last_seen_at: ago(91), orientation: "landscape", location_id: null },
    { id: "d-d1", account_id: D, name: "Lobby", status: "active", last_seen_at: ago(10), orientation: "landscape", location_id: null },
  ],
  accounts: new Map([
    [A, { name: "Alpha Tacos", ownerUserId: "u-a" }],
    [B, { name: "Bravo Cafe", ownerUserId: "u-b" }],
    [D, { name: "Delta Gym", ownerUserId: "u-d" }],
    [QA, { name: "QA", ownerUserId: "u-q" }],
  ]),
  emails: new Map([["u-a", "alpha@example.org"], ["u-b", "bravo@example.org"], ["u-d", "delta@example.org"], ["u-q", "qa@mail.grokbot.com"]]),
  locations: new Map([["loc-1", "Downtown"]]),
};
const domains = ["mail.grokbot.com"];

describe("online TV breakdown calculation", () => {
  it("uses the same 90 s window and active-only rule as the online-now counter", () => {
    expect(isOnline({ status: "active", last_seen_at: ago(90) }, NOW.getTime())).toBe(true);
    expect(isOnline({ status: "active", last_seen_at: ago(91) }, NOW.getTime())).toBe(false);
    expect(isOnline({ status: "revoked", last_seen_at: ago(1) }, NOW.getTime())).toBe(false);
    expect(isOnline({ status: "active", last_seen_at: null }, NOW.getTime())).toBe(false);
  });

  it("groups mixed online/offline screens by account across several accounts, sorted by online count desc", () => {
    const out = buildOnlineByAccount({ snapshot, details, now: NOW, includeInternal: false, domains });
    expect(out.onlineWindowSeconds).toBe(90);
    // B and A tie at 2 online: tie broken by owner email (alpha before bravo). D has 1.
    expect(out.accounts.map((a) => [a.accountId, a.onlineCount, a.totalCount])).toEqual([[A, 2, 3], [B, 2, 3], [D, 1, 1]]);
    expect(out.onlineTvs).toBe(5);
    expect(out.accountsOnline).toBe(3);
    const alpha = out.accounts[0];
    expect(alpha.accountName).toBe("Alpha Tacos");
    expect(alpha.ownerEmail).toBe("alpha@example.org");
    expect(alpha.internal).toBe(false);
    expect(alpha.onlineDisplays.map((d) => [d.name, d.locationName, d.orientation])).toEqual([
      ["Drive thru", null, "portrait"], ["Front counter", "Downtown", "landscape"],
    ]);
    // Account C has screens but none online, so it is not listed.
    expect(out.accounts.some((a) => a.accountId === C)).toBe(false);
  });

  it("sorts strictly by online count descending", () => {
    const out = buildOnlineByAccount({ snapshot, details, now: NOW, includeInternal: true, domains });
    const counts = out.accounts.map((a) => a.onlineCount);
    expect(counts).toEqual([...counts].sort((x, y) => y - x));
    expect(out.accounts[0].accountId).toBe(QA);
  });

  it("leaves internal accounts out by default and marks them when included", () => {
    expect(buildOnlineByAccount({ snapshot, details, now: NOW, includeInternal: false, domains }).accounts.some((a) => a.accountId === QA)).toBe(false);
    const out = buildOnlineByAccount({ snapshot, details, now: NOW, includeInternal: true, domains });
    expect(out.accounts[0].internal).toBe(true);
    expect(out.onlineTvs).toBe(8);
  });

  it("returns an empty list when no TV is online", () => {
    const offline = { accounts: snapshot.accounts, displays: snapshot.displays.map((d) => ({ ...d, last_seen_at: ago(3600) })) };
    const out = buildOnlineByAccount({ snapshot: offline, details, now: NOW, includeInternal: true, domains });
    expect(out.accounts).toEqual([]);
    expect(out.onlineTvs).toBe(0);
    expect(out.accountsOnline).toBe(0);
  });

  it("still returns counts when screen details could not be read", () => {
    const out = buildOnlineByAccount({
      snapshot, now: NOW, includeInternal: false, domains,
      details: { displays: null, accounts: new Map(), emails: new Map(), locations: new Map() },
    });
    expect(out.detailsAvailable).toBe(false);
    expect(out.onlineTvs).toBe(5);
    expect(out.accounts.every((a) => a.onlineDisplays.length === 0 && a.ownerEmail === null)).toBe(true);
  });
});

const render = (data: OnlineTvBreakdown | undefined, locale: "en" | "es" = "en") =>
  renderToStaticMarkup(createElement(LocaleProvider, { initial: locale, children: createElement(OnlineTvsBreakdown, { data }) }));

describe("online TV breakdown UI", () => {
  it("renders account rows, counts and relative check-in times", () => {
    const data = buildOnlineByAccount({ snapshot, details, now: NOW, includeInternal: false, domains });
    const out = render(data);
    expect(out).toContain("Who has TVs on right now");
    expect(out).toContain("Alpha Tacos");
    expect(out).toContain("alpha@example.org");
    expect(out).toContain("2 / 3 TVs online");
    expect(out).toContain("Front counter");
    expect(out).toContain("Downtown");
    expect(out).toContain("just now");
    expect(out).toContain("1m ago");
    expect(out).not.toContain("Office");
    expect(render(data, "es")).toContain("Quién tiene TVs encendidas ahora");
  });

  it("shows a clean empty state when nothing is online, and nothing for older responses", () => {
    const empty = buildOnlineByAccount({ snapshot: { accounts: [], displays: [] }, details, now: NOW, includeInternal: false, domains });
    expect(render(empty)).toContain("No TVs are online right now.");
    expect(render(undefined)).toBe("");
  });

  it("formats relative times", () => {
    const t = (k: string, v?: Record<string, string | number>) => k + (v ? JSON.stringify(v) : "");
    const g = NOW.toISOString();
    expect(relativeSeen(ago(3), g, t as never)).toBe("dc.onlineTvs.justNow");
    expect(relativeSeen(ago(42), g, t as never)).toBe('dc.onlineTvs.secsAgo{"n":42}');
    expect(relativeSeen(ago(75), g, t as never)).toBe('dc.onlineTvs.minsAgo{"n":1}');
  });
});
