"use client";

import { IconCalendar, IconList, IconTv } from "@/components/icons";
import { OverflowMenu } from "@/components/menu";
import Link from "next/link";
import { useCallback, useState } from "react";
import { api, useApi, type DisplayItem, type ScreenGroupItem } from "@/lib/api";
import { contentLabel, hasNoContent, heartbeatText, Status, useOfflineTitle } from "@/components/tv";
import { useT } from "@/lib/i18n/client";
import { onlineNow, syncLine } from "@/lib/sync-line";
import { clockLabel, nowPlaying } from "@/lib/now-playing";
import { GroupPublish } from "@/components/group-publish";
import { EmptyState, LimitNote, LoadState, PageHeader, Stat, atLimit, useRequiredMessage } from "@/components/ui";
import { AssignedThumb } from "@/components/assigned-thumb";
import { ScreenActions, type ScreenLibrary } from "@/components/screen-actions";
import { ReconnectTv } from "@/components/reconnect-tv";
import { ScreenOrientation } from "@/components/screen-orientation";
import { ScreenTicker, TickerPreview } from "@/components/screen-ticker";
import { readTicker, type TickerSettings } from "@/lib/ticker";
import { useConfirm } from "@/components/confirm";
import { confirmAndRemoveScreen, removeScreenConfirm } from "@/components/remove-screen";
import { useToast } from "@/components/toast";
import { unifiedEditorPath } from "@/lib/menu-board-unify";
import { filterScreens, SCREEN_FILTER_MIN, type ScreenStatusFilter } from "@/lib/screen-filter";
import { BillingStatusBanner, type EntitlementsStatus } from "@/components/billing-status-banner";
import { usePeekWeb } from "@/lib/peek-flag";
import { PeekMyScreens } from "@/components/peek/my-screens-view";
import { PeekReconnectFocus } from "@/components/peek/reconnect-focus";
import { CanEdit } from "@/components/workspace";

export function MyScreens({ fixture }: { fixture?: { displays: DisplayItem[]; groups?: ScreenGroupItem[] } } = {}) {
  const t = useT();
  const liveDisplays = useApi<DisplayItem[]>(fixture ? null : "/api/displays", 10_000);
  const liveGroups = useApi<ScreenGroupItem[]>(fixture ? null : "/api/screen-groups");
  const entitlements = useApi<EntitlementsStatus>(fixture ? null : "/api/entitlements");
  const displays = fixture ? { data: fixture.displays, error: null as string | null } : liveDisplays;
  const groups = fixture ? { data: fixture.groups ?? [], error: null as string | null } : liveGroups;
  const list = displays.data ?? [];
  const onlineCount = list.filter(onlineNow).length;
  const offlineCount = list.filter((display) => display.connected && !display.online).length;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ScreenStatusFilter>("all");
  const showFilters = list.length >= SCREEN_FILTER_MIN;
  const shown = showFilters ? filterScreens(list, query, status) : list;
  const peek = usePeekWeb();
  const confirm = useConfirm();
  const toast = useToast();
  async function removeFromList(display: DisplayItem) {
    if (fixture) { await confirm.ask(removeScreenConfirm(display, t)); return; } // preview: same dialog, no write
    if (await confirmAndRemoveScreen(display, t, confirm, toast)) await liveDisplays.reload?.();
  }
  // Peek preview only (lib/peek-gate.ts): same data, links and ⋯ actions, new layout.
  if (peek) {
    return (
      <>
        <PeekMyScreens displays={displays} groups={groups.data ?? []}
          billing={!fixture && entitlements.data ? <BillingStatusBanner entitlements={entitlements.data} /> : null}
          onRemove={removeFromList} />
        {confirm.node}
      </>
    );
  }
  return (
    // overflow-x-clip, not overflow-x-hidden: "hidden" on one axis turns the other into "auto", which made this
    // section its own vertical scroll box that clipped the ⋯ menus and showed an inner scrollbar.
    <section className="min-w-0 overflow-x-clip">
      {confirm.node}
      <PageHeader compact title={t("screens.title")} lede={t("screens.lede")}
        action={<CanEdit><Link href="/dashboard/screens/add#add-screen" className="btn btn-primary min-h-11">{t("screens.add")}</Link></CanEdit>}
      />
      {!fixture && entitlements.data ? <div className="mb-3"><BillingStatusBanner entitlements={entitlements.data} /></div> : null}
      {list.length ? (
        <div className="hidden sm:grid grid-cols-3 gap-2 mb-3">
          <Stat compact label={t("screens.total")} value={list.length} />
          <Stat compact label={t("tv.online")} value={onlineCount} tone="live" />
          <Stat compact label={t("tv.offline")} value={offlineCount} tone="danger" />
        </div>
      ) : null}
      {/* Phone: one summary line instead of three tiles and the offline banner, so the first
          screen's buttons are visible without scrolling (QA U2-06). Each card still shows its status. */}
      <p className="text-sm mb-3 sm:mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        {list.length ? (
          <span className="sm:hidden" data-testid="screens-summary">
            {t(list.length === 1 ? "screens.oneScreen" : "screens.manyScreens", { n: list.length })} · <span className="text-live-ink font-semibold">{t("screens.nOnline", { n: onlineCount })}</span>{offlineCount ? <> · <span className="text-danger font-semibold">{t("screens.nOffline", { n: offlineCount })}</span></> : null}
          </span>
        ) : null}
        <Link href="/dashboard/screens/groups" className="font-semibold text-primary underline underline-offset-4">{t("screens.groupsLink")}</Link>
      </p>
      {/* Redesign phase 2: offline state lives on each card (pill + note) and in the notification center. */}
      <OfflineTitle displays={displays.data ?? []} />
      {showFilters ? (
        <div className="flex flex-wrap items-center gap-2 mb-3" data-testid="screen-filters">
          <input type="search" className="field flex-1 min-w-[12rem] max-w-sm" placeholder={t("screens.search")} aria-label={t("screens.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="seg" role="group" aria-label={t("screens.statusFilter")}>
            {(["all", "online", "offline"] as const).map((id) => (
              <button key={id} type="button" aria-pressed={status === id} onClick={() => setStatus(id)}>
                {id === "all" ? t("screens.filterAll", { n: list.length }) : id === "online" ? t("screens.nOnline", { n: onlineCount }) : t("screens.filterOffline", { n: list.length - onlineCount })}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {showFilters && displays.data && displays.data.length > 0 && shown.length === 0 ? (
        <p className="text-sm text-muted mb-3" role="status" data-testid="screen-filter-empty">{t("screens.noMatch")}</p>
      ) : null}
      {!displays.data ? <LoadState error={displays.error} label={t("screens.loading")} /> : displays.data.length === 0 ? (
        <EmptyState title={t("screens.emptyTitle")}>
          {t("screens.emptyBody")} <Link href="/dashboard/screens/add#add-screen" className="underline font-semibold">{t("screens.add")}</Link>.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2 items-stretch" data-testid="screen-cards">
          {shown.map((display) => (
            <li key={display.id} className="min-w-0 flex" data-testid="screen-card">
              {/* Cards in a row share the tallest card's height; the action row sits at the bottom of each. */}
              <article className="card p-4 min-w-0 w-full flex flex-col">
                <div className="flex items-start gap-3">
                  <Link href={`/dashboard/screens/${display.id}`} className="block min-h-11 min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="font-semibold break-words min-w-0">{display.name}</h2>
                      <Status display={display} />
                    </div>
                    <p className="text-sm mt-2 break-words">{contentLabel(display, t)}</p>
                    <p className="text-xs text-muted mt-1">{display.location?.name ?? t("screens.noLocation")} · {heartbeatText(display, t)}</p>
                  </Link>
                  <AssignedThumb display={display} />
                </div>
                {display.connected && !display.online ? (
                  <p className="text-sm mt-2">{t("screens.offlineCard")}</p>
                ) : null}
                {/* Redesign phase 2: one primary action; Schedule, Edit playlist and the screen page sit in the ⋯ menu. */}
                <div className="mt-auto pt-3 flex items-center gap-2" data-testid="screen-card-actions">
                  <CanEdit><Link className="btn btn-primary min-h-11" href={`/dashboard/screens/${display.id}?panel=change`}>{t("sa.change")}</Link></CanEdit>
                  <span className="flex-1" />
                  <OverflowMenu label={t("screens.moreFor", { name: display.name })} testId="screen-card-menu" items={[
                    { href: `/dashboard/screens/${display.id}?panel=schedule`, label: t("sa.schedule"), icon: <IconCalendar /> },
                    { href: `/dashboard/screens/${display.id}?panel=playlist`, label: t("sa.playlist"), icon: <IconList /> },
                    { href: `/dashboard/screens/${display.id}`, label: t("screens.openScreen"), icon: <IconTv /> },
                    { kind: "action", label: t("screens.remove"), danger: true, onSelect: () => { void removeFromList(display); } },
                  ]} />
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}
      {groups.data && groups.data.length ? (
        <div className="mt-8">
          <h2 className="font-semibold mb-3">{t("screens.groups")}</h2>
          <ul className="grid gap-2">
            {groups.data.map((group) => (
              <li key={group.id}>
                <Link href={`/dashboard/screens/groups/${group.id}`} className="card block p-4 min-h-11">
                  <span className="font-semibold">{group.name}</span>
                  <span className="text-sm text-muted"> · {t("screens.groupCount", { n: group.displayIds.length })}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export function ScreenWorkspace({ id, fixture, library, initialPanel = null }: {
  id: string;
  fixture?: DisplayItem;
  library?: ScreenLibrary;
  initialPanel?: "upload" | "change" | "create" | "playlist" | "schedule" | null;
}) {
  const t = useT();
  const displays = useApi<DisplayItem[]>(fixture ? null : "/api/displays", 10_000);
  const timeline = useApi<{ nextChange: DisplayItem["nextChange"] }>(fixture ? null : `/api/displays/${id}/timeline`, 10_000);
  const screenGroups = useApi<ScreenGroupItem[]>(fixture ? null : "/api/screen-groups");
  const confirm = useConfirm();
  const toast = useToast();
  const peek = usePeekWeb();
  const display = fixture ?? displays.data?.find((item) => item.id === id);
  const publishedTicker = readTicker(display?.ticker);
  const publishedLive = publishedTicker?.enabled && publishedTicker.message ? publishedTicker : null;
  const [tickerDraft, setTickerDraft] = useState<{ ticker: TickerSettings | null; unsaved: boolean }>({ ticker: null, unsaved: false });
  const onTickerDraft = useCallback((state: { ticker: TickerSettings | null; unsaved: boolean }) => { setTickerDraft(state); }, []);
  if (!fixture && !displays.data) return <LoadState error={displays.error} label={t("screens.loadingOne")} />;
  if (!display) return <EmptyState title={t("screens.notInAccount")}>{t("screens.maybeDisconnected")} <Link href="/dashboard/screens" className="underline font-semibold">{t("screens.backToList")}</Link>.</EmptyState>;
  async function removeScreen() {
    if (await confirmAndRemoveScreen(display!, t, confirm, toast)) location.assign("/dashboard/screens");
  }
  const preview = display.boardPreviewUrl || display.media?.url || display.playlist?.url || null;
  const portrait = display.orientation === "portrait";
  const next = display.nextChange ?? timeline.data?.nextChange ?? null;
  const reconnect = <ReconnectTv display={display} preview={Boolean(fixture)} onConnected={() => { void displays.reload?.(); }} onMessage={(text, error) => toast.show(text, error)} />;
  // Peek preview (05-ROUTES workspace): for an asleep or unpaired screen the same Reconnect card sits above What's playing.
  const reconnectFirst = peek && (!display.connected || !display.online);
  return (
    <section className="min-w-0 overflow-x-clip">
      {peek ? <PeekReconnectFocus /> : null}
      <PageHeader compact title={display.name} lede={display.location ? `${display.location.name} · ${display.location.timezone}` : t("screens.noLocationYet")}
        action={<Link href="/dashboard/screens" className="btn btn-primary min-h-11">{t("screens.all")}</Link>}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/dashboard/screens/add#add-screen" className="btn btn-quiet min-h-11">{t("screens.add")}</Link>
        {fixture ? null : <button type="button" className="btn btn-quiet text-danger min-h-11" onClick={() => { void removeScreen(); }}>{t("screens.remove")}</button>}
      </div>
      {/* The management column gets the wider share (it holds the content picker and schedule panels); the preview
          sizes to its content and stays in view while those panels scroll, instead of a tall, mostly empty card. */}
      {reconnectFirst ? <div className="pk-reconnect-first mb-4">{reconnect}</div> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start" data-testid="screen-workspace-grid">
        <article className="card p-4 min-w-0">
          <h2 className="font-semibold">{t("screens.whatsPlaying")}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Status display={display} />
            <span className="text-sm" data-testid="now-playing">{!display.connected && (display.media || display.playlist) ? t("screen.setToShow", { name: contentLabel(display, t) }) : nowPlaying(contentLabel(display, t), display.currentSchedule ? { name: display.currentSchedule.name, playlistName: display.currentSchedule.playlistName, untilLabel: clockLabel(display.currentSchedule.until) } : null, t, hasNoContent(display))}</span>
          </div>
          <p className="text-sm text-muted mt-2" data-testid="heartbeat"><time dateTime={display.connected ? display.lastSeenAt ?? undefined : undefined}>{heartbeatText(display, t)}</time></p>
          {next ? <p className="text-sm mt-3">{t("screens.nextChange", { label: next.label })}{next.at ? ` · ${new Date(next.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit", hour12: true })}` : ""}</p> : <p className="text-sm mt-3 text-muted">{t("screens.noNextChange")}</p>}
          <p className="text-sm mt-3" data-testid="sync-state">
            {display.connected ? syncLine(display, t) : t("screen.noTvPlaying")}
          </p>
          {display.connected && !display.online ? (
            <p className="text-sm mt-3">{t("screens.offlineHelp")}</p>
          ) : null}
          {hasNoContent(display) && display.connected ? (
            <p className="text-sm mt-3">{t("screens.nothingAssigned")} <Link href="/dashboard/media" className="underline font-semibold">{t("screens.addMedia")}</Link> {t("screens.or")} <Link href={unifiedEditorPath({ screen: display.id, isNew: true })} className="underline font-semibold">{t("screens.openMenus")}</Link>.</p>
          ) : null}
          <ScreenActions display={display} preview={Boolean(fixture)} library={library} initialPanel={initialPanel} onChanged={() => displays.reload()} />
          {reconnectFirst ? null : reconnect}
          <ScreenOrientation display={display} preview={Boolean(fixture)} onChanged={() => { void displays.reload?.(); }} onMessage={(text, error) => toast.show(text, error)} />
          <ScreenTicker target={{ kind: "screen", display, groups: (screenGroups.data ?? []).filter((group) => group.displayIds.length > 0) }}
            preview={Boolean(fixture)} hidePreview onDraftChange={onTickerDraft} onChanged={() => { void displays.reload?.(); }} onMessage={(text, error) => toast.show(text, error)} />
        </article>
        {confirm.node}
        {toast.node}
        <article className="card p-4 min-w-0 lg:sticky lg:top-20" data-testid="screen-preview-card">
          <h2 className="font-semibold">{t("screens.preview")}</h2>
          <p className="text-sm text-muted mt-1">{t("screens.previewNote")}</p>
          <TickerPreview
            ticker={tickerDraft.unsaved ? tickerDraft.ticker : publishedLive}
            image={preview}
            portrait={portrait}
            empty={t("screens.nothingToPreview")}
            className={`relative mt-3 bg-ink rounded-xl overflow-hidden ${portrait ? "aspect-[9/16] max-h-[min(36rem,70dvh)] w-auto max-w-full mx-auto" : "aspect-video"}`}
          />
          {tickerDraft.unsaved ? <p className="text-xs text-muted mt-2" data-testid="screen-preview-unsaved">{t("ticker.unsaved")}</p> : null}
        </article>
      </div>
    </section>
  );
}

export function ScreenGroups({ fixture, startCreating = false }: {
  fixture?: { groups: ScreenGroupItem[]; displays: DisplayItem[] };
  startCreating?: boolean;
}) {
  const liveGroups = useApi<ScreenGroupItem[]>(fixture ? null : "/api/screen-groups");
  const liveDisplays = useApi<DisplayItem[]>(fixture ? null : "/api/displays", fixture ? undefined : 10_000);
  const t = useT();
  const requiredMsg = useRequiredMessage();
  const groups = fixture ? { data: fixture.groups, error: null as string | null, reload: async () => {} } : liveGroups;
  const displays = fixture ? { data: fixture.displays, error: null as string | null, reload: async () => {} } : liveDisplays;
  const toast = useToast();
  const [creating, setCreating] = useState(startCreating);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createGroup(event: React.FormEvent) {
    event.preventDefault();
    if (fixture) {
      toast.show(t("screens.previewNoSave"), true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api("/api/screen-groups", { method: "POST", body: JSON.stringify({ name, displayIds: picked }) });
      setName("");
      setPicked([]);
      setCreating(false);
      await groups.reload();
      toast.show(t("groups.added"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="min-w-0 overflow-x-clip">
      <PageHeader compact title={t("groups.title")} lede={t("groups.lede")}
        action={<CanEdit><button type="button" className="btn btn-primary min-h-11" onClick={() => { setCreating(true); setError(null); }}>{t("groups.new")}</button></CanEdit>}
      />
      <p className="text-sm mb-4"><Link href="/dashboard/screens" className="font-semibold text-primary underline underline-offset-4">{t("screens.all")}</Link></p>
      {creating ? (
        <form className="card p-4 grid gap-3 mb-4" onSubmit={(event) => { void createGroup(event); }}>
          <h2 className="font-semibold">{t("groups.new")}</h2>
          <p className="text-sm text-muted">{t("groups.newHelp")}</p>
          <label className="text-sm font-semibold">{t("groups.name")}
            <input className="field mt-1" aria-label={t("groups.name")} value={name} onChange={(event) => setName(event.target.value)} required {...requiredMsg} maxLength={80} placeholder={t("groups.namePlaceholder")} />
          </label>
          {displays.data ? <GroupMembers displays={displays.data} picked={picked} onChange={setPicked} /> : <p className="text-sm text-muted">{t("screens.loading")}</p>}
          <LimitNote count={groups.data?.length} max={100} noun="screen groups" nounKey="groups.limitNoun" />
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary min-h-11" disabled={saving || atLimit(groups.data?.length, 100)}>{saving ? t("groups.creating") : t("groups.create")}</button>
            <button type="button" className="btn btn-quiet min-h-11" onClick={() => { setCreating(false); setError(null); }}>{t("common.cancel")}</button>
          </div>
        </form>
      ) : null}
      {!groups.data ? <LoadState error={groups.error} label={t("groups.loading")} /> : groups.data.length === 0 ? (
        <EmptyState title={t("groups.emptyTitle")}>
          <p>{t("groups.emptyBody")}</p>
          <CanEdit><button type="button" className="btn btn-primary min-h-11 mt-4" onClick={() => { setCreating(true); setError(null); }}>{t("groups.new")}</button></CanEdit>
        </EmptyState>
      ) : (
        <ul className="grid gap-3">
          {groups.data.map((group) => {
            const members = (displays.data ?? []).filter((display) => group.displayIds.includes(display.id));
            const online = members.filter(onlineNow).length;
            return (
              <li key={group.id}>
                <Link href={`/dashboard/screens/groups/${group.id}`} className="card block p-4 min-h-11">
                  <span className="font-semibold">{group.name}</span>
                  <span className="text-sm text-muted">{t("groups.summary", { n: members.length, online })}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function GroupMembers({ displays, picked, onChange }: { displays: DisplayItem[]; picked: string[]; onChange: (ids: string[]) => void }) {
  const t = useT();
  if (!displays.length) return <p className="text-sm text-muted">{t("groups.connectFirst")}</p>;
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">{t("groups.members")}</legend>
      {displays.map((display) => (
        <label key={display.id} className="flex items-center gap-2 min-h-11 text-sm">
          <input
            type="checkbox"
            checked={picked.includes(display.id)}
            aria-label={t("groups.include", { name: display.name })}
            onChange={(event) => {
              onChange(event.target.checked ? [...picked, display.id] : picked.filter((id) => id !== display.id));
            }}
          />
          {display.name}
        </label>
      ))}
    </fieldset>
  );
}

export function GroupWorkspace({ id }: { id: string }) {
  const t = useT();
  const groups = useApi<ScreenGroupItem[]>("/api/screen-groups");
  const displays = useApi<DisplayItem[]>("/api/displays", 10_000);
  const toast = useToast();
  const group = groups.data?.find((item) => item.id === id);
  if (!groups.data || !displays.data) return <LoadState error={groups.error || displays.error} label={t("groups.loadingOne")} />;
  if (!group) return <EmptyState title={t("groups.notInAccount")}><Link href="/dashboard/screens/groups" className="underline font-semibold">{t("groups.back")}</Link>.</EmptyState>;
  const members = displays.data.filter((display) => group.displayIds.includes(display.id));
  const online = members.filter(onlineNow).length;
  const offline = members.filter((display) => display.connected && !display.online).length;
  return (
    <section className="min-w-0 overflow-x-clip">
      <PageHeader compact title={group.name} lede={t("groups.lede2", { online, offline, n: members.length })}
        action={<Link href="/dashboard/screens/groups" className="btn btn-primary min-h-11">{t("groups.all")}</Link>}
      />
      <GroupPublish groupId={group.id} members={members} onChanged={() => displays.reload()} />
      {members.length ? (
        <article className="card p-4 mb-4 min-w-0" data-testid="group-ticker">
          <ScreenTicker target={{ kind: "group", groupId: group.id, members }} onChanged={() => { void displays.reload(); }} onMessage={(text, error) => toast.show(text, error)} />
        </article>
      ) : null}
      {toast.node}
      <article className="card p-4 mb-4 text-sm">
        <h2 className="font-semibold">{t("groups.whatWins")}</h2>
        <ol className="mt-2 list-decimal pl-5 grid gap-1">
          <li>{t("groups.rule1")}</li>
          <li>{t("groups.rule2")}</li>
          <li>{t("groups.rule3")}</li>
        </ol>
      </article>
      <ul className="grid gap-3">
        {members.map((display) => (
          <li key={display.id}>
            <Link href={`/dashboard/screens/${display.id}`} className="card block p-4 min-h-11">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold truncate">{display.name}</span>
                <Status display={display} />
              </div>
              <p className="text-sm mt-1">{nowPlaying(contentLabel(display, t), display.currentSchedule ? { name: display.currentSchedule.name, playlistName: display.currentSchedule.playlistName, untilLabel: clockLabel(display.currentSchedule.until) } : null, t, hasNoContent(display))}</p>
              {display.currentSchedule ? <p className="text-xs text-muted mt-1">{t("groups.scheduleOn", { name: display.currentSchedule.name })}</p> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Keeps "(N offline)" in the browser tab title on My Screens. */
function OfflineTitle({ displays }: { displays: DisplayItem[] }) {
  useOfflineTitle(displays);
  return null;
}
