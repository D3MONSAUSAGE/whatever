import { db } from "./supabase";
import { fail } from "./http";
import { stripControls } from "./validate";
import { isMissingSchema } from "./schema";
import { isUuid } from "./crypto";
import { isTeamRole, roleAllowed, type TeamRole } from "@/lib/team-roles";

/**
 * The signed-in user acting on one business. `role` (PAN-48, additive) is their team role on `accountId`.
 * Existing callers keep reading userId/email/accountId exactly as before.
 */
export type Admin = {
  userId: string; email: string; accountId: string; role: TeamRole;
  /** PAN-48 Phase 2: Supabase has confirmed this email (email_confirmed_at). Pending invites are only matched then. */
  emailConfirmed?: boolean;
};

/** Supabase sets email_confirmed_at once the address is confirmed (or at sign-up when confirmation is off). */
export function isEmailConfirmed(user: { email_confirmed_at?: string | null; confirmed_at?: string | null } | null | undefined): boolean {
  return Boolean(user?.email_confirmed_at || user?.confirmed_at);
}

/** Optional request header that picks which business to act on when the user belongs to more than one. */
export const ACCOUNT_HEADER = "x-account-id";

export const ROLE_FORBIDDEN = "Your team role doesn't allow this.";
export const ACCOUNT_FORBIDDEN = "You're not a member of that business.";

type Membership = { account_id: string; role: string; created_at: string | null };

/**
 * Verifies the Supabase access token and resolves the business the request acts on.
 * - With `X-Account-Id`: the user must be a member of that account, else 403.
 * - Without it: the account they own, else their earliest membership (see defaultMembership: an empty owned shell
 *   yields to a team membership). Only a user with no membership at all gets a new account from ensure_account
 *   (which also records them as its owner).
 * - Before migration 0044 (no account_members table) this is exactly the old behaviour, with role "owner".
 */
export async function requireAdmin(req: Request): Promise<Admin | Response> {
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return fail("Sign in to continue.", 401);

  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) return fail("Sign in to continue.", 401);

  const userId = data.user.id;
  const email = data.user.email ?? "";
  const emailConfirmed = isEmailConfirmed(data.user);
  const requested = (req.headers.get(ACCOUNT_HEADER) || "").trim();
  if (requested && !isUuid(requested)) return fail(ACCOUNT_FORBIDDEN, 403);

  const members = await db()
    .from("account_members")
    .select("account_id, role, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (members.error) {
    if (!isMissingSchema(members.error)) return fail("Couldn't load your account. Try again.", 500);
    // Legacy database: one account per user, always its owner.
    const accountId = await ensureAccount(userId, email);
    if (!accountId) return fail("Couldn't load your account. Try again.", 500);
    if (requested && requested.toLowerCase() !== accountId.toLowerCase()) return fail(ACCOUNT_FORBIDDEN, 403);
    return { userId, email, accountId, role: "owner", emailConfirmed };
  }

  const rows = ((members.data ?? []) as Membership[]).filter((row) => isTeamRole(row.role));
  if (rows.length === 0) {
    if (requested) return fail(ACCOUNT_FORBIDDEN, 403);
    const accountId = await ensureAccount(userId, email);
    if (!accountId) return fail("Couldn't load your account. Try again.", 500);
    return { userId, email, accountId, role: "owner", emailConfirmed };
  }

  if (requested) {
    const match = rows.find((row) => row.account_id.toLowerCase() === requested.toLowerCase());
    if (!match) return fail(ACCOUNT_FORBIDDEN, 403);
    return { userId, email, accountId: match.account_id, role: match.role as TeamRole, emailConfirmed };
  }

  const primary = await defaultMembership(rows);
  return { userId, email, accountId: primary.account_id, role: primary.role as TeamRole, emailConfirmed };
}

/**
 * Default business when no X-Account-Id is sent (PAN-48 Phase 2, Gother's review §2):
 * - The business the user owns, else their earliest membership (Phase 1 rule).
 * - Except: when the owned business is an untouched shell (no screens, menus, media, playlists, schedules, promos,
 *   screen groups, and no Stripe customer or subscription) AND the user is also a non-owner member of another
 *   business, the team membership wins. That is the invited teammate who opened the app or signed up before
 *   accepting and got an empty business from ensure_account; they now land in the team (also on mobile +46,
 *   which never sends X-Account-Id).
 * Owners with no other membership never pay for the extra lookups, and an owned business with anything in it stays
 * the default, so existing owners are unchanged.
 */
export async function defaultMembership<T extends { account_id: string; role: string }>(rows: T[]): Promise<T> {
  const owned = rows.find((row) => row.role === "owner");
  if (!owned) return rows[0];
  const team = rows.find((row) => row.role !== "owner");
  if (!team) return owned;
  return (await isEmptyShellAccount(owned.account_id)) ? team : owned;
}

/** Tables whose rows mean a business is in use. Any row, or any lookup error, counts as "in use". */
const SHELL_CONTENT_TABLES = ["displays", "menus", "media", "playlists", "schedules", "promos", "screen_groups"] as const;
const PAID_STATUSES = new Set(["active", "past_due", "unpaid", "paused", "incomplete"]);

/**
 * True only when the business has nothing in it and was never billed. Conservative: a missing column, a missing
 * table or any database error returns false, so the owned business keeps winning (Phase 1 behaviour).
 */
export async function isEmptyShellAccount(accountId: string): Promise<boolean> {
  try {
    const account = await db().from("accounts").select("stripe_customer_id, stripe_subscription_id, subscription_status")
      .eq("id", accountId).maybeSingle();
    if (account.error || !account.data) return false;
    const billing = account.data as { stripe_customer_id?: string | null; stripe_subscription_id?: string | null; subscription_status?: string | null };
    if (billing.stripe_customer_id || billing.stripe_subscription_id) return false;
    if (billing.subscription_status && PAID_STATUSES.has(billing.subscription_status)) return false;
    const checks = await Promise.all(SHELL_CONTENT_TABLES.map((table) =>
      db().from(table).select("id").eq("account_id", accountId).limit(1)));
    return checks.every((res) => !res.error && ((res.data ?? []) as unknown[]).length === 0);
  } catch {
    return false;
  }
}

/**
 * Verifies the access token only: no account lookup and never creates an account. For accepting an invite, so a
 * brand-new teammate joins the inviting business without an empty business of their own being created first.
 */
export async function requireUser(req: Request): Promise<{ userId: string; email: string; emailConfirmed: boolean } | Response> {
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return fail("Sign in to continue.", 401);
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) return fail("Sign in to continue.", 401);
  return { userId: data.user.id, email: data.user.email ?? "", emailConfirmed: isEmailConfirmed(data.user) };
}

async function ensureAccount(userId: string, email: string): Promise<string | null> {
  const name = stripControls(email.split("@")[0] || "My business").trim().slice(0, 80) || "My business";
  const { data: accountId, error } = await db().rpc("ensure_account", { p_user_id: userId, p_name: name });
  if (error || !accountId) return null;
  return accountId as string;
}

/**
 * Null when `admin.role` is one of `allowed`; otherwise a localized 403 (`code: "role_forbidden"`).
 * `denied` lets a route keep an existing stable 403 shape (billing and deletion keep `code: "not_owner"`).
 */
export function requireRole(admin: Admin, allowed: readonly TeamRole[], denied?: () => Response): Response | null {
  if (roleAllowed(admin.role, allowed)) return null;
  return denied ? denied() : fail(ROLE_FORBIDDEN, 403);
}
