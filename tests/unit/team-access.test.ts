import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb } from "@/lib/server/supabase";
import { createFakeDb, type Store } from "../api/fake-db";
import {
  INVITE_TTL_MS,
  ROLE_GROUPS,
  TEAM_ROLES,
  assignableRoles,
  canManageRole,
  emailHint,
  permissionsForRole,
  roleLabel,
  type TeamRole,
} from "@/lib/team-roles";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { GET as getMe, PATCH as patchMe } from "@/app/api/me/route";
import { GET as getTeam } from "@/app/api/team/route";
import { POST as createInvite } from "@/app/api/team/invites/route";
import { DELETE as revokeInvite } from "@/app/api/team/invites/[id]/route";
import { POST as resendInvite } from "@/app/api/team/invites/[id]/resend/route";
import { GET as previewInvite } from "@/app/api/team/invites/preview/route";
import { POST as acceptInvite } from "@/app/api/team/invites/accept/route";
import { DELETE as removeMember, PATCH as patchMember } from "@/app/api/team/members/[userId]/route";
import { GET as listRemote } from "@/app/api/remote/screens/route";
import { GET as listPlaylists, POST as createPlaylist } from "@/app/api/playlists/route";
import { GET as analyticsSummary } from "@/app/api/analytics/summary/route";
import { POST as portal } from "@/app/api/billing/portal/route";
import { GET as entitlements } from "@/app/api/entitlements/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any;
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const EDITOR = "33333333-3333-4333-8333-333333333333";
const PRESENTER = "44444444-4444-4444-8444-444444444444";
const NEWBIE = "55555555-5555-4555-8555-555555555555";
const STRANGER = "66666666-6666-4666-8666-666666666666";

let store: Store;
let accountA: string;

async function call(handler: Handler, token: string | null, init: { method?: string; body?: unknown; url?: string; params?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  const req = new Request(init.url ?? "https://pekkotv.com/api/x", {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const res = await handler(req, { params: Promise.resolve(init.params ?? {}) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body: body as Body };
}

function member(userId: string, role: TeamRole, accountId = accountA) {
  store.account_members.push({ account_id: accountId, user_id: userId, role, invited_by: OWNER, created_at: new Date().toISOString() });
}

beforeEach(async () => {
  delete process.env.EMAIL_PROVIDER;
  const fake = createFakeDb();
  store = fake.store;
  setTestDb(fake.client);
  fake.addUser("t-owner", OWNER, "owner@cafe.test");
  fake.addUser("t-admin", ADMIN, "admin@cafe.test");
  fake.addUser("t-editor", EDITOR, "editor@cafe.test");
  fake.addUser("t-presenter", PRESENTER, "presenter@cafe.test");
  fake.addUser("t-new", NEWBIE, "New.Person@Example.com");
  fake.addUser("t-stranger", STRANGER, "stranger@else.test");
  const me = await call(getMe as Handler, "t-owner");
  accountA = me.body.accountId;
  store.accounts.find((a) => a.id === accountA)!.name = "Cocina Sylmar";
  member(ADMIN, "admin");
  member(EDITOR, "editor");
  member(PRESENTER, "presenter");
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.EMAIL_PROVIDER;
  delete process.env.RESEND_API_KEY;
  delete process.env.ALERT_EMAIL_FROM;
});
afterAll(() => setTestDb(null));

describe("role matrix (lib/team-roles)", () => {
  it("permissionsForRole", () => {
    expect(permissionsForRole("owner")).toEqual({ canManageBilling: true, canDeleteAccount: true, canManageTeam: true, canEditSettings: true, canEditContent: true, canManageScreens: true, canPresent: true });
    expect(permissionsForRole("admin")).toEqual({ canManageBilling: false, canDeleteAccount: false, canManageTeam: true, canEditSettings: true, canEditContent: true, canManageScreens: true, canPresent: true });
    expect(permissionsForRole("editor")).toEqual({ canManageBilling: false, canDeleteAccount: false, canManageTeam: false, canEditSettings: false, canEditContent: true, canManageScreens: true, canPresent: true });
    expect(permissionsForRole("presenter")).toEqual({ canManageBilling: false, canDeleteAccount: false, canManageTeam: false, canEditSettings: false, canEditContent: false, canManageScreens: false, canPresent: true });
  });

  it("canManageRole: owner > admin > editor/presenter, nobody manages owner", () => {
    const table: Record<TeamRole, TeamRole[]> = {
      owner: ["admin", "editor", "presenter"],
      admin: ["editor", "presenter"],
      editor: [],
      presenter: [],
    };
    for (const actor of TEAM_ROLES) {
      for (const target of TEAM_ROLES) {
        expect(canManageRole(actor, target), `${actor} -> ${target}`).toBe(table[actor].includes(target));
      }
    }
    expect(assignableRoles("owner")).toEqual(["admin", "editor", "presenter"]);
    expect(assignableRoles("admin")).toEqual(["editor", "presenter"]);
    expect(assignableRoles("editor")).toEqual([]);
  });

  it("route guard groups and labels", () => {
    expect(ROLE_GROUPS.owner).toEqual(["owner"]);
    expect(ROLE_GROUPS.settings).toEqual(["owner", "admin"]);
    expect(ROLE_GROUPS.content).toEqual(["owner", "admin", "editor"]);
    expect(ROLE_GROUPS.all).toEqual(["owner", "admin", "editor", "presenter"]);
    expect(roleLabel("presenter", "es")).toBe("Presentador");
    expect(roleLabel("admin")).toBe("Admin");
    expect(emailHint("New.Person@Example.com")).toBe("N***@Example.com");
  });

  it("requireRole returns a localized 403 role_forbidden, or the route's own shape", async () => {
    const admin = { userId: EDITOR, email: "e@x.test", accountId: "a", role: "editor" as const };
    expect(requireRole(admin, ROLE_GROUPS.content)).toBeNull();
    const denied = requireRole(admin, ROLE_GROUPS.settings)!;
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "Your team role doesn't allow this.", code: "role_forbidden" });
    const custom = requireRole(admin, ROLE_GROUPS.owner, () => Response.json({ code: "not_owner" }, { status: 403 }))!;
    expect(await custom.json()).toEqual({ code: "not_owner" });
  });
});

describe("requireAdmin: membership, X-Account-Id and the pre-0044 fallback", () => {
  it("existing owners are unchanged: same account, role owner, membership recorded", async () => {
    const me = await call(getMe as Handler, "t-owner");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: "owner@cafe.test", accountName: "Cocina Sylmar", accountId: accountA, role: "owner" });
    expect(me.body.permissions.canManageBilling).toBe(true);
    expect(me.body.accounts).toEqual([{ id: accountA, name: "Cocina Sylmar", role: "owner", isCurrent: true }]);
    expect(store.account_members.filter((m) => m.user_id === OWNER)).toEqual([expect.objectContaining({ account_id: accountA, role: "owner" })]);
  });

  it("a teammate resolves to the team's business and never gets an empty business", async () => {
    const before = store.accounts.length;
    const me = await call(getMe as Handler, "t-editor");
    expect(me.body).toMatchObject({ accountId: accountA, role: "editor", accounts: [{ id: accountA, name: "Cocina Sylmar", role: "editor", isCurrent: true }] });
    expect(me.body.permissions).toEqual(permissionsForRole("editor"));
    expect(store.accounts.length).toBe(before);
  });

  it("prefers the business the user owns; X-Account-Id switches to another membership", async () => {
    const own = await call(getMe as Handler, "t-stranger");
    const accountB = own.body.accountId;
    expect(accountB).not.toBe(accountA);
    // A real business (it has a screen), so it stays the default (Phase 2 only skips an empty shell).
    store.displays.push({ id: crypto.randomUUID(), account_id: accountB, name: "Front TV" });
    member(STRANGER, "editor");
    const primary = await call(getMe as Handler, "t-stranger");
    expect(primary.body).toMatchObject({ accountId: accountB, role: "owner" });
    expect(primary.body.accounts.map((a: Body) => [a.id, a.role]).sort()).toEqual([[accountA, "editor"], [accountB, "owner"]].sort());
    const switched = await call(getMe as Handler, "t-stranger", { headers: { "X-Account-Id": accountA } });
    expect(switched.body).toMatchObject({ accountId: accountA, role: "editor", accountName: "Cocina Sylmar" });
    expect(switched.body.permissions.canManageBilling).toBe(false);
  });

  it("rejects an X-Account-Id the user isn't a member of (and malformed ones) with 403", async () => {
    const own = await call(getMe as Handler, "t-stranger");
    const other = await call(getMe as Handler, "t-stranger", { headers: { "X-Account-Id": accountA } });
    expect(other.status).toBe(403);
    expect(other.body.code).toBe("account_forbidden");
    const bad = await call(getMe as Handler, "t-stranger", { headers: { "X-Account-Id": "not-a-uuid" } });
    expect(bad.status).toBe(403);
    const ownHeader = await call(getMe as Handler, "t-stranger", { headers: { "X-Account-Id": own.body.accountId } });
    expect(ownHeader.status).toBe(200);
  });

  it("before migration 0044 (no account_members table) keeps the old behaviour with role owner", async () => {
    store.missingColumns.add("account_members");
    const me = await call(getMe as Handler, "t-owner");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ accountId: accountA, role: "owner", accounts: [{ id: accountA, name: "Cocina Sylmar", role: "owner", isCurrent: true }] });
    const req = new Request("https://pekkotv.com/api/me", { headers: { Authorization: "Bearer t-owner", "X-Account-Id": "99999999-9999-4999-8999-999999999999" } });
    const denied = await requireAdmin(req);
    expect(denied instanceof Response && denied.status).toBe(403);
    const team = await call(getTeam as Handler, "t-owner");
    expect(team.status).toBe(503);
    expect(team.body.code).toBe("team_unavailable");
  });

  it("still requires a session", async () => {
    expect((await call(getMe as Handler, null)).status).toBe(401);
    expect((await call(getMe as Handler, "nope")).status).toBe(401);
  });
});

describe("route guards", () => {
  it("presenter: remote, me, entitlements and reads work; writes, settings, analytics and billing are refused", async () => {
    expect((await call(listRemote as Handler, "t-presenter")).status).toBe(200);
    expect((await call(getMe as Handler, "t-presenter")).status).toBe(200);
    expect((await call(entitlements as Handler, "t-presenter")).status).not.toBe(403); // fake db has no billing schema (503), but never a role refusal
    expect((await call(listPlaylists as Handler, "t-presenter")).status).toBe(200);
    const write = await call(createPlaylist as Handler, "t-presenter", { body: { name: "Lunch" } });
    expect(write.status).toBe(403);
    expect(write.body).toEqual({ error: "Your team role doesn't allow this.", code: "role_forbidden" });
    expect((await call(patchMe as Handler, "t-presenter", { method: "PATCH", body: { accountName: "Hacked" } })).status).toBe(403);
    expect((await call(analyticsSummary as Handler, "t-presenter")).status).toBe(403);
    const billing = await call(portal as Handler, "t-presenter", { body: {} });
    expect(billing).toEqual({ status: 403, body: { error: "Only the account owner can manage billing.", code: "not_owner" } });
  });

  it("editor: content writes yes, business settings and billing no", async () => {
    expect((await call(createPlaylist as Handler, "t-editor", { body: { name: "Lunch" } })).status).not.toBe(403);
    expect((await call(analyticsSummary as Handler, "t-editor")).status).not.toBe(403);
    expect((await call(patchMe as Handler, "t-editor", { method: "PATCH", body: { accountName: "Nope" } })).status).toBe(403);
    expect((await call(portal as Handler, "t-editor", { body: {} })).body.code).toBe("not_owner");
  });

  it("admin: business settings yes, billing no", async () => {
    const renamed = await call(patchMe as Handler, "t-admin", { method: "PATCH", body: { accountName: "Cocina Sylmar 2" } });
    expect(renamed.status).toBe(200);
    expect(store.accounts.find((a) => a.id === accountA)!.name).toBe("Cocina Sylmar 2");
    expect((await call(portal as Handler, "t-admin", { body: {} })).body.code).toBe("not_owner");
  });

  it("role errors are localized for Spanish callers", async () => {
    const res = await call(createPlaylist as Handler, "t-presenter", { body: { name: "x" }, headers: { "Accept-Language": "es-MX" } });
    expect(res.body).toEqual({ error: "Su rol en el equipo no permite esta acción.", code: "role_forbidden" });
  });

  it("every authenticated app/api route applies a team role guard", () => {
    // Staff-only and developer routes are out of scope; the device routes are byte-pinned (push-hardening) and open to every role.
    const exempt = [/^app\/api\/developer\//, /^app\/api\/admin\/overview\//, /^app\/api\/devices\//];
    const files = globSync("app/api/**/route.ts").map((f) => f.replace(/\\/g, "/")).sort();
    const missing = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      if (!src.includes("requireAdmin(")) return false;
      if (exempt.some((re) => re.test(f))) return false;
      return !src.includes("requireRole(admin") && !src.includes('admin.role !== "owner"');
    });
    expect(missing).toEqual([]);
  });
});

describe("invite lifecycle", () => {
  async function invite(token: string, email: string, role: string) {
    return call(createInvite as Handler, token, { body: { email, role } });
  }
  const rawFrom = (url: string) => url.slice(url.lastIndexOf("/") + 1);

  it("create -> preview -> accept, storing only the token hash", async () => {
    const created = await invite("t-owner", "  new.person@example.com ", "editor");
    expect(created.status).toBe(201);
    expect(created.body.emailSent).toBe(false); // no email provider in tests
    expect(created.body.inviteUrl).toMatch(/^https:\/\/pekkotv\.com\/invite\/[A-Za-z0-9_-]{43}$/);
    expect(created.body.invite).toMatchObject({ email: "new.person@example.com", role: "editor", expired: false });
    const raw = rawFrom(created.body.inviteUrl);
    const row = store.account_invites[0];
    expect(row.token_hash).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(JSON.stringify(store.account_invites)).not.toContain(raw);
    expect(Date.parse(String(row.expires_at)) - Date.now()).toBeGreaterThan(INVITE_TTL_MS - 60_000);

    const preview = await call(previewInvite as Handler, null, { url: `https://pekkotv.com/api/team/invites/preview?token=${raw}` });
    expect(preview).toEqual({ status: 200, body: { valid: true, expired: false, accountName: "Cocina Sylmar", role: "editor", emailHint: "n***@example.com" } });

    const wrong = await call(acceptInvite as Handler, "t-stranger", { body: { token: raw } });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("team_invite_email_mismatch");

    const accountsBefore = store.accounts.length;
    const accepted = await call(acceptInvite as Handler, "t-new", { body: { token: raw } });
    expect(accepted).toEqual({ status: 200, body: { accountId: accountA, accountName: "Cocina Sylmar", role: "editor", alreadyMember: false } });
    expect(store.accounts.length).toBe(accountsBefore); // no empty business for the new teammate
    expect(store.account_members).toContainEqual(expect.objectContaining({ account_id: accountA, user_id: NEWBIE, role: "editor", invited_by: OWNER }));
    expect(store.account_invites[0].accepted_at).toBeTruthy();

    const again = await call(acceptInvite as Handler, "t-new", { body: { token: raw } });
    expect(again.body).toEqual({ accountId: accountA, accountName: "Cocina Sylmar", role: "editor", alreadyMember: true }); // re-opening the link: already on the team
    const used = await call(previewInvite as Handler, null, { url: `https://pekkotv.com/api/team/invites/preview?token=${raw}` });
    expect(used.body).toEqual({ valid: false, expired: false, accountName: null, role: null, emailHint: null });

    const me = await call(getMe as Handler, "t-new");
    expect(me.body).toMatchObject({ accountId: accountA, role: "editor" });
    expect(store.accounts.length).toBe(accountsBefore);
  });

  it("refuses duplicates, existing members, bad input and roles the actor can't give", async () => {
    expect((await invite("t-owner", "new.person@example.com", "editor")).status).toBe(201);
    const dup = await invite("t-owner", "NEW.PERSON@example.com", "presenter");
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("team_invite_pending");
    expect((await invite("t-owner", "editor@cafe.test", "presenter")).body.code).toBe("team_already_member");
    expect((await invite("t-owner", "not-an-email", "editor")).body.code).toBe("team_email_invalid");
    expect((await invite("t-owner", "x@y.test", "owner")).body.code).toBe("team_role_invalid");
    const adminToAdmin = await invite("t-admin", "x@y.test", "admin");
    expect(adminToAdmin.status).toBe(403);
    expect(adminToAdmin.body.code).toBe("team_role_not_allowed");
    expect((await invite("t-admin", "x@y.test", "presenter")).status).toBe(201);
    expect((await invite("t-editor", "z@y.test", "presenter")).body.code).toBe("role_forbidden");
    expect((await invite("t-presenter", "z@y.test", "presenter")).status).toBe(403);
  });

  it("resend rotates the token and extends expiry; revoke kills the link", async () => {
    const created = await invite("t-owner", "new.person@example.com", "presenter");
    const oldRaw = rawFrom(created.body.inviteUrl);
    const id = created.body.invite.id;
    store.account_invites[0].expires_at = new Date(Date.now() + 3_600_000).toISOString();
    const resent = await call(resendInvite as Handler, "t-owner", { method: "POST", params: { id } });
    expect(resent.status).toBe(200);
    const newRaw = rawFrom(resent.body.inviteUrl);
    expect(newRaw).not.toBe(oldRaw);
    expect(Date.parse(resent.body.invite.expiresAt) - Date.now()).toBeGreaterThan(INVITE_TTL_MS - 60_000);
    const old = await call(previewInvite as Handler, null, { url: `https://pekkotv.com/api/team/invites/preview?token=${oldRaw}` });
    expect(old.body.valid).toBe(false);
    const fresh = await call(previewInvite as Handler, null, { url: `https://pekkotv.com/api/team/invites/preview?token=${newRaw}` });
    expect(fresh.body.valid).toBe(true);

    expect((await call(revokeInvite as Handler, "t-editor", { method: "DELETE", params: { id } })).status).toBe(403);
    expect((await call(revokeInvite as Handler, "t-owner", { method: "DELETE", params: { id } })).body).toEqual({ ok: true });
    const revoked = await call(previewInvite as Handler, null, { url: `https://pekkotv.com/api/team/invites/preview?token=${newRaw}` });
    expect(revoked.body.valid).toBe(false);
    const accept = await call(acceptInvite as Handler, "t-new", { body: { token: newRaw } });
    expect(accept.status).toBe(404);
    expect(accept.body.code).toBe("team_invite_invalid");
    expect((await call(revokeInvite as Handler, "t-owner", { method: "DELETE", params: { id } })).status).toBe(404);
    // Revoked invites free the email for a new invite.
    expect((await invite("t-owner", "new.person@example.com", "presenter")).status).toBe(201);
  });

  it("admin can't resend or revoke an admin invite", async () => {
    const created = await invite("t-owner", "boss@y.test", "admin");
    const id = created.body.invite.id;
    expect((await call(resendInvite as Handler, "t-admin", { method: "POST", params: { id } })).body.code).toBe("role_forbidden");
    expect((await call(revokeInvite as Handler, "t-admin", { method: "DELETE", params: { id } })).body.code).toBe("role_forbidden");
  });

  it("expired invites: preview says expired, accept is 410, and a new invite replaces it", async () => {
    const created = await invite("t-owner", "new.person@example.com", "editor");
    const raw = rawFrom(created.body.inviteUrl);
    store.account_invites[0].expires_at = new Date(Date.now() - 1000).toISOString();
    const preview = await call(previewInvite as Handler, null, { url: `https://pekkotv.com/api/team/invites/preview?token=${raw}` });
    expect(preview.body).toMatchObject({ valid: false, expired: true, role: "editor" });
    const accept = await call(acceptInvite as Handler, "t-new", { body: { token: raw } });
    expect(accept.status).toBe(410);
    expect(accept.body.code).toBe("team_invite_expired");
    const team = await call(getTeam as Handler, "t-owner");
    expect(team.body.invites).toEqual([expect.objectContaining({ email: "new.person@example.com", expired: true })]);
    expect((await invite("t-owner", "new.person@example.com", "editor")).status).toBe(201);
    expect(store.account_invites[0].revoked_at).toBeTruthy();
  });

  it("preview and accept never leak anything for unknown tokens; accept needs a session", async () => {
    const preview = await call(previewInvite as Handler, null, { url: "https://pekkotv.com/api/team/invites/preview?token=nope" });
    expect(preview.body).toEqual({ valid: false, expired: false, accountName: null, role: null, emailHint: null });
    expect((await call(acceptInvite as Handler, null, { body: { token: "nope" } })).status).toBe(401);
    expect((await call(acceptInvite as Handler, "t-new", { body: { token: "nope" } })).status).toBe(404);
  });

  it("sends the invite email in the business language when Resend is configured", async () => {
    process.env.EMAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "re_test";
    process.env.ALERT_EMAIL_FROM = "Pekko <alerts@pekkotv.com>";
    store.accounts.find((a) => a.id === accountA)!.locale = "es";
    const sent: Body[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }));
    const created = await invite("t-owner", "new.person@example.com", "presenter");
    expect(created.body.emailSent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["new.person@example.com"]);
    expect(sent[0].subject).toBe("Lo invitaron a Cocina Sylmar en Pekko");
    expect(sent[0].text).toContain(created.body.inviteUrl);
    expect(sent[0].text).toContain("Presentador");
    expect(sent[0].text).toContain("7 días");
  });
});

describe("team members", () => {
  it("GET /api/team: everyone sees members; only owner/admin see invites", async () => {
    await call(createInvite as Handler, "t-owner", { body: { email: "x@y.test", role: "editor" } });
    const owner = await call(getTeam as Handler, "t-owner");
    expect(owner.status).toBe(200);
    expect(owner.body.role).toBe("owner");
    expect(owner.body.canManageTeam).toBe(true);
    expect(owner.body.assignableRoles).toEqual(["admin", "editor", "presenter"]);
    expect(owner.body.members.map((m: Body) => [m.email, m.role, m.isSelf])).toEqual([
      ["owner@cafe.test", "owner", true], ["admin@cafe.test", "admin", false], ["editor@cafe.test", "editor", false], ["presenter@cafe.test", "presenter", false],
    ]);
    expect(owner.body.invites).toHaveLength(1);
    expect(Object.keys(owner.body.invites[0]).sort()).toEqual(["createdAt", "email", "expired", "expiresAt", "id", "role"]);
    const presenter = await call(getTeam as Handler, "t-presenter");
    expect(presenter.body).toMatchObject({ role: "presenter", canManageTeam: false, assignableRoles: [], invites: [] });
    expect(presenter.body.members).toHaveLength(4);
  });

  it("role changes respect the hierarchy", async () => {
    const ok = await call(patchMember as Handler, "t-admin", { method: "PATCH", params: { userId: EDITOR }, body: { role: "presenter" } });
    expect(ok).toEqual({ status: 200, body: { userId: EDITOR, role: "presenter" } });
    expect((await call(patchMember as Handler, "t-admin", { method: "PATCH", params: { userId: EDITOR }, body: { role: "admin" } })).body.code).toBe("team_role_not_allowed");
    expect((await call(patchMember as Handler, "t-owner", { method: "PATCH", params: { userId: ADMIN }, body: { role: "editor" } })).status).toBe(200);
    member(STRANGER, "admin");
    expect((await call(patchMember as Handler, "t-admin", { method: "PATCH", params: { userId: STRANGER }, body: { role: "editor" } })).status).toBe(403); // t-admin is now an editor
    expect((await call(patchMember as Handler, "t-owner", { method: "PATCH", params: { userId: STRANGER }, body: { role: "owner" } })).body.code).toBe("team_role_not_allowed");
    expect((await call(patchMember as Handler, "t-owner", { method: "PATCH", params: { userId: OWNER }, body: { role: "admin" } })).body.code).toBe("team_self_role");
    expect((await call(patchMember as Handler, "t-owner", { method: "PATCH", params: { userId: STRANGER }, body: { role: "boss" } })).status).toBe(400);
    expect((await call(patchMember as Handler, "t-owner", { method: "PATCH", params: { userId: NEWBIE }, body: { role: "editor" } })).status).toBe(404);
  });

  it("the sole owner can't be demoted or removed by anyone, including themselves", async () => {
    const demote = await call(patchMember as Handler, "t-admin", { method: "PATCH", params: { userId: OWNER }, body: { role: "editor" } });
    expect(demote.status).toBe(403);
    expect(demote.body.code).toBe("team_owner_protected");
    expect((await call(removeMember as Handler, "t-admin", { method: "DELETE", params: { userId: OWNER } })).body.code).toBe("team_owner_protected");
    expect((await call(removeMember as Handler, "t-owner", { method: "DELETE", params: { userId: OWNER } })).body.code).toBe("team_owner_protected");
    expect(store.account_members).toContainEqual(expect.objectContaining({ user_id: OWNER, role: "owner" }));
  });

  it("removal cuts access at once; non-owners may leave; editors can't remove others", async () => {
    expect((await call(removeMember as Handler, "t-editor", { method: "DELETE", params: { userId: PRESENTER } })).body.code).toBe("role_forbidden");
    expect((await call(removeMember as Handler, "t-admin", { method: "DELETE", params: { userId: EDITOR } })).body).toEqual({ ok: true });
    const after = await call(getMe as Handler, "t-editor", { headers: { "X-Account-Id": accountA } });
    expect(after.status).toBe(403);
    expect((await call(removeMember as Handler, "t-presenter", { method: "DELETE", params: { userId: PRESENTER } })).body).toEqual({ ok: true });
    expect(store.account_members.some((m) => m.user_id === PRESENTER)).toBe(false);
    member(STRANGER, "admin");
    expect((await call(removeMember as Handler, "t-admin", { method: "DELETE", params: { userId: STRANGER } })).body.code).toBe("role_forbidden");
    expect((await call(removeMember as Handler, "t-owner", { method: "DELETE", params: { userId: STRANGER } })).body).toEqual({ ok: true });
  });
});
