# Screen status: how "online", "playing" and "waiting" are decided (PAN-42)

One rule, everywhere: **the server decides, from the time the TV last checked in.** The web app and the phone app both show the server's answer as it comes; neither works out online/offline on its own clock.

## 1. What a TV does
- The TV page (`/tv`, `/player`, `/pair`, `public/player.html`) asks `GET /api/player/state` every `pollMs` (default 30 s; an older cached page every 10 s). `pollMs` comes from the server and is never above 45 s (`PLAYER_POLL_MAX_MS`).
- Right after a publish it asks every 2.5 s for a couple of minutes; with remote control in manual mode, every 1.5 s.
- A failed poll (no network, 5xx, timeout) is retried after 2 s, and the picture on screen stays. A hidden browser tab may only run its timer about once a minute; that is still inside the window.
- After a long sleep (hidden, frozen, laptop asleep) the page asks again within about a second (PAN-41).

## 2. What the server writes
- Every valid poll of `GET /api/player/state` runs `player_state()` (database function), which sets `displays.last_seen_at = now()` when the old value is more than 30 s old (`HEARTBEAT_SECONDS`). It runs **before** the billing gate, so a paused (402) screen still checks in. The poll is never cached (`Cache-Control: no-store`, `force-dynamic`, and a `_=` cache-buster).
- Two polls less than 30 s apart write once, so the normal gap between writes is 30–60 s.
- `last_seen_at` is **not** written by: the dashboard, a publish, or the TV's other calls (`POST` playing/acknowledged/viewport/error). Only the state poll and the remote-control report (`player_report_playback`, at most every 15 s) write it.
- A screen the dashboard removed or a TV that was disconnected gets 401 (the TV unpairs itself after two in a row).
- The display token does not expire. There is no session that can silently stop heartbeats while the page keeps polling.

## 3. How the server answers "is it online?"
`online = last_seen_at is not null AND now − last_seen_at < 90 000 ms` (`ONLINE_MS`), computed on the server's clock when the list is requested. The phone's clock and time zone only affect the "x min ago" text.

| Field | Meaning | Where |
|---|---|---|
| `connected` | A TV has collected its token. `false` = waiting for a TV (never paired or just unpaired). Wins over `online`. | `GET /api/displays`, `/api/displays/:id`, remote-control screens |
| `online` | Paired and checked in within 90 s. A `connected:false` screen must be shown as "Waiting", never "Offline". | same |
| `lastSeenAt` | ISO time of the last check-in. Only for "last seen … ago". Not proof of playing. | same |
| `reportedState` / `playingAt` | What the TV confirmed it painted: `playing` = the TV confirmed the version now assigned. `playingAt` is when that version was **first confirmed**, so for a screen that has played for days it is days old on purpose. It is not a liveness signal; use `online`. | `GET /api/displays` |
| `entitled` | `false` = the plan or the screen limit paused this screen (it still checks in, so it is `online:true` but not playing). | `GET /api/displays` |
| `playerError` | The TV reported a clip it could not play. | `GET /api/displays` |

States to show (nothing to add to the API): `connected:false` → Waiting; `connected && online` → Live (add "paused by plan" when `entitled:false`); `connected && !online` → Asleep/Offline with "last seen {lastSeenAt} ago".

### Account counts
- `GET /api/overview` → `{screens, online, offline, …}` and `GET /api/analytics/summary` → `screens:{total, online, offline, neverConnected}` count **paired screens only** for online/offline (changed in PAN-42; same keys, same order). A screen waiting for its TV is in `screens`/`total` but not in `offline`; analytics lists it under `neverConnected`. `online + offline + neverConnected = total`. Before this, the phone's Overview "Offline" tile counted waiting screens as offline and a just-unpaired screen as online for 90 s, which disagreed with the list underneath.
- `GET /api/displays` is the source of truth for the list; the counts above now agree with it.

## 4. Can a screen that has been playing for days show offline?
Not while it keeps polling. A player that polls at the default 30 s, at 60 s (hidden tab), or recovers after a failed poll never leaves the 90 s window; a poll that is skipped by the write rule leaves a gap of about 60 s at most. It does show offline when the polls really stop: network down, TV off or asleep, a browser tab frozen or discarded by the browser, or a TV that keeps showing its saved picture while every poll fails. That is the honest answer, because the server cannot tell "playing but cut off" from "gone". The TV shows "Reconnecting..." on screen while polls fail, and comes back by itself.

Why the window stays 90 s: the same 90 s is built into the database (uptime buckets count heartbeat gaps up to 90 s, offline periods begin 90 s after the last check-in, offline alerts) and widening it only in the API would make the web, app and alerts disagree. Offline alerts (default 10 min, 2–1440) are a separate, slower signal on purpose.

## 5. Guardrails added in PAN-42
- `PLAYER_POLL_MS` is clamped to 5–45 s (it used to allow up to 120 s, longer than the online window).
- Tests pin: the 90 s window, the 30 s write rule, `online` at 80 s / offline at 100 s, the counts rule, and the poll ceiling (`tests/api/screen-status.test.ts`).

## 6. Not changed, possible later (need a decision)
- A separate "check-in late" state (e.g. 90–300 s since the last check-in while the TV reported playing): would be an additive `presence` field; the app would need a change to show it.
- A longer window (3–5 min): needs the database function and alert timing changed together; it hides real outages for longer.
