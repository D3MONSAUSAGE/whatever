import { after } from "next/server";
import { createHash } from "node:crypto";
import { allow, clientIp, json } from "@/lib/server/http";
import { db } from "@/lib/server/supabase";
import { metaFlags } from "@/lib/meta/shared";
import { decideMetaEvent, type VerifiedUser } from "@/lib/server/meta-event";
import { internalTestAllowed, sendCapi } from "@/lib/server/meta-capi";
import { internalDomains } from "@/lib/server/dev-analytics/exclusions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 2048;
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/**
 * Meta Pixel + Conversions API gate (docs/META_TRACKING.md). 404 while META_PIXEL_ENABLED and META_CAPI_ENABLED are
 * both off, so the endpoint does not exist in practice. Answers {accepted, event_id?, reason?}; the browser fires
 * the Pixel event only on accepted:true, with the same id. The CAPI copy is sent after the response.
 */
export const POST = async (req: Request): Promise<Response> => {
  const flags = metaFlags();
  if (!flags.pixel && !flags.capi) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  try {
    const text = await req.text();
    if (!text || text.length > MAX_BODY) return json({ accepted: false, reason: "bad_request" });
    let body: unknown;
    try { body = JSON.parse(text); } catch { return json({ accepted: false, reason: "bad_request" }); }
    const ip = clientIp(req);
    const host = new URL(req.url).host;
    const decision = await decideMetaEvent({ headers: req.headers, url: req.url, body, ip }, {
      flags,
      production: process.env.VERCEL_ENV === "production",
      hosts: [host],
      nowMs: Date.now(),
      verifyUser,
      rateLimit: () => allow(`meta:${hash(ip + (req.headers.get("user-agent") ?? ""))}`, 3600, 120).catch(() => false),
      // Once per draft / visitor / user, in the existing rate_limits table (no new table, no migration). The daily
      // cleanup_stale() removes rows older than a day, so this server guard lasts ~1–2 days; the browser also remembers
      // sent ids, and Meta deduplicates identical event ids for 48 h.
      claimOnce: (id) => allow(`meta1:${hash(id)}`, 30 * 24 * 3600, 1).catch(() => false),
    });
    if (decision.accepted && decision.capi) {
      const ev = decision.capi;
      const task = async () => { await sendCapi(ev); };
      try { after(task); } catch { void task(); }
    }
    return decision.accepted
      ? json({ accepted: true, event_id: decision.event_id })
      : json({ accepted: false, reason: decision.reason, ...(decision.event_id ? { event_id: decision.event_id } : {}) });
  } catch {
    return json({ accepted: false, reason: "bad_request" });
  }
};

/** Verified Supabase user for CompleteRegistration, with the same internal/test rules as the developer console. */
async function verifyUser(token: string): Promise<VerifiedUser | null> {
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) return null;
  const u = data.user;
  const domain = (u.email ?? "").split("@")[1]?.toLowerCase() ?? "";
  // Internal domains are excluded, except Preview test addresses (internalTestAllowed: never on Production).
  let internal = !!domain && internalDomains().includes(domain) && !internalTestAllowed(u.email);
  if (!internal) {
    const [dev, acct] = await Promise.all([
      db().from("developer_users").select("user_id").eq("user_id", u.id).maybeSingle(),
      db().from("accounts").select("id, plan, comp_note").eq("owner_user_id", u.id).maybeSingle(),
    ]);
    if (dev.error || acct.error) internal = true; // can't tell: fail closed (nothing goes to Meta)
    else if (dev.data) internal = true;
    else if (acct.data) {
      const a = acct.data as { id: string; plan?: string | null; comp_note?: string | null };
      if (a.plan === "comp" || a.comp_note) internal = true;
      else {
        const x = await db().from("analytics_exclusions").select("account_id").eq("account_id", a.id).maybeSingle();
        internal = !!x.error || !!x.data;
      }
    }
  }
  return { id: u.id, createdAtMs: Date.parse(u.created_at), internal };
}
