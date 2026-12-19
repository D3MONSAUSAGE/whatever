"use client";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/index";
import type { OnlineTvBreakdown } from "@/lib/dev-analytics";

/**
 * Live per-account breakdown of TVs online right now, shown under the Overview KPI cards of the developer
 * console. Data comes only from GET /api/developer/analytics (overview.screens.onlineByAccount), which is
 * developer-only. Presentation only; renders nothing when an older server doesn't send the field.
 */

/** "just now", "{n}s ago" or "{n}m ago", relative to when the server generated the response. */
export function relativeSeen(lastSeenAt: string | null, generatedAt: string, t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
  if (!lastSeenAt) return "";
  const age = Math.max(0, Date.parse(generatedAt) - Date.parse(lastSeenAt));
  if (!Number.isFinite(age)) return "";
  const secs = Math.floor(age / 1000);
  if (secs < 10) return t("dc.onlineTvs.justNow");
  if (secs < 60) return t("dc.onlineTvs.secsAgo", { n: secs });
  return t("dc.onlineTvs.minsAgo", { n: Math.floor(secs / 60) });
}

export function OnlineTvsBreakdown({ data }: { data: OnlineTvBreakdown | undefined }) {
  const t = useT();
  if (!data) return null;
  return (
    <div className="dc-panel dc-online-tvs" data-testid="dev-online-by-account">
      <div className="dc-online-tvs-head">
        <h3 className="dc-panel-title">{t("dc.onlineTvs.title")}</h3>
        <span className="dc-online-badge" data-testid="dev-online-total">
          {t("dc.onlineTvs.summary", { tvs: data.onlineTvs, accounts: data.accountsOnline })}
        </span>
      </div>
      <p className="dc-panel-sub">{t("dc.onlineTvs.sub", { n: data.onlineWindowSeconds })}</p>
      {data.accounts.length === 0 ? (
        <p className="dc-empty" data-testid="dev-online-empty">{t("dc.onlineTvs.empty")}</p>
      ) : (
        <ul className="dc-online-list">
          {data.accounts.map((a) => {
            const title = a.accountName || a.ownerEmail || t("dc.onlineTvs.unnamed");
            return (
              <li key={a.accountId} className="dc-online-row" data-testid="dev-online-account">
                <div className="dc-online-row-head">
                  <div className="dc-online-who">
                    <span className="dc-online-name">{title}</span>
                    {a.ownerEmail && a.ownerEmail !== title ? <span className="dc-online-email">{a.ownerEmail}</span> : null}
                    {a.internal ? <span className="dc-online-internal">{t("dc.onlineTvs.internal")}</span> : null}
                  </div>
                  <span className="dc-online-badge is-count">{t("dc.onlineTvs.count", { online: a.onlineCount, total: a.totalCount })}</span>
                </div>
                {a.onlineDisplays.length ? (
                  <ul className="dc-online-screens">
                    {a.onlineDisplays.map((d) => {
                      const seen = relativeSeen(d.lastSeenAt, data.generatedAt, t);
                      return (
                        <li key={d.id} className="dc-online-screen">
                          <span className="dc-online-dot" aria-hidden="true" />
                          <span className="dc-online-screen-name">{d.name || t("dc.onlineTvs.unnamedScreen")}</span>
                          {d.locationName ? <span className="dc-online-meta">{d.locationName}</span> : null}
                          {d.orientation === "portrait" ? <span className="dc-online-meta">{t("dc.onlineTvs.portrait")}</span> : null}
                          {seen ? <span className="dc-online-meta">{seen}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
