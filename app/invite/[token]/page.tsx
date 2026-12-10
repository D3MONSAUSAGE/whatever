"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AuthFrame } from "@/components/auth-frame";
import { useLocale } from "@/lib/i18n/client";
import { getSupabase, supabaseConfigured } from "@/lib/supabase-browser";
import { ApiError, api } from "@/lib/api";
import { clearActiveAccount, setActiveAccount } from "@/lib/workspace";
import { roleLabel, type InvitableRole } from "@/lib/team-roles";
import { inviteNextPath, invitePreviewState, type InvitePreviewBody, type InviteViewState } from "@/lib/invite-page";
import type { MessageKey } from "@/lib/i18n/index";

const ROLE_SUMMARY: Record<InvitableRole, MessageKey> = {
  admin: "team.roleDesc.admin",
  editor: "team.roleDesc.editor",
  presenter: "team.roleDesc.presenter",
};

/**
 * Team invite landing page (PAN-48 Phase 2), public. GET /api/team/invites/preview?token= shows the business, role
 * and a masked email; signed-in users accept with POST /api/team/invites/accept { token } and land in that business.
 */
export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === "string" ? params.token : "";
  const { t, locale } = useLocale();
  const [preview, setPreview] = useState<InvitePreviewBody | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState<{ email: string } | null | undefined>(undefined);
  const [override, setOverride] = useState<InviteViewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = inviteNextPath(token);
  const role = (r: InvitableRole) => roleLabel(r, locale === "es" ? "es" : "en");

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch(`/api/team/invites/preview?token=${encodeURIComponent(token)}`, { headers: { "Accept-Language": locale }, cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error || t("invite.loadFailed"));
      setPreview(body as InvitePreviewBody);
    } catch (e) {
      setLoadError((e as Error).message || t("invite.loadFailed"));
    }
  }, [token, locale, t]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!supabaseConfigured()) { setSession(null); return; }
    getSupabase().auth.getSession()
      .then(({ data }) => setSession(data.session ? { email: data.session.user?.email ?? "" } : null))
      .catch(() => setSession(null));
  }, []);

  const state: InviteViewState = override ?? invitePreviewState(preview, session);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const accepted = await api<{ accountId: string; alreadyMember?: boolean }>("/api/team/invites/accept", { method: "POST", body: JSON.stringify({ token }) });
      const { data } = await getSupabase().auth.getSession();
      if (data.session?.user?.id && accepted.accountId) setActiveAccount(data.session.user.id, accepted.accountId);
      window.location.assign("/dashboard");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      if (code === "team_invite_email_mismatch") setOverride("mismatch");
      else if (code === "team_invite_expired") setOverride("expired");
      else if (code === "team_invite_invalid") setOverride("invalid");
      else setError((e as Error).message);
      setBusy(false);
    }
  }

  async function switchAccount() {
    setBusy(true);
    clearActiveAccount();
    await Promise.race([getSupabase().auth.signOut({ scope: "local" }).catch(() => undefined), new Promise((r) => setTimeout(r, 1200))]);
    window.location.assign(next);
  }

  const business = preview?.accountName || t("team.switcher.unnamed");

  if (loadError) {
    return (
      <AuthFrame title={t("invite.title")}>
        <p role="alert" className="note-error">{loadError}</p>
        <button type="button" className="btn btn-quiet w-full mt-4" onClick={() => void load()}>{t("common.tryAgain")}</button>
      </AuthFrame>
    );
  }
  if (state === "loading") {
    return <AuthFrame title={t("invite.title")}><p className="text-sm text-muted">{t("common.loading")}</p></AuthFrame>;
  }
  if (state === "invalid" || state === "expired") {
    return (
      <AuthFrame title={state === "expired" ? t("invite.expiredTitle") : t("invite.invalidTitle")} lede={state === "expired" ? t("invite.expiredBody", { business }) : t("invite.invalidBody")}>
        <div data-testid={`invite-${state}`} className="grid gap-3">
          <Link href="/dashboard" className="btn btn-primary w-full">{t("common.goToDashboard")}</Link>
        </div>
      </AuthFrame>
    );
  }

  const summary = preview?.role ? (
    <div className="card p-4 mb-4 grid gap-1" data-testid="invite-summary">
      <p className="font-semibold">{business}</p>
      <p className="text-sm"><span className="badge ws-role-badge">{role(preview.role)}</span></p>
      <p className="text-sm text-muted">{t(ROLE_SUMMARY[preview.role])}</p>
    </div>
  ) : null;

  if (state === "mismatch") {
    return (
      <AuthFrame title={t("invite.mismatchTitle")} lede={t("invite.mismatchBody", { email: preview?.emailHint ?? "***", current: session?.email ?? "" })}>
        <div data-testid="invite-mismatch" className="grid gap-3">
          {summary}
          <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void switchAccount()} data-testid="invite-switch-account">{t("invite.switchAccount")}</button>
          <Link href="/dashboard" className="btn btn-quiet w-full">{t("common.goToDashboard")}</Link>
        </div>
      </AuthFrame>
    );
  }

  if (state === "signedOut") {
    return (
      <AuthFrame title={t("invite.joinTitle", { business })} lede={t("invite.signedOutBody", { email: preview?.emailHint ?? "***" })}>
        <div data-testid="invite-signed-out" className="grid gap-3">
          {summary}
          <Link href={`/login?next=${encodeURIComponent(next)}`} className="btn btn-primary w-full" data-testid="invite-sign-in">{t("invite.signIn")}</Link>
          <Link href={`/login?mode=up&next=${encodeURIComponent(next)}`} className="btn btn-quiet w-full" data-testid="invite-create-account">{t("invite.createAccount")}</Link>
        </div>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title={t("invite.joinTitle", { business })} lede={t("invite.signedInBody", { email: session?.email ?? "" })}>
      <div data-testid="invite-ready" className="grid gap-3">
        {summary}
        {error ? <p role="alert" className="note-error">{error}</p> : null}
        <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void accept()} data-testid="invite-accept">{busy ? t("invite.accepting") : t("invite.accept")}</button>
        <button type="button" className="btn btn-quiet w-full" disabled={busy} onClick={() => void switchAccount()}>{t("invite.notYou")}</button>
      </div>
    </AuthFrame>
  );
}
