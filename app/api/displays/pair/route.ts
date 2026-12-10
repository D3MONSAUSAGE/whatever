import { db } from "@/lib/server/supabase";
import { withLocalizedErrors } from "@/lib/server/locale";
import { requireAdmin, requireRole } from "@/lib/server/auth";
import { ROLE_GROUPS } from "@/lib/team-roles";
import { hashCode } from "@/lib/server/crypto";
import {
  PAIR_CLAIM_MAX_PER_IP,
  PAIR_CLAIM_MAX_PER_USER,
  PAIR_CLAIM_WINDOW_SECONDS,
} from "@/lib/server/limits";
import { billingEnforced, loadEffectiveEntitlement } from "@/lib/server/entitlements";
import { PLAN_CHECK_RETRY_AFTER_SECONDS, PLAN_CHECK_UNAVAILABLE_CODE } from "@/lib/server/subscription-write";
import { normalizeDisplayName, normalizePairingCode } from "@/lib/server/validate";
import { screenNameWarning } from "@/lib/screen-names";
import { allow, clientIp, fail, json, readJson } from "@/lib/server/http";
import { isBoardOrientation } from "@/lib/board-orientation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin enters the code shown on the TV.
export const POST = withLocalizedErrors(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.content);
  if (roleDenied) return roleDenied;

  const body = await readJson(req);
  const code = normalizePairingCode(body.code);
  const name = normalizeDisplayName(body.name);
  if (!code) return fail("Enter the 6-digit code shown on the TV.", 400);
  if (!name) return fail("Give this TV a name, like “Front counter”.", 400);
  // Optional (0037): absent or null keeps the default; anything other than horizontal/vertical is refused before a code attempt.
  if (body.orientation !== undefined && body.orientation !== null && !isBoardOrientation(body.orientation)) {
    return fail("Choose horizontal or vertical.", 400);
  }

  // Count only real code attempts, so a blank form doesn't burn the budget.
  const okUser = await allow(`pair-claim:user:${admin.userId}`, PAIR_CLAIM_WINDOW_SECONDS, PAIR_CLAIM_MAX_PER_USER);
  const okIp = await allow(`pair-claim:ip:${clientIp(req)}`, PAIR_CLAIM_WINDOW_SECONDS, PAIR_CLAIM_MAX_PER_IP);
  if (!okUser || !okIp) return fail("Too many attempts. Wait 15 minutes, then try again.", 429, "rate_limited_15m");

  const enforce = billingEnforced();
  if (enforce) {
    // Commercial rules (no legacy/free plans, capped trial, ended subscriptions) before the
    // database's own serialized screen-limit check in claim_pairing.
    const e = await loadEffectiveEntitlement(admin.accountId);
    if (e === "error" || !e) {
      return json(
        { error: "Couldn't check your plan. Try again.", code: PLAN_CHECK_UNAVAILABLE_CODE },
        503,
        { "Retry-After": PLAN_CHECK_RETRY_AFTER_SECONDS },
      );
    }
    if (!e.playback_allowed || e.state === "trial_grace" || e.state === "past_due") {
      return json({
        error: "Your plan isn't active, so new screens can't be added. Choose a plan to continue.",
        code: "subscription_inactive",
      }, 403);
    }
    if (!e.can_add_screen) {
      return json({
        error: "Your plan's screen limit is reached. Choose a plan with more screens, or pause another screen first.",
        code: "screen_limit",
      }, 403);
    }
  }
  const { data: displayId, error } = await db().rpc("claim_pairing", {
    p_code_hash: hashCode(code),
    p_account_id: admin.accountId,
    p_name: name,
    // Only sent when enforcing, so the call is unchanged against a database without 0013.
    ...(enforce ? { p_enforce: true } : {}),
  });
  if (error && /screen_limit/.test(error.message || "")) {
    return json({
      error: "Your plan's screen limit is reached. Choose a plan with more screens, or pause another screen first.",
      code: "screen_limit",
    }, 403);
  }
  if (error && /subscription_inactive/.test(error.message || "")) {
    return json({
      error: "Your plan isn't active, so new screens can't be added. Choose a plan to continue.",
      code: "subscription_inactive",
    }, 403);
  }
  if (error) return fail("Couldn't connect the TV. Try again.", 500);
  if (!displayId) {
    return fail("That code doesn't match a TV. Check the screen — codes expire after 10 minutes.", 404);
  }
  // Vertical boards (0037): optional; { code, name } alone keeps the column default ('landscape'). Never fails the pairing.
  if (body.orientation === "portrait") {
    await db().from("displays").update({ orientation: "portrait" }).eq("id", String(displayId)).eq("account_id", admin.accountId)
      .then(() => null, () => null);
  }
  const existing = await db().from("displays").select("id, name").eq("account_id", admin.accountId).eq("status", "active");
  const names = (existing.data ?? [])
    .filter((row) => String(row.id) !== String(displayId))
    .map((row) => String(row.name ?? ""));
  const warning = existing.error ? null : screenNameWarning(name, names);
  return json({ id: displayId, ...(warning ?? {}) });
});
