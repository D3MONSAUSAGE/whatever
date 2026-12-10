import { db } from "./supabase";
import { emailProvider, type EmailMessage } from "./email";
import { isMissingSchema } from "./schema";
import { isUuid, randomToken, sha256 } from "./crypto";
import { accountLocale } from "./locale";
import { requestLocale } from "./error-codes";
import type { Admin } from "./auth";
import {
  INVITE_TTL_DAYS,
  INVITE_TTL_MS,
  emailHint,
  isInvitableRole,
  isTeamRole,
  roleLabel,
  type InvitableRole,
  type TeamRole,
} from "@/lib/team-roles";
import type { Locale } from "@/lib/i18n/locales";

/**
 * PAN-48 Team Access, Phase 1: membership and invite data access. Routes under app/api/team call these.
 * Tables: account_members, account_invites (migration 0044). Invite tokens are random 32-byte values; only their
 * SHA-256 is stored, the raw token exists only in the invite link.
 */

/** Invites per business per hour (create + resend). Seats are free and unlimited; this only limits email volume. */
export const INVITES_PER_HOUR = 30;

/** `name` (PAN-48 Phase 2, additive): the member's display name, "" when they haven't set one. */
export type TeamMember = { userId: string; email: string; name: string; role: TeamRole; createdAt: string; isSelf: boolean };
export type PendingInvite = { id: string; email: string; role: InvitableRole; expiresAt: string; createdAt: string; expired: boolean };
export type AccountChoice = { id: string; name: string; role: TeamRole; isCurrent: boolean };
/** GET /api/me `pendingInvites` item. Safe display fields only (never a token or token hash). */
export type UserPendingInvite = { id: string; accountId: string; accountName: string; role: InvitableRole; expiresAt: string };

type DbError = { code?: string; message?: string } | null | undefined;
export type Fail = { error: string; status: number };
const UNAVAILABLE: Fail = { error: "Team access isn't available yet. Try again after the next update.", status: 503 };
const SAVE_FAILED: Fail = { error: "Couldn't update the team. Try again.", status: 500 };
const LOAD_FAILED: Fail = { error: "Couldn't load the team. Try again.", status: 500 };
const dbFail = (error: DbError, fallback: Fail): Fail => (isMissingSchema(error) ? UNAVAILABLE : fallback);

export const normalizeEmail = (value: string) => value.trim().toLowerCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isEmail(value: unknown): value is string {
  return typeof value === "string" && value.trim().length <= 320 && EMAIL.test(value.trim());
}

export const hashInviteToken = (token: string) => sha256(token);

/** Email and display name (Settings → Display name, user_metadata.display_name) for the member list. */
async function userInfo(userId: string): Promise<{ email: string; name: string }> {
  try {
    const { data } = await db().auth.admin.getUserById(userId);
    const meta = (data?.user?.user_metadata ?? {}) as { display_name?: unknown };
    return { email: data?.user?.email ?? "", name: typeof meta.display_name === "string" ? meta.display_name.trim().slice(0, 60) : "" };
  } catch {
    return { email: "", name: "" };
  }
}

/**
 * Businesses this user belongs to, for GET /api/me `accounts` and the business switcher.
 * PAN-48 Phase 2 (additive): `isCurrent` marks the business this request acts on; order is current first, then the
 * business they own, then the rest by membership age.
 */
export async function accountsForUser(admin: Admin): Promise<AccountChoice[]> {
  const fallback = async (): Promise<AccountChoice[]> => {
    const { data } = await db().from("accounts").select("name").eq("id", admin.accountId).maybeSingle();
    return [{ id: admin.accountId, name: String((data as { name?: string } | null)?.name ?? ""), role: admin.role, isCurrent: true }];
  };
  const members = await db().from("account_members").select("account_id, role, created_at").eq("user_id", admin.userId)
    .order("created_at", { ascending: true });
  if (members.error) return fallback();
  const rows = ((members.data ?? []) as { account_id: string; role: string }[]).filter((row) => isTeamRole(row.role));
  if (!rows.length) return fallback();
  const ids = rows.map((row) => row.account_id);
  const accounts = await db().from("accounts").select("id, name").in("id", ids);
  const names = new Map(((accounts.data ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name]));
  const list = rows.map((row) => ({
    id: row.account_id,
    name: names.get(row.account_id) ?? "",
    role: row.role as TeamRole,
    isCurrent: row.account_id.toLowerCase() === admin.accountId.toLowerCase(),
  }));
  return sortAccountChoices(list);
}

/** Current first, then owned, then membership order (stable). Pure, exported for tests. */
export function sortAccountChoices(list: AccountChoice[]): AccountChoice[] {
  const rank = (a: AccountChoice) => (a.isCurrent ? 0 : a.role === "owner" ? 1 : 2);
  return list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map(({ a }) => a);
}

/**
 * PAN-48 Phase 2: open invites addressed to the signed-in user's email (GET /api/me `pendingInvites`), so the web
 * banner and the mobile app can offer "Join <business>" without the email link. Only display fields: never the token,
 * its hash, the inviter or the invite email. Skips expired, accepted and revoked invites and businesses the user
 * already belongs to. Only for a confirmed email. Never fails the caller: any database problem returns [].
 */
export async function pendingInvitesForUser(admin: Pick<Admin, "userId" | "email" | "emailConfirmed">): Promise<UserPendingInvite[]> {
  const email = normalizeEmail(admin.email || "");
  if (!email || !admin.emailConfirmed) return [];
  try {
    const res = await db().from("account_invites").select("id, account_id, email, role, expires_at, accepted_at, revoked_at")
      .eq("email", email).is("accepted_at", null).is("revoked_at", null);
    if (res.error) return [];
    const now = Date.now();
    const rows = ((res.data ?? []) as Pick<InviteRow, "id" | "account_id" | "email" | "role" | "expires_at">[])
      .filter((row) => normalizeEmail(row.email) === email && !isExpired(row, now) && isInvitableRole(row.role));
    if (!rows.length) return [];
    const mine = await db().from("account_members").select("account_id").eq("user_id", admin.userId);
    const joined = new Set(((mine.data ?? []) as { account_id: string }[]).map((m) => m.account_id));
    const open = rows.filter((row) => !joined.has(row.account_id));
    if (!open.length) return [];
    const accounts = await db().from("accounts").select("id, name").in("id", [...new Set(open.map((row) => row.account_id))]);
    const names = new Map(((accounts.data ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name]));
    return open
      .sort((a, b) => a.expires_at.localeCompare(b.expires_at))
      .map((row) => ({
        id: row.id,
        accountId: row.account_id,
        accountName: String(names.get(row.account_id) ?? ""),
        role: row.role as InvitableRole,
        expiresAt: row.expires_at,
      }));
  } catch {
    return [];
  }
}

export async function loadMembers(admin: Admin): Promise<TeamMember[] | Fail> {
  const res = await db().from("account_members").select("user_id, role, created_at").eq("account_id", admin.accountId)
    .order("created_at", { ascending: true });
  if (res.error) return dbFail(res.error, LOAD_FAILED);
  const rows = (res.data ?? []) as { user_id: string; role: string; created_at: string }[];
  const people = await Promise.all(rows.map(async (row) => {
    const info = await userInfo(row.user_id);
    return row.user_id === admin.userId ? { email: admin.email || info.email, name: info.name } : info;
  }));
  return rows.filter((row) => isTeamRole(row.role)).map((row) => ({
    userId: row.user_id,
    email: people[rows.indexOf(row)].email,
    name: people[rows.indexOf(row)].name,
    role: row.role as TeamRole,
    createdAt: row.created_at,
    isSelf: row.user_id === admin.userId,
  }));
}

type InviteRow = {
  id: string; account_id: string; email: string; role: string; token_hash: string; invited_by: string | null;
  expires_at: string; accepted_at: string | null; revoked_at: string | null; created_at: string;
};
const INVITE_COLUMNS = "id, account_id, email, role, token_hash, invited_by, expires_at, accepted_at, revoked_at, created_at";

const isExpired = (row: Pick<InviteRow, "expires_at">, now = Date.now()) => Date.parse(row.expires_at) <= now;

export async function loadPendingInvites(accountId: string): Promise<PendingInvite[] | Fail> {
  const res = await db().from("account_invites").select(INVITE_COLUMNS).eq("account_id", accountId)
    .is("accepted_at", null).is("revoked_at", null).order("created_at", { ascending: false });
  if (res.error) return dbFail(res.error, LOAD_FAILED);
  const now = Date.now();
  return ((res.data ?? []) as InviteRow[]).map((row) => ({
    id: row.id, email: row.email, role: row.role as InvitableRole, expiresAt: row.expires_at, createdAt: row.created_at,
    expired: isExpired(row, now),
  }));
}

export async function findMember(accountId: string, userId: string): Promise<{ role: TeamRole } | null | Fail> {
  const res = await db().from("account_members").select("role").eq("account_id", accountId).eq("user_id", userId).maybeSingle();
  if (res.error) return dbFail(res.error, LOAD_FAILED);
  const role = (res.data as { role?: unknown } | null)?.role;
  return isTeamRole(role) ? { role } : null;
}

export function inviteOrigin(req: Request): string {
  return (process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/+$/, "");
}

export function inviteUrl(origin: string, rawToken: string): string {
  return `${origin}/invite/${rawToken}`;
}

export function inviteMessage(input: {
  to: string; accountName: string; role: TeamRole; url: string; inviterEmail: string; locale: Locale;
}): EmailMessage {
  const business = input.accountName || "Pekko";
  if (input.locale === "es") {
    return {
      to: input.to,
      subject: `Lo invitaron a ${business} en Pekko`,
      text: [
        "Hola,",
        "",
        `${input.inviterEmail || "Un miembro del equipo"} lo invitó a unirse a ${business} en Pekko como ${roleLabel(input.role, "es")}.`,
        "",
        `Acepte la invitación aquí: ${input.url}`,
        "",
        `El enlace vence en ${INVITE_TTL_DAYS} días. Si no tiene una cuenta de Pekko, podrá crearla con este correo.`,
        "Si no esperaba esta invitación, puede ignorar este correo.",
        "",
        "Pekko",
      ].join("\n"),
    };
  }
  return {
    to: input.to,
    subject: `You're invited to ${business} on Pekko`,
    text: [
      "Hi,",
      "",
      `${input.inviterEmail || "A teammate"} invited you to join ${business} on Pekko as ${roleLabel(input.role, "en")}.`,
      "",
      `Accept the invite: ${input.url}`,
      "",
      `The link expires in ${INVITE_TTL_DAYS} days. If you don't have a Pekko account yet, you can create one with this email.`,
      "If you weren't expecting this invite, you can ignore this email.",
      "",
      "Pekko",
    ].join("\n"),
  };
}

/** Sends the invite email. False (never throws) when no email provider is configured or the send fails. */
export async function sendInviteEmail(req: Request, admin: Admin, invite: { email: string; role: TeamRole }, rawToken: string): Promise<{ emailSent: boolean; url: string }> {
  const url = inviteUrl(inviteOrigin(req), rawToken);
  const provider = emailProvider();
  if (!provider) {
    console.info("team invite email not sent: email provider not configured");
    return { emailSent: false, url };
  }
  const [{ data }, saved] = await Promise.all([
    db().from("accounts").select("name").eq("id", admin.accountId).maybeSingle(),
    accountLocale(admin.accountId),
  ]);
  const message = inviteMessage({
    to: invite.email,
    accountName: String((data as { name?: string } | null)?.name ?? ""),
    role: invite.role,
    url,
    inviterEmail: admin.email,
    locale: saved ?? requestLocale(req),
  });
  try {
    const result = await provider.send(message);
    if (!result.ok) console.info(`team invite email failed: ${result.error ?? "unknown"}`);
    return { emailSent: result.ok, url };
  } catch {
    return { emailSent: false, url };
  }
}

export type CreatedInvite = { invite: PendingInvite; rawToken: string };

/** Creates one open invite. Caller has already checked the actor may grant `role`. */
export async function createInvite(admin: Admin, email: string, role: InvitableRole): Promise<CreatedInvite | Fail> {
  const normalized = normalizeEmail(email);
  const members = await loadMembers(admin);
  if ("error" in members) return members;
  if (members.some((m) => normalizeEmail(m.email) === normalized)) return { error: "That person is already on this team.", status: 409 };

  const open = await db().from("account_invites").select(INVITE_COLUMNS).eq("account_id", admin.accountId)
    .is("accepted_at", null).is("revoked_at", null);
  if (open.error) return dbFail(open.error, SAVE_FAILED);
  const now = Date.now();
  for (const row of (open.data ?? []) as InviteRow[]) {
    if (normalizeEmail(row.email) !== normalized) continue;
    if (!isExpired(row, now)) return { error: "That email already has a pending invite. Resend it instead.", status: 409 };
    // An expired open invite would block the unique index; close it so a fresh one can be sent.
    const closed = await db().from("account_invites").update({ revoked_at: new Date(now).toISOString() }).eq("id", row.id);
    if (closed.error) return dbFail(closed.error, SAVE_FAILED);
  }

  const rawToken = randomToken(32);
  const row = {
    account_id: admin.accountId,
    email: normalized,
    role,
    token_hash: hashInviteToken(rawToken),
    invited_by: admin.userId,
    expires_at: new Date(now + INVITE_TTL_MS).toISOString(),
  };
  const ins = await db().from("account_invites").insert(row).select(INVITE_COLUMNS).single();
  if (ins.error) {
    if (ins.error.code === "23505") return { error: "That email already has a pending invite. Resend it instead.", status: 409 };
    return dbFail(ins.error, SAVE_FAILED);
  }
  const saved = ins.data as InviteRow;
  return {
    rawToken,
    invite: { id: saved.id, email: saved.email, role: saved.role as InvitableRole, expiresAt: saved.expires_at, createdAt: saved.created_at, expired: false },
  };
}

export async function loadOpenInvite(accountId: string, id: string): Promise<InviteRow | null | Fail> {
  const res = await db().from("account_invites").select(INVITE_COLUMNS).eq("id", id).eq("account_id", accountId)
    .is("accepted_at", null).is("revoked_at", null).maybeSingle();
  if (res.error) return dbFail(res.error, LOAD_FAILED);
  return (res.data as InviteRow | null) ?? null;
}

/** New token and a fresh 7-day expiry. The old link stops working. */
export async function rotateInvite(row: InviteRow): Promise<CreatedInvite | Fail> {
  const rawToken = randomToken(32);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
  const upd = await db().from("account_invites").update({ token_hash: hashInviteToken(rawToken), expires_at: expiresAt })
    .eq("id", row.id).is("accepted_at", null).is("revoked_at", null).select(INVITE_COLUMNS);
  if (upd.error) return dbFail(upd.error, SAVE_FAILED);
  const saved = ((upd.data ?? []) as InviteRow[])[0];
  if (!saved) return { error: "That invite couldn't be found.", status: 404 };
  return {
    rawToken,
    invite: { id: saved.id, email: saved.email, role: saved.role as InvitableRole, expiresAt: saved.expires_at, createdAt: saved.created_at, expired: false },
  };
}

export async function revokeInvite(row: InviteRow): Promise<true | Fail> {
  const upd = await db().from("account_invites").update({ revoked_at: new Date().toISOString() })
    .eq("id", row.id).is("accepted_at", null).is("revoked_at", null);
  if (upd.error) return dbFail(upd.error, SAVE_FAILED);
  return true;
}

export type InvitePreview = { valid: boolean; expired: boolean; accountName: string | null; role: InvitableRole | null; emailHint: string | null };

const INVALID_PREVIEW: InvitePreview = { valid: false, expired: false, accountName: null, role: null, emailHint: null };

/** Public, unauthenticated: what the invite page shows before sign-in. No ids and never the full email. */
export async function previewInvite(rawToken: string): Promise<InvitePreview | Fail> {
  if (!rawToken || rawToken.length > 200) return INVALID_PREVIEW;
  const res = await db().from("account_invites").select(INVITE_COLUMNS).eq("token_hash", hashInviteToken(rawToken)).maybeSingle();
  if (res.error) return dbFail(res.error, LOAD_FAILED);
  const row = res.data as InviteRow | null;
  if (!row || row.accepted_at || row.revoked_at) return INVALID_PREVIEW;
  const account = await db().from("accounts").select("name").eq("id", row.account_id).maybeSingle();
  const expired = isExpired(row);
  return {
    valid: !expired,
    expired,
    accountName: String((account.data as { name?: string } | null)?.name ?? "") || null,
    role: row.role as InvitableRole,
    emailHint: emailHint(row.email),
  };
}

/** `alreadyMember` (PAN-48 Phase 2, additive): the user was already on that team, so `role` is their existing role. */
export type Accepted = { accountId: string; accountName: string; role: TeamRole; alreadyMember: boolean };

/** Which invite to redeem: the raw token from the email link, or the invite id from GET /api/me `pendingInvites`. */
export type AcceptBy = { token: string } | { inviteId: string };

const INVITE_INVALID: Fail = { error: "This invite link isn't valid.", status: 404 };
const EMAIL_MISMATCH: Fail = { error: "This invite was sent to a different email. Sign in with that email to accept it.", status: 403 };
const EMAIL_UNCONFIRMED: Fail = { error: "Confirm your email address first, then accept the invite.", status: 403 };

/**
 * Signed-in user redeems an invite. The invite email must match the signed-in email.
 * - `{ token }`: the email link (the token proves access to the inbox).
 * - `{ inviteId }`: one-click accept from the dashboard banner or the mobile prompt. The id alone proves nothing, so
 *   the signed-in email must also be confirmed by Supabase; unknown ids look the same as invalid tokens.
 */
export async function acceptInvite(user: { userId: string; email: string; emailConfirmed?: boolean }, by: AcceptBy | string): Promise<Accepted | Fail> {
  const choice: AcceptBy = typeof by === "string" ? { token: by } : by;
  let res;
  if ("inviteId" in choice) {
    if (!isUuid(choice.inviteId)) return INVITE_INVALID;
    res = await db().from("account_invites").select(INVITE_COLUMNS).eq("id", choice.inviteId).maybeSingle();
  } else {
    if (!choice.token || choice.token.length > 200) return INVITE_INVALID;
    res = await db().from("account_invites").select(INVITE_COLUMNS).eq("token_hash", hashInviteToken(choice.token)).maybeSingle();
  }
  if (res.error) return dbFail(res.error, LOAD_FAILED);
  const row = res.data as InviteRow | null;
  if (!row || row.revoked_at) return INVITE_INVALID;
  if (normalizeEmail(row.email) !== normalizeEmail(user.email)) {
    // By id, a stranger learns nothing about whose invite it is.
    return "inviteId" in choice ? INVITE_INVALID : EMAIL_MISMATCH;
  }
  if ("inviteId" in choice && !user.emailConfirmed) return EMAIL_UNCONFIRMED;
  const accountName = async () => {
    const account = await db().from("accounts").select("name").eq("id", row.account_id).maybeSingle();
    return String((account.data as { name?: string } | null)?.name ?? "");
  };

  const existing = await findMember(row.account_id, user.userId);
  if (existing && "error" in existing) return existing;
  if (row.accepted_at) {
    // Re-opening the same link after accepting is harmless: report the membership they already have.
    if (existing) return { accountId: row.account_id, accountName: await accountName(), role: existing.role, alreadyMember: true };
    return INVITE_INVALID;
  }
  if (isExpired(row)) return { error: "This invite has expired. Ask for a new one.", status: 410 };

  const acceptedAt = new Date().toISOString();
  const claim = await db().from("account_invites").update({ accepted_at: acceptedAt })
    .eq("id", row.id).is("accepted_at", null).is("revoked_at", null).select("id");
  if (claim.error) return dbFail(claim.error, SAVE_FAILED);
  if (!((claim.data ?? []) as unknown[]).length) return INVITE_INVALID;

  // Already on the team (possibly with a different role): the invite is used up and their role is unchanged.
  if (existing) return { accountId: row.account_id, accountName: await accountName(), role: existing.role, alreadyMember: true };
  const ins = await db().from("account_members").insert({
    account_id: row.account_id, user_id: user.userId, role: row.role, invited_by: row.invited_by,
  });
  if (ins.error && ins.error.code !== "23505") {
    await db().from("account_invites").update({ accepted_at: null }).eq("id", row.id);
    return dbFail(ins.error, SAVE_FAILED);
  }
  const member = ins.error ? await findMember(row.account_id, user.userId) : { role: row.role as TeamRole };
  if (!member || "error" in member) return SAVE_FAILED;
  return { accountId: row.account_id, accountName: await accountName(), role: member.role, alreadyMember: Boolean(ins.error) };
}

export async function updateMemberRole(accountId: string, userId: string, role: InvitableRole): Promise<true | Fail> {
  const upd = await db().from("account_members").update({ role }).eq("account_id", accountId).eq("user_id", userId)
    .select("user_id");
  if (upd.error) return dbFail(upd.error, SAVE_FAILED);
  if (!((upd.data ?? []) as unknown[]).length) return { error: "That person isn't on this team.", status: 404 };
  return true;
}

export async function removeMember(accountId: string, userId: string): Promise<true | Fail> {
  const del = await db().from("account_members").delete().eq("account_id", accountId).eq("user_id", userId);
  if (del.error) return dbFail(del.error, SAVE_FAILED);
  return true;
}
