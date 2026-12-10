/**
 * PAN-48 Phase 2: the web dashboard's active business ("workspace"). Pure helpers plus localStorage, no React and no
 * Supabase, so lib/api.ts, components and tests can share it.
 *
 * - The chosen business is stored per signed-in user ({u: userId, a: accountId}) under one key. Another user signing
 *   in on the same browser never inherits it, and sign-out clears it.
 * - Dashboard requests send it as `X-Account-Id`. With nothing stored, no header is sent and the server picks the
 *   default business (exactly what mobile 1.0.0+46 does).
 * - A 403 `account_forbidden` (removed from that team) clears it and the dashboard falls back to the default.
 */
import { permissionsForRole, type InvitableRole, type TeamPermissions, type TeamRole } from "@/lib/team-roles";

export const ACTIVE_ACCOUNT_KEY = "pekko_active_account";
export const ACCOUNT_HEADER_NAME = "X-Account-Id";
/** Fired on window when the stored business is cleared or changed, so the workspace reloads GET /api/me. */
export const WORKSPACE_EVENT = "pekko:workspace-changed";

export type AccountChoice = { id: string; name: string; role: TeamRole; isCurrent?: boolean };
export type UserPendingInvite = { id: string; accountId: string; accountName: string; role: InvitableRole; expiresAt: string };

/** The parts of GET /api/me the workspace uses. Every PAN-48 field is optional so an older server still works. */
export type MeResponse = {
  email: string;
  accountName: string;
  accountId?: string;
  role?: TeamRole;
  permissions?: TeamPermissions;
  accounts?: AccountChoice[];
  pendingInvites?: UserPendingInvite[];
};

type Stored = { u: string; a: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function read(): Stored | null {
  const raw = storage()?.getItem(ACTIVE_ACCOUNT_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Stored>;
    if (typeof value.u === "string" && typeof value.a === "string" && UUID.test(value.a)) return { u: value.u, a: value.a };
  } catch {
    /* corrupt value: treat as none */
  }
  return null;
}

function announce() {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(WORKSPACE_EVENT));
  } catch {
    /* no window */
  }
}

/** The business this user picked on this browser, or null for the server default. */
export function getActiveAccount(userId: string | null | undefined): string | null {
  if (!userId) return null;
  const stored = read();
  return stored && stored.u === userId ? stored.a : null;
}

/** The stored business for whoever stored it (sync, for XHR uploads). The shell clears it when the user changes. */
export function storedActiveAccount(): string | null {
  return read()?.a ?? null;
}

export function setActiveAccount(userId: string, accountId: string): void {
  if (!userId || !UUID.test(accountId)) return;
  try {
    storage()?.setItem(ACTIVE_ACCOUNT_KEY, JSON.stringify({ u: userId, a: accountId } satisfies Stored));
  } catch {
    /* private mode or quota: the server default still works */
  }
}

/** Sign-out, a 403 account_forbidden, or "back to my default business". */
export function clearActiveAccount(options: { notify?: boolean } = {}): void {
  const had = read() !== null;
  try {
    storage()?.removeItem(ACTIVE_ACCOUNT_KEY);
  } catch {
    /* ignore */
  }
  if (had && options.notify) announce();
}

/** Called with the signed-in user id (or null): a choice stored by another user is dropped. */
export function syncActiveAccountUser(userId: string | null): void {
  const stored = read();
  if (stored && stored.u !== userId) clearActiveAccount();
}

/** Headers for a raw fetch/XHR on a dashboard page. Empty when the default business is in use. */
export function workspaceHeaders(): Record<string, string> {
  const id = storedActiveAccount();
  return id ? { [ACCOUNT_HEADER_NAME]: id } : {};
}

export function notifyWorkspaceChanged(): void {
  announce();
}

export type Workspace = {
  accountId: string | null;
  accountName: string;
  role: TeamRole;
  permissions: TeamPermissions;
  accounts: AccountChoice[];
  pendingInvites: UserPendingInvite[];
};

/** GET /api/me -> workspace view. A server without PAN-48 fields means the signed-in owner (Phase 0 behaviour). */
export function workspaceFromMe(me: MeResponse | null | undefined): Workspace {
  const role: TeamRole = me?.role ?? "owner";
  const accountId = me?.accountId ?? null;
  const accounts = (me?.accounts ?? []).map((a) => ({ ...a, isCurrent: a.isCurrent ?? a.id === accountId }));
  return {
    accountId,
    accountName: me?.accountName ?? "",
    role,
    permissions: me?.permissions ?? permissionsForRole(role),
    accounts,
    pendingInvites: Array.isArray(me?.pendingInvites) ? me!.pendingInvites! : [],
  };
}

/** Business switcher shows only when there is more than one business to choose from. */
export function showBusinessSwitcher(ws: Pick<Workspace, "accounts">): boolean {
  return ws.accounts.length > 1;
}

/** Role badge in the header: only when the user is not the owner of the business they're in. */
export function showRoleBadge(ws: Pick<Workspace, "role">): boolean {
  return ws.role !== "owner";
}

/** Billing (plan, invoices, the billing card and chip) belongs to the owner. */
export function canSeeBilling(ws: Pick<Workspace, "permissions">): boolean {
  return ws.permissions.canManageBilling;
}

/** Presenters see screens, content and the remote read-only, and no Analytics. */
export function canSeeAnalytics(ws: Pick<Workspace, "permissions">): boolean {
  return ws.permissions.canEditContent;
}

/** Where to land after switching business: pages that name one record (an id in the URL) go back to the dashboard. */
export function pathAfterSwitch(path: string): string {
  const clean = path.split(/[?#]/)[0] || "/dashboard";
  if (/^\/dashboard\/(playlists|media\/presentations)\/[^/]+/.test(clean)) return "/dashboard";
  if (!clean.startsWith("/dashboard")) return "/dashboard";
  return clean;
}
