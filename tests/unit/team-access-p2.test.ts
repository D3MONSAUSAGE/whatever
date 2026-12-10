import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb } from "@/lib/server/supabase";
import { createFakeDb, type Store } from "../api/fake-db";
import type { TeamRole } from "@/lib/team-roles";
import { permissionsForRole } from "@/lib/team-roles";
import { requireAdmin } from "@/lib/server/auth";
import { sortAccountChoices } from "@/lib/server/team";
import { GET as getMe } from "@/app/api/me/route";
import { POST as createInvite } from "@/app/api/team/invites/route";
import { POST as acceptInvite } from "@/app/api/team/invites/accept/route";
import { GET as getTeam } from "@/app/api/team/route";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";
import {
  ACTIVE_ACCOUNT_KEY,
  canSeeAnalytics,
  canSeeBilling,
  clearActiveAccount,
  getActiveAccount,
  pathAfterSwitch,
  setActiveAccount,
  showBusinessSwitcher,
  showRoleBadge,
  syncActiveAccountUser,
  workspaceFromMe,
  workspaceHeaders,
} from "@/lib/workspace";
import { canEditMember, canInvite, canLeave, roleOptions, sortMembers } from "@/lib/team-ui";
import { invitePreviewState, inviteNextPath, normalizeHint } from "@/lib/invite-page";
import { isInvitePath, safeDashboardNext } from "@/lib/safe-next";
import { safeAuthNext } from "@/lib/auth-confirm";
import { activeAccountTab, visibleAccountTabs } from "@/lib/account-nav";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any;
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const OWNER = "11111111-1111-4111-8111-111111111111";
const EDITOR = "33333333-3333-4333-8333-333333333333";
const NEWBIE = "55555555-5555-4555-8555-555555555555";
const STRANGER = "66666666-6666-4666-8666-666666666666";
const UNCONFIRMED = "77777777-7777-4777-8777-777777777777";

let store: Store;
let accountA: string;

async function call(handler: Handler, token: string | null, init: { method?: string; body?: unknown; url?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  const req = new Request(init.url ?? "https://pekkotv.com/api/x", {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const res = await handler(req, { params: Promise.resolve({}) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Body };
}

function member(userId: string, role: TeamRole, accountId = accountA) {
  store.account_members.push({ account_id: accountId, user_id: userId, role, invited_by: OWNER, created_at: new Date().toISOString() });
}
const rawFrom = (url: string) => url.slice(url.lastIndexOf("/") + 1);
async function invite(email: string, role = "editor") {
  const res = await call(createInvite as Handler, "t-owner", { body: { email, role } });
  expect(res.status).toBe(201);
  return { id: res.body.invite.id as string, raw: rawFrom(res.body.inviteUrl) };
}

beforeEach(async () => {
  delete process.env.EMAIL_PROVIDER;
  const fake = createFakeDb();
  store = fake.store;
  setTestDb(fake.client);
  fake.addUser("t-owner", OWNER, "owner@cafe.test");
  fake.addUser("t-editor", EDITOR, "editor@cafe.test");
  fake.addUser("t-new", NEWBIE, "New.Person@Example.com");
  fake.addUser("t-stranger", STRANGER, "stranger@else.test");
  fake.addUser("t-unconfirmed", UNCONFIRMED, "pending@cafe.test", { confirmed: false });
  const me = await call(getMe as Handler, "t-owner");
  accountA = me.body.accountId;
  store.accounts.find((a) => a.id === accountA)!.name = "Cocina Sylmar";
  member(EDITOR, "editor");
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => setTestDb(null));

describe("PAN-48 P2: invited user's default business (Gother §2)", () => {
  it("signed in before accepting: the empty owned shell yields to the team after accepting (no X-Account-Id, like mobile +46)", async () => {
    const early = await call(getMe as Handler, "t-new");
    const shell = early.body.accountId as string;
    expect(shell).not.toBe(accountA);
    expect(early.body.role).toBe("owner"); // ensure_account made an empty business
    const { raw } = await invite("new.person@example.com");
    const accepted = await call(acceptInvite as Handler, "t-new", { body: { token: raw } });
    expect(accepted.body).toMatchObject({ accountId: accountA, role: "editor", alreadyMember: false });

    const after = await call(getMe as Handler, "t-new");
    expect(after.body).toMatchObject({ accountId: accountA, role: "editor", accountName: "Cocina Sylmar" });
    expect(after.body.permissions).toEqual(permissionsForRole("editor"));
    expect(after.body.accounts).toEqual([
      { id: accountA, name: "Cocina Sylmar", role: "editor", isCurrent: true },
      { id: shell, name: expect.any(String), role: "owner", isCurrent: false },
    ]);
    // The shell is still reachable with X-Account-Id.
    const own = await call(getMe as Handler, "t-new", { headers: { "X-Account-Id": shell } });
    expect(own.body).toMatchObject({ accountId: shell, role: "owner" });
    expect(own.body.accounts[0]).toMatchObject({ id: shell, isCurrent: true });
  });

  it.each([
    ["displays", { name: "Front TV" }],
    ["menus", { name: "Lunch" }],
    ["media", { file_name: "a.jpg" }],
    ["playlists", { name: "Mornings" }],
    ["schedules", { name: "Weekdays" }],
    ["promos", { name: "2x1" }],
    ["screen_groups", { name: "Bar" }],
  ] as const)("an owned business with %s keeps winning (real owners unchanged)", async (table, extra) => {
    const own = (await call(getMe as Handler, "t-stranger")).body.accountId as string;
    (store[table] as Record<string, unknown>[]).push({ id: crypto.randomUUID(), account_id: own, ...extra });
    member(STRANGER, "admin");
    const me = await call(getMe as Handler, "t-stranger");
    expect(me.body).toMatchObject({ accountId: own, role: "owner" });
    expect(me.body.accounts.map((a: Body) => [a.id, a.isCurrent])).toEqual([[own, true], [accountA, false]]);
  });

  it.each([
    ["stripe_subscription_id", "sub_123"],
    ["stripe_customer_id", "cus_123"],
    ["subscription_status", "active"],
  ])("an owned business that was ever billed (%s) keeps winning", async (column, value) => {
    const own = (await call(getMe as Handler, "t-stranger")).body.accountId as string;
    store.accounts.find((a) => a.id === own)![column] = value;
    member(STRANGER, "presenter");
    expect((await call(getMe as Handler, "t-stranger")).body).toMatchObject({ accountId: own, role: "owner" });
  });

  it("an owner with no other membership never pays for the extra lookups and is unchanged", async () => {
    const before = await call(getMe as Handler, "t-owner");
    expect(before.body).toMatchObject({ accountId: accountA, role: "owner", accounts: [{ id: accountA, isCurrent: true }] });
  });

  it("a database error while checking the shell keeps the owned business (conservative)", async () => {
    const own = (await call(getMe as Handler, "t-stranger")).body.accountId as string;
    member(STRANGER, "editor");
    store.missingColumns.add("stripe_customer_id");
    const req = new Request("https://pekkotv.com/api/me", { headers: { Authorization: "Bearer t-stranger" } });
    const admin = await requireAdmin(req);
    expect(admin instanceof Response ? null : admin.accountId).toBe(own);
  });

  it("sortAccountChoices: current, then owned, then membership order", () => {
    const list = [
      { id: "a", name: "A", role: "editor" as const, isCurrent: false },
      { id: "b", name: "B", role: "owner" as const, isCurrent: false },
      { id: "c", name: "C", role: "presenter" as const, isCurrent: true },
      { id: "d", name: "D", role: "admin" as const, isCurrent: false },
    ];
    expect(sortAccountChoices(list).map((a) => a.id)).toEqual(["c", "b", "a", "d"]);
  });
});

describe("PAN-48 P2: GET /api/me pendingInvites", () => {
  it("lists open invites for the signed-in email (case-insensitive) with display fields only — never a token", async () => {
    const { id, raw } = await invite("NEW.person@example.com", "presenter");
    const me = await call(getMe as Handler, "t-new");
    expect(me.body.pendingInvites).toEqual([{ id, accountId: accountA, accountName: "Cocina Sylmar", role: "presenter", expiresAt: expect.any(String) }]);
    expect(Object.keys(me.body.pendingInvites[0]).sort()).toEqual(["accountId", "accountName", "expiresAt", "id", "role"]);
    const text = JSON.stringify(me.body);
    expect(text).not.toContain(raw);
    expect(text).not.toContain(String(store.account_invites[0].token_hash));
    expect(text).not.toMatch(/token/i);
    // Other users never see it.
    expect((await call(getMe as Handler, "t-stranger")).body.pendingInvites).toEqual([]);
    expect((await call(getMe as Handler, "t-owner")).body.pendingInvites).toEqual([]);
  });

  it("skips expired, revoked and accepted invites, and businesses the user already belongs to", async () => {
    await invite("new.person@example.com");
    store.account_invites[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await call(getMe as Handler, "t-new")).body.pendingInvites).toEqual([]);
    store.account_invites[0].expires_at = new Date(Date.now() + 86_400_000).toISOString();
    store.account_invites[0].revoked_at = new Date().toISOString();
    expect((await call(getMe as Handler, "t-new")).body.pendingInvites).toEqual([]);
    store.account_invites[0].revoked_at = null;
    member(NEWBIE, "presenter");
    expect((await call(getMe as Handler, "t-new")).body.pendingInvites).toEqual([]);
  });

  it("is empty for an unconfirmed email and before migration 0044 (never fails /api/me)", async () => {
    await invite("pending@cafe.test");
    expect((await call(getMe as Handler, "t-unconfirmed")).body.pendingInvites).toEqual([]);
    await invite("new.person@example.com");
    store.missingColumns.add("account_invites");
    const me = await call(getMe as Handler, "t-new");
    expect(me.status).toBe(200);
    expect(me.body.pendingInvites).toEqual([]);
  });
});

describe("PAN-48 P2: POST /api/team/invites/accept { inviteId } and alreadyMember", () => {
  it("one-click accept by inviteId joins the team; the banner entry disappears", async () => {
    const { id } = await invite("new.person@example.com", "editor");
    const res = await call(acceptInvite as Handler, "t-new", { body: { inviteId: id } });
    expect(res).toEqual({ status: 200, body: { accountId: accountA, accountName: "Cocina Sylmar", role: "editor", alreadyMember: false } });
    expect(store.account_members).toContainEqual(expect.objectContaining({ account_id: accountA, user_id: NEWBIE, role: "editor" }));
    expect((await call(getMe as Handler, "t-new")).body.pendingInvites).toEqual([]);
    // Again: harmless, reports the existing membership.
    expect((await call(acceptInvite as Handler, "t-new", { body: { inviteId: id } })).body).toMatchObject({ accountId: accountA, alreadyMember: true });
  });

  it("someone else's inviteId looks like an unknown invite; bad ids too", async () => {
    const { id } = await invite("new.person@example.com");
    const other = await call(acceptInvite as Handler, "t-stranger", { body: { inviteId: id } });
    expect(other.status).toBe(404);
    expect(other.body.code).toBe("team_invite_invalid");
    expect((await call(acceptInvite as Handler, "t-new", { body: { inviteId: "nope" } })).status).toBe(404);
    expect((await call(acceptInvite as Handler, "t-new", { body: { inviteId: crypto.randomUUID() } })).status).toBe(404);
    expect((await call(acceptInvite as Handler, "t-new", { body: {} })).status).toBe(404);
    expect((await call(acceptInvite as Handler, null, { body: { inviteId: id } })).status).toBe(401);
    // A failed accept never creates an empty business for the caller (errors use Accept-Language, not requireAdmin).
    expect(store.account_members.filter((m) => m.user_id === STRANGER || m.user_id === NEWBIE)).toEqual([]);
    expect(store.accounts.length).toBe(1);
  });

  it("by inviteId needs a confirmed email (403 team_email_unconfirmed, EN/ES); expired is 410", async () => {
    const { id } = await invite("pending@cafe.test");
    const res = await call(acceptInvite as Handler, "t-unconfirmed", { body: { inviteId: id } });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Confirm your email address first, then accept the invite.", code: "team_email_unconfirmed" });
    const esRes = await call(acceptInvite as Handler, "t-unconfirmed", { body: { inviteId: id }, headers: { "Accept-Language": "es" } });
    expect(esRes.body.error).toBe(es["apiError.team_email_unconfirmed"]);
    const { id: id2 } = await invite("new.person@example.com");
    store.account_invites.find((i) => i.id === id2)!.expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await call(acceptInvite as Handler, "t-new", { body: { inviteId: id2 } })).body.code).toBe("team_invite_expired");
  });

  it("an invite consumed by an existing member reports alreadyMember: true and keeps their role (team.ts L317)", async () => {
    // Created directly: the API refuses to invite someone already on the team (409), but an invite can predate the join.
    store.account_invites.push({
      id: crypto.randomUUID(), account_id: accountA, email: "editor@cafe.test", role: "admin", token_hash: "x".repeat(64),
      invited_by: OWNER, expires_at: new Date(Date.now() + 86_400_000).toISOString(), accepted_at: null, revoked_at: null, created_at: new Date().toISOString(),
    });
    const id = String(store.account_invites.at(-1)!.id);
    const res = await call(acceptInvite as Handler, "t-editor", { body: { inviteId: id } });
    expect(res.body).toEqual({ accountId: accountA, accountName: "Cocina Sylmar", role: "editor", alreadyMember: true });
    expect(store.account_invites.at(-1)!.accepted_at).toBeTruthy();
    expect(store.account_members.filter((m) => m.user_id === EDITOR)).toEqual([expect.objectContaining({ role: "editor" })]);
  });

  it("GET /api/team members carry an additive display name field", async () => {
    const team = await call(getTeam as Handler, "t-owner");
    expect(team.body.members.every((m: Body) => typeof m.name === "string")).toBe(true);
  });
});

describe("PAN-48 P2: web workspace helpers", () => {
  function stubStorage() {
    const data = new Map<string, string>();
    const events: string[] = [];
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) },
      dispatchEvent: (e: Event) => { events.push(e.type); return true; },
    });
    return { data, events };
  }
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it("stores the business per user, sends it as X-Account-Id, and drops it for another user or on sign-out", () => {
    const { data, events } = stubStorage();
    expect(workspaceHeaders()).toEqual({});
    setActiveAccount("user-1", A);
    expect(getActiveAccount("user-1")).toBe(A);
    expect(getActiveAccount("user-2")).toBeNull();
    expect(workspaceHeaders()).toEqual({ "X-Account-Id": A });
    setActiveAccount("user-1", "not-a-uuid");
    expect(getActiveAccount("user-1")).toBe(A);
    syncActiveAccountUser("user-2");
    expect(data.has(ACTIVE_ACCOUNT_KEY)).toBe(false);
    setActiveAccount("user-1", A);
    clearActiveAccount({ notify: true });
    expect(getActiveAccount("user-1")).toBeNull();
    expect(events).toEqual(["pekko:workspace-changed"]);
    data.set(ACTIVE_ACCOUNT_KEY, "{broken");
    expect(getActiveAccount("user-1")).toBeNull();
  });

  it("workspaceFromMe: an older server (no PAN-48 fields) means owner; switcher, badge, analytics and billing rules", () => {
    const legacy = workspaceFromMe({ email: "o@x.test", accountName: "Cafe" });
    expect(legacy).toMatchObject({ role: "owner", accounts: [], pendingInvites: [], accountId: null });
    expect(legacy.permissions).toEqual(permissionsForRole("owner"));
    expect(showBusinessSwitcher(legacy)).toBe(false);
    expect(showRoleBadge(legacy)).toBe(false);
    const presenter = workspaceFromMe({
      email: "p@x.test", accountName: "Cafe", accountId: A, role: "presenter", permissions: permissionsForRole("presenter"),
      accounts: [{ id: A, name: "Cafe", role: "presenter" }, { id: "b", name: "Mine", role: "owner" }],
    });
    expect(presenter.accounts[0].isCurrent).toBe(true);
    expect(showBusinessSwitcher(presenter)).toBe(true);
    expect(showRoleBadge(presenter)).toBe(true);
    expect(canSeeAnalytics(presenter)).toBe(false);
    expect(canSeeBilling(presenter)).toBe(false);
    expect(canSeeAnalytics(workspaceFromMe({ email: "", accountName: "", role: "editor" }))).toBe(true);
    expect(canSeeBilling(workspaceFromMe({ email: "", accountName: "", role: "admin" }))).toBe(false);
  });

  it("after switching, record pages go back to the dashboard", () => {
    expect(pathAfterSwitch("/dashboard/screens?x=1")).toBe("/dashboard/screens");
    expect(pathAfterSwitch("/dashboard/playlists/123")).toBe("/dashboard");
    expect(pathAfterSwitch("/dashboard/media/presentations/9")).toBe("/dashboard");
    expect(pathAfterSwitch("/invite/abc")).toBe("/dashboard");
  });

  it("Team controls: owner sets admin/editor/presenter, admin sets editor/presenter, nobody edits themselves or the owner", () => {
    expect(roleOptions("owner")).toEqual(["admin", "editor", "presenter"]);
    expect(roleOptions("admin")).toEqual(["editor", "presenter"]);
    expect(roleOptions("editor")).toEqual([]);
    expect(canInvite("owner") && canInvite("admin")).toBe(true);
    expect(canInvite("editor") || canInvite("presenter")).toBe(false);
    expect(canEditMember("owner", { role: "admin", isSelf: false })).toBe(true);
    expect(canEditMember("admin", { role: "admin", isSelf: false })).toBe(false);
    expect(canEditMember("admin", { role: "presenter", isSelf: false })).toBe(true);
    expect(canEditMember("owner", { role: "owner", isSelf: true })).toBe(false);
    expect(canEditMember("editor", { role: "presenter", isSelf: false })).toBe(false);
    expect(canLeave({ role: "editor", isSelf: true })).toBe(true);
    expect(canLeave({ role: "owner", isSelf: true })).toBe(false);
    expect(canLeave({ role: "editor", isSelf: false })).toBe(false);
    const sorted = sortMembers([
      { role: "presenter" as const, createdAt: "2026-01-01" }, { role: "owner" as const, createdAt: "2026-02-01" },
      { role: "editor" as const, createdAt: "2026-01-02" }, { role: "admin" as const, createdAt: "2026-03-01" },
    ]);
    expect(sorted.map((m) => m.role)).toEqual(["owner", "admin", "editor", "presenter"]);
  });

  it("Account tabs: Team for everyone, Billing only for the owner", () => {
    expect(visibleAccountTabs(true).map((t) => t.id)).toEqual(["overview", "settings", "team", "brand", "billing"]);
    expect(visibleAccountTabs(false).map((t) => t.id)).toEqual(["overview", "settings", "team", "brand"]);
    expect(activeAccountTab("/dashboard/settings/team")).toBe("team");
    expect(activeAccountTab("/dashboard/settings")).toBe("settings");
  });
});

describe("PAN-48 P2: /invite/[token] page", () => {
  const token = "Abc_def-1234567890123456789012345678901234567";
  const valid = { valid: true, expired: false, accountName: "Cocina", role: "editor" as const, emailHint: "n***@example.com" };
  it("states: loading, invalid, expired, signed out, ready, mismatch", () => {
    expect(invitePreviewState(null, null)).toBe("loading");
    expect(invitePreviewState(valid, undefined)).toBe("loading");
    expect(invitePreviewState({ ...valid, valid: false, accountName: null, role: null, emailHint: null }, null)).toBe("invalid");
    expect(invitePreviewState({ ...valid, valid: false, expired: true }, null)).toBe("expired");
    expect(invitePreviewState(valid, null)).toBe("signedOut");
    expect(invitePreviewState(valid, { email: "New@Example.com" })).toBe("ready");
    expect(invitePreviewState(valid, { email: "other@example.com" })).toBe("mismatch");
    expect(normalizeHint("x@y.z", "***")).toBe(true);
  });

  it("sign-in, sign-up and email confirmation come back to the invite (and nowhere else)", () => {
    const next = inviteNextPath(token);
    expect(isInvitePath(next)).toBe(true);
    expect(safeDashboardNext(next)).toBe(next);
    expect(safeAuthNext(next)).toBe(next);
    expect(safeAuthNext(`https://pekkotv.com${next}`)).toBe(next);
    for (const bad of ["/invite/", "/invite/short", `/invite/${token}/x`, `/invite/${token}?next=//evil`, "//evil.example/invite/abc", "/invite/../dashboard"]) {
      expect(safeDashboardNext(bad), bad).toBe("/dashboard");
      expect(safeAuthNext(bad), bad).toBeNull();
    }
    const signup = readFileSync("app/signup/page.tsx", "utf8");
    expect(signup).toContain("safeDashboardNext");
    const page = readFileSync("app/invite/[token]/page.tsx", "utf8");
    expect(page).toContain("/api/team/invites/preview?token=");
    expect(page).toContain('"team_invite_email_mismatch"');
    expect(page).toContain("setActiveAccount(");
    expect(page).toContain("/login?mode=up&next=");
    expect(readFileSync("app/invite/[token]/layout.tsx", "utf8")).toContain('referrer: "no-referrer"');
  });
});

describe("PAN-48 P2: dashboard wiring", () => {
  it("api() sends X-Account-Id, clears it on 403 account_forbidden and retries reads only", () => {
    const src = readFileSync("lib/api.ts", "utf8");
    expect(src).toContain("headers.set(ACCOUNT_HEADER_NAME, active)");
    expect(src).toContain('body.code === "account_forbidden"');
    expect(src).toContain("clearActiveAccount({ notify: true })");
    expect(src).toMatch(/method === "GET" \|\| method === "HEAD"/);
  });

  it("the shell clears the business on sign-out and when the user changes; billing, analytics and edits follow the role", () => {
    const shell = readFileSync("components/shell.tsx", "utf8");
    expect(shell).toContain("clearActiveAccount();");
    expect(shell).toContain("syncActiveAccountUser(");
    expect(shell).toContain("<WorkspaceProvider");
    expect(shell).toContain("<PendingInviteBanner />");
    expect(shell).toContain("<WorkspaceHeader />");
    expect(shell).toContain("canSeeAnalytics(ws)");
    expect(shell).toContain("ws.permissions.canManageBilling ?");
    const settings = readFileSync("app/dashboard/settings/page.tsx", "utf8");
    expect(settings).toContain("permissions.canManageBilling ?");
    expect(settings).toContain("permissions.canDeleteAccount ?");
    expect(readFileSync("app/dashboard/billing/page.tsx", "utf8")).toContain('need="canManageBilling"');
    expect(readFileSync("app/dashboard/settings/delete/page.tsx", "utf8")).toContain('need="canDeleteAccount"');
    expect(readFileSync("app/dashboard/analytics/page.tsx", "utf8")).toContain('need="canEditContent"');
    for (const f of ["components/my-screens.tsx", "components/content-hub.tsx", "components/playlist-list.tsx", "components/menu-boards.tsx", "components/schedule-screen.tsx", "components/media-library.tsx", "components/overview-screen.tsx"]) {
      expect(readFileSync(f, "utf8"), f).toContain("<CanEdit>");
    }
    // Raw fetches on dashboard pages carry the business too.
    for (const f of ["components/classic-editor.tsx", "components/promo-slides.tsx", "components/uploads.tsx", "components/layout-studio.tsx", "lib/layout-studio-draft.ts"]) {
      expect(readFileSync(f, "utf8"), f).toContain("...workspaceHeaders()");
    }
  });

  it("every Phase 2 string exists in English and Spanish", () => {
    const keys = (Object.keys(en) as (keyof typeof en)[]).filter((k) => k.startsWith("team.") || k.startsWith("invite.") || k.startsWith("acct.team."));
    expect(keys.length).toBeGreaterThan(70);
    for (const k of keys) {
      expect(es[k], k).toBeTruthy();
      expect(es[k], k).not.toBe(en[k]);
    }
    expect(en["team.banner.invited"]).toBe("You've been invited to join {business} as {role}.");
    expect(es["team.banner.invited"]).toBe("Lo invitaron a unirse a {business} como {role}.");
  });
});
