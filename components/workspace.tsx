"use client";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { api, authSession } from "@/lib/api";
import { useLocale } from "@/lib/i18n/client";
import { roleLabel, permissionsForRole, type TeamRole } from "@/lib/team-roles";
import {
  WORKSPACE_EVENT,
  pathAfterSwitch,
  setActiveAccount,
  showBusinessSwitcher,
  showRoleBadge,
  workspaceFromMe,
  type MeResponse,
  type UserPendingInvite,
  type Workspace,
} from "@/lib/workspace";
import { useToast } from "@/components/toast";

/**
 * PAN-48 Phase 2: the dashboard's workspace (active business, role, permissions, other businesses, pending invites).
 * One GET /api/me per page load, shared by the shell, the switcher, the invite banner and role-aware pages.
 * Outside the provider (marketing previews, tests) everything behaves as the business owner, like before teams.
 */
export type WorkspaceApi = Workspace & {
  loading: boolean;
  /** Pick another business: stored per user, sent as X-Account-Id, and the page reloads with that business's data. */
  switchAccount: (accountId: string) => Promise<void>;
  /** POST /api/team/invites/accept { inviteId }, then switch to that business. */
  acceptPendingInvite: (invite: UserPendingInvite) => Promise<void>;
  reload: () => Promise<void>;
};

const OWNER_DEFAULT: WorkspaceApi = {
  ...workspaceFromMe(null),
  loading: false,
  switchAccount: async () => undefined,
  acceptPendingInvite: async () => undefined,
  reload: async () => undefined,
};

const WorkspaceContext = createContext<WorkspaceApi>(OWNER_DEFAULT);

export function useWorkspace(): WorkspaceApi {
  return useContext(WorkspaceContext);
}

/** Navigate after a business change: a full load so every list, count and cache belongs to the new business. */
function reloadInto(path: string) {
  window.location.assign(pathAfterSwitch(path));
}

export function WorkspaceProvider({ children, preview = false, fixture }: { children: React.ReactNode; preview?: boolean; fixture?: MeResponse }) {
  const [me, setMe] = useState<MeResponse | null>(fixture ?? null);
  const [loading, setLoading] = useState(!preview);
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const reload = useCallback(async () => {
    if (preview) return;
    try {
      setMe(await api<MeResponse>("/api/me"));
    } catch {
      // Keep the last good view (or the owner default); pages show their own load errors.
    } finally {
      setLoading(false);
    }
  }, [preview]);

  useEffect(() => {
    if (preview) return;
    void reload();
    // A cleared business (403 account_forbidden) or a change in another tab: re-read who we are.
    const onChange = () => { void reload(); };
    const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === "pekko_active_account") reloadInto(pathRef.current || "/dashboard"); };
    window.addEventListener(WORKSPACE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => { window.removeEventListener(WORKSPACE_EVENT, onChange); window.removeEventListener("storage", onStorage); };
  }, [preview, reload]);

  const ws = useMemo(() => workspaceFromMe(me), [me]);

  const switchAccount = useCallback(async (accountId: string) => {
    if (preview || !accountId || accountId === ws.accountId) return;
    const { userId } = await authSession();
    setActiveAccount(userId, accountId);
    reloadInto(pathRef.current || "/dashboard");
  }, [preview, ws.accountId]);

  const acceptPendingInvite = useCallback(async (invite: UserPendingInvite) => {
    const accepted = await api<{ accountId: string }>("/api/team/invites/accept", { method: "POST", body: JSON.stringify({ inviteId: invite.id }) });
    const { userId } = await authSession();
    setActiveAccount(userId, accepted.accountId || invite.accountId);
    reloadInto("/dashboard");
  }, []);

  const value = useMemo<WorkspaceApi>(() => ({ ...ws, loading, switchAccount, acceptPendingInvite, reload }), [ws, loading, switchAccount, acceptPendingInvite, reload]);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** Localized role name (Owner/Admin/Editor/Presenter, Propietario/Administrador/Editor/Presentador). */
export function useRoleLabel() {
  const { locale } = useLocale();
  return useCallback((role: TeamRole) => roleLabel(role, locale === "es" ? "es" : "en"), [locale]);
}

export function RoleBadge({ role, className = "" }: { role: TeamRole; className?: string }) {
  const label = useRoleLabel();
  return <span className={`badge ws-role-badge ws-role-${role}${className ? ` ${className}` : ""}`} data-testid="role-badge">{label(role)}</span>;
}

/** Header: business switcher (only with 2+ businesses) and the role badge (only when not the owner). */
export function WorkspaceHeader() {
  const ws = useWorkspace();
  const { t } = useLocale();
  const label = useRoleLabel();
  const id = useId();
  const [busy, setBusy] = useState(false);
  if (ws.loading) return null;
  const switcher = showBusinessSwitcher(ws);
  const badge = showRoleBadge(ws);
  if (!switcher && !badge) return null;
  return (
    <div className="ws-header" data-testid="workspace-header">
      {switcher ? (
        <>
          <label htmlFor={id} className="sr-only">{t("team.switcher.label")}</label>
          <select id={id} className="ws-switcher" data-testid="business-switcher" value={ws.accountId ?? ""} disabled={busy}
            title={t("team.switcher.label")}
            onChange={(e) => { setBusy(true); void ws.switchAccount(e.target.value).catch(() => setBusy(false)); }}>
            {ws.accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name || t("team.switcher.unnamed")}{a.role === "owner" ? "" : ` · ${label(a.role)}`}</option>
            ))}
          </select>
        </>
      ) : null}
      {badge ? <RoleBadge role={ws.role} /> : null}
    </div>
  );
}

/** Top of the dashboard: "You've been invited to join <Business> as <Role>" with a one-click Accept. */
export function PendingInviteBanner() {
  const ws = useWorkspace();
  const { t } = useLocale();
  const label = useRoleLabel();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const invites = ws.pendingInvites.filter((i) => !hidden.includes(i.id));
  if (!invites.length) return null;
  return (
    <div className="grid gap-2 mb-4" data-testid="pending-invites">
      {invites.map((invite) => (
        <div key={invite.id} className="note-ok ws-invite-banner flex flex-wrap items-center gap-3" role="status">
          <p className="flex-1 min-w-[12rem]">
            {t("team.banner.invited", { business: invite.accountName || t("team.switcher.unnamed"), role: label(invite.role) })}
          </p>
          <button type="button" className="btn btn-primary min-h-10" disabled={busy !== null} data-testid="accept-pending-invite"
            onClick={async () => {
              setBusy(invite.id);
              try {
                await ws.acceptPendingInvite(invite);
              } catch (e) {
                toast.show((e as Error).message, true);
                setBusy(null);
              }
            }}>
            {busy === invite.id ? t("team.banner.accepting") : t("team.banner.accept")}
          </button>
          <button type="button" className="btn btn-quiet min-h-10" onClick={() => setHidden((h) => [...h, invite.id])}>{t("team.banner.later")}</button>
        </div>
      ))}
    </div>
  );
}

/** Presenter: one quiet line explaining why there are no edit buttons. */
export function ReadOnlyNotice() {
  const ws = useWorkspace();
  const { t } = useLocale();
  if (ws.loading || ws.permissions.canEditContent) return null;
  return <p className="note-warn mb-4" data-testid="read-only-notice">{t("team.readOnly")}</p>;
}

/** Renders children only when the current role may change content and screens (hidden for presenters). */
export function CanEdit({ children, fallback = null }: { children: React.ReactNode; fallback?: React.ReactNode }) {
  return useWorkspace().permissions.canEditContent ? <>{children}</> : <>{fallback}</>;
}

export function useCanEdit(): boolean {
  return useWorkspace().permissions.canEditContent;
}

export { permissionsForRole };

/**
 * Owner-only pages (billing, account deletion): other roles get a short explanation instead of controls the server
 * would refuse anyway (403 not_owner). Children mount only when allowed, so their requests never run.
 */
export function PermissionGate({ need, title, children }: { need: "canManageBilling" | "canDeleteAccount" | "canManageTeam" | "canEditSettings" | "canEditContent"; title: string; children: React.ReactNode }) {
  const ws = useWorkspace();
  const { t } = useLocale();
  const label = useRoleLabel();
  if (ws.loading) return <div className="min-h-40 grid place-items-center text-muted">{t("common.loading")}</div>;
  if (ws.permissions[need]) return <>{children}</>;
  return (
    <section className="max-w-xl" data-testid="permission-gate">
      <h1 className="ps-h1 mb-4">{title}</h1>
      <div className="card p-5 grid gap-2">
        <p className="font-semibold">{t("team.ownerOnly.title")}</p>
        <p className="text-sm text-muted">{t("team.ownerOnly.body", { role: label(ws.role) })}</p>
      </div>
    </section>
  );
}
