import { db } from "@/lib/server/supabase";
import { fetchAll, inChunks } from "@/lib/server/paging";
import type { OnlineAccountBreakdown, OnlineTvBreakdown } from "@/lib/dev-analytics";
import { classifyAccount } from "./exclusions";
import type { SnapAccount, Snapshot } from "./metrics";

/** Same window metrics.ts uses for screens.onlineNow: an active screen that checked in within the last 90 s. */
export const ONLINE_WINDOW_SECONDS = 90;
const ONLINE_MS = ONLINE_WINDOW_SECONDS * 1000;

export type DetailDisplay = {
  id: string;
  account_id: string;
  name: string | null;
  status: string;
  last_seen_at: string | null;
  orientation?: string | null;
  location_id?: string | null;
};

export type BreakdownDetails = {
  /** Per-screen rows (id, name, orientation, location). Null when the detail read failed. */
  displays: DetailDisplay[] | null;
  accounts: Map<string, { name: string | null; ownerUserId: string | null }>;
  emails: Map<string, string | null>;
  locations: Map<string, string | null>;
};

const t = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
/** Identical rule to metrics.ts: status "active" and last check-in no more than 90 s ago. */
export const isOnline = (d: { status: string; last_seen_at: string | null }, nowMs: number) =>
  d.status === "active" && nowMs - t(d.last_seen_at) <= ONLINE_MS;

/** Accounts counted by the dashboard for this request (same population rules as computeDashboard). */
export function populationAccounts(accounts: SnapAccount[], includeInternal: boolean, domains: readonly string[]): SnapAccount[] {
  return accounts.filter((a) => includeInternal || !classifyAccount(a, domains).excluded);
}

/**
 * Pure calculation. Counts come from the same snapshot rows that produce screens.onlineNow, so the
 * breakdown always adds up to that number. Screen names and owner details come from `details` when read.
 */
export function buildOnlineByAccount(input: {
  snapshot: Pick<Snapshot, "accounts" | "displays">;
  details: BreakdownDetails;
  now: Date;
  includeInternal: boolean;
  domains: readonly string[];
}): OnlineTvBreakdown {
  const { snapshot, details, includeInternal, domains } = input;
  const nowMs = input.now.getTime();
  const population = populationAccounts(snapshot.accounts, includeInternal, domains);
  const byId = new Map(population.map((a) => [a.id, a]));

  const totals = new Map<string, { total: number; online: number }>();
  for (const d of snapshot.displays) {
    if (!byId.has(d.account_id) || d.status !== "active") continue;
    const row = totals.get(d.account_id) ?? { total: 0, online: 0 };
    row.total++;
    if (isOnline(d, nowMs)) row.online++;
    totals.set(d.account_id, row);
  }

  const onlineDetails = new Map<string, DetailDisplay[]>();
  for (const d of details.displays ?? []) {
    if (!byId.has(d.account_id) || !isOnline(d, nowMs)) continue;
    onlineDetails.set(d.account_id, [...(onlineDetails.get(d.account_id) ?? []), d]);
  }

  const accounts: OnlineAccountBreakdown[] = [];
  for (const [accountId, c] of totals) {
    if (c.online < 1) continue;
    const a = byId.get(accountId)!;
    const meta = details.accounts.get(accountId);
    const ownerEmail = meta?.ownerUserId ? details.emails.get(meta.ownerUserId) ?? null : null;
    const screens = (onlineDetails.get(accountId) ?? [])
      .map((d) => ({
        id: d.id,
        name: d.name ?? null,
        lastSeenAt: d.last_seen_at,
        orientation: d.orientation ?? null,
        locationName: d.location_id ? details.locations.get(d.location_id) ?? null : null,
      }))
      .sort((x, y) => (x.name ?? "").localeCompare(y.name ?? "") || x.id.localeCompare(y.id));
    accounts.push({
      accountId,
      accountName: meta?.name ?? null,
      ownerEmail,
      onlineCount: c.online,
      totalCount: c.total,
      internal: classifyAccount(a, domains).excluded,
      onlineDisplays: screens,
    });
  }
  const label = (x: OnlineAccountBreakdown) => (x.ownerEmail ?? x.accountName ?? x.accountId).toLowerCase();
  accounts.sort((x, y) => y.onlineCount - x.onlineCount || label(x).localeCompare(label(y)) || x.accountId.localeCompare(y.accountId));

  return {
    generatedAt: input.now.toISOString(),
    onlineWindowSeconds: ONLINE_WINDOW_SECONDS,
    onlineTvs: accounts.reduce((n, a) => n + a.onlineCount, 0),
    accountsOnline: accounts.length,
    detailsAvailable: details.displays !== null,
    accounts,
  };
}

type Res<T> = { data: T[] | null; error: { code?: string; message?: string } | null };

/**
 * Read-only lookups over existing tables (no schema change). Only called after the developer check passed.
 * Any failure degrades gracefully: the breakdown still returns counts from the snapshot.
 */
export async function loadBreakdownDetails(accountIds: string[]): Promise<BreakdownDetails> {
  const empty: BreakdownDetails = { displays: null, accounts: new Map(), emails: new Map(), locations: new Map() };
  // Nothing online: no detail rows are needed, so skip the database entirely.
  if (!accountIds.length) return { ...empty, displays: [] };
  try {
    // Scoped to the accounts that have an online TV (Gother review note on PR #240), never the full table.
    const readDisplays = (cols: string) =>
      inChunks<DetailDisplay>(accountIds, (ids) =>
        fetchAll<DetailDisplay>((from, to) =>
          db().from("displays").select(cols).in("account_id", ids).order("id").range(from, to) as unknown as PromiseLike<Res<DetailDisplay>>));
    let displays = await readDisplays("id, account_id, name, status, last_seen_at, orientation, location_id");
    if (displays.error) displays = await readDisplays("id, account_id, name, status, last_seen_at");
    if (displays.error) return empty;
    const out: BreakdownDetails = { ...empty, displays: displays.data ?? [], accounts: new Map(), emails: new Map(), locations: new Map() };

    const acc = await inChunks<{ id: string; name: string | null; owner_user_id: string | null }>(accountIds, (ids) =>
      db().from("accounts").select("id, name, owner_user_id").in("id", ids) as unknown as PromiseLike<Res<{ id: string; name: string | null; owner_user_id: string | null }>>);
    for (const a of acc.data ?? []) out.accounts.set(a.id, { name: a.name ?? null, ownerUserId: a.owner_user_id ?? null });

    const locationIds = [...new Set((out.displays ?? []).filter((d) => accountIds.includes(d.account_id) && d.location_id).map((d) => d.location_id!))];
    if (locationIds.length) {
      const loc = await inChunks<{ id: string; name: string | null }>(locationIds, (ids) =>
        db().from("locations").select("id, name").in("id", ids) as unknown as PromiseLike<Res<{ id: string; name: string | null }>>);
      for (const l of loc.data ?? []) out.locations.set(l.id, l.name ?? null);
    }

    const owners = [...new Set([...out.accounts.values()].map((a) => a.ownerUserId).filter((x): x is string => !!x))];
    await Promise.all(owners.map(async (uid) => {
      try {
        const u = await db().auth.admin.getUserById(uid);
        out.emails.set(uid, u.data?.user?.email ?? null);
      } catch {
        out.emails.set(uid, null);
      }
    }));
    return out;
  } catch {
    return empty;
  }
}
