# Scrolling ticker (PAN-37): API contract

Status: approved by Gother for Flutter compatibility (with the three polish notes below applied). Everything below is **additive**. No existing field, route or behavior changes.
Source of truth in code: `lib/ticker.ts` (types, limits, validation), migration `supabase/migrations/0042_display_ticker.sql`.

## 1. Where the setting lives

- One setting **per screen**: `displays.ticker` (jsonb, nullable). Same place as `displays.orientation`.
- `null` / absent = **off**. Every existing screen and every newly paired screen starts `null`.
- A **screen group is only a way to choose screens**. Applying to a group writes the same object onto each
  *current* member screen. Screens added to the group later keep their own setting. Screens outside the group are never touched.
- Not part of `contentVersion`. Changing the ticker never bumps the content version, never re-sends the playlist and
  never restarts media.

## 2. The `ticker` object (management API: read and write)

```json
{
  "enabled": true,
  "message": "Happy hour 3–6 pm · Two tacos $5",
  "speed": "normal",
  "textColor": "#ffffff",
  "backgroundColor": "#111816",
  "updatedAt": "2026-12-03T03:10:00.000Z"
}
```

| field | type | rules |
|---|---|---|
| `enabled` | boolean | **required** on write |
| `message` | string | one line of plain text. Server collapses whitespace/control chars/line breaks to single spaces and trims. **Max 200 characters, counted in Unicode code points** (`[...message].length` in JS, `message.runes.length` in Dart; *not* UTF-16 units such as Dart `String.length`, so one emoji counts as 1) after cleaning. Required (non-empty) when `enabled` is true; may be empty when false. Rendered as text, never HTML. |
| `speed` | enum `"slow" \| "normal" \| "fast"` | optional on write, default `"normal"`. See speed units below. |
| `textColor` | `#rrggbb` | optional on write, default `#ffffff`. `#rgb` is accepted and expanded; stored/returned lowercase `#rrggbb` (same format as Brand Kit). |
| `backgroundColor` | `#rrggbb` | optional on write, default `#111816`. |
| `updatedAt` | ISO 8601 string | **read-only**, set by the server on every write. Ignored if sent. |

Readability rule: when `enabled` is true, the WCAG contrast ratio of `textColor` vs `backgroundColor` must be **≥ 3**,
otherwise the write is refused (400). Turning it off is always allowed.

### Off vs reset (`enabled:false` vs `ticker: null`)

| you send | stored on the screen | what `GET /api/displays` returns afterwards | TV |
|---|---|---|---|
| `"ticker": { "enabled": false, ... }` | the object **exactly as sent**, with defaults for omitted fields (`message` `""`, `speed` `normal`, default colors) and a new `updatedAt`. **Send the current `message`/`speed`/colors with it to keep them**, so turning it back on restores them. | `"ticker": { "enabled": false, "message": "...", ... , "updatedAt": "..." }` (an object) | no ticker, full screen |
| `"ticker": null` | **reset**: SQL null. The message, speed and colors are forgotten. | `"ticker": null` (same as a screen that never had one) | no ticker, full screen |

The omitted-field defaults apply on every write, so a client that wants to keep the old message when turning off must send it.
The `ticker` key is never omitted from the screen row: it is an object or `null`.

### Speed units

`speed` is an enum. Each value maps to a fixed scroll rate in CSS pixels per second on a screen whose **shorter side
is 1080 px**; the player scales it by `shortSide / 1080`, so it looks the same on any resolution:

| speed | px/s at 1080 short side |
|---|---|
| `slow` | 90 |
| `normal` (default) | 150 |
| `fast` | 240 |

## 3. Endpoints

All management endpoints use the existing admin auth (Supabase bearer token) and the existing subscription-write guard.
Error bodies keep the existing `{ error, code }` shape and Spanish localization.

### Read: `GET /api/displays` and `GET /api/displays/:id` (additive field)

Each screen row gains `ticker: <object above> | null`. `null` = never set (off). All existing keys, including
`id`, `name`, `connected`, `online`, are unchanged. Clients that ignore unknown keys need no change.

### Write one screen: `PATCH /api/displays/:id` with `{ "ticker": {...} }`

- Same route that already takes `name`, `locationId`, `orientation`. `ticker` is written only when present.
- `ticker` can be combined with `name`/`locationId`/`orientation` in one body. A body with `mediaId` still ignores everything else (unchanged).
- 200 `{ "ok": true, "ticker": {...stored object incl. updatedAt} | null }` (`null` after a reset) when only `ticker` is sent; otherwise the existing response (`{ ok: true }` or the rename warning).
- 400 for invalid input (messages below), 404 if the screen isn't an active screen in the account, 503 `"The ticker isn't available yet..."` if migration 0042 isn't applied.

### Write a group: `POST /api/screen-groups/:id/settings` with `{ "ticker": {...} | null }` (new)

- Writes the same ticker object (or, for `null`, resets) on every current member screen of the group (active screens in the account only).
- 200 `{ "ok": true, "groupId": "...", "displayIds": ["..."], "ticker": {...} }` — `displayIds` is exactly the set of screens that were changed.
- 400 `"Add screens to this group first."` for an empty group; 400 for invalid input; 404 for an unknown group; 429 shares the existing publish rate limit (60 per 15 minutes per user).
- `POST /api/displays/publish` (playlist publish) **does not** accept or change the ticker.

### 400 errors (stable `code`, existing `{ error, code }` shape)

Branch on `code`, never on the text. `error` is English (Spanish for Spanish accounts/`Accept-Language`); `code` never changes.

| `code` | when | English `error` |
|---|---|---|
| `ticker_invalid` | `ticker` is not an object or `null`, or `enabled` is not a boolean | `Send the ticker settings.` |
| `ticker_message` | message empty while `enabled` is true, or over 200 code points | `Enter a ticker message of up to 200 characters.` |
| `ticker_speed` | `speed` is not `slow`, `normal` or `fast` | `Choose slow, normal or fast.` |
| `ticker_color` | `textColor`/`backgroundColor` is not `#rgb`/`#rrggbb` | `Choose colors as #rrggbb.` |
| `ticker_contrast` | enabled and contrast ratio < 3 (mark both color fields) | `The text and background colors are too close to read. Pick colors with more contrast.` |

Other responses keep their existing codes: `not_found` (404 screen/group), `validation_failed` (400 `Add screens to this group first.`, `Nothing to update.`),
`rate_limited` (429), `unavailable` (503 when migration 0042 is missing).

## 4. How TVs get it (player side; web player only)

- Paired TVs run the web player (`/player`, `/tv`, `/pair` → `public/player.html`). They already poll
  `GET /api/player/state` (every 30 s by default; faster in manual mode/catch-up). That is the update path. No realtime, no new channel.
- Every 200 answer, **including `unchanged: true` answers**, now carries
  ```json
  "ticker": { "message": "...", "speed": "normal", "pixelsPerSecond": 150, "textColor": "#ffffff",
              "backgroundColor": "#111816", "heightRatio": 0.085, "updatedAt": "..." }
  ```
  **only while the ticker is on** (enabled and non-empty). When off, the key is absent, so off payloads are byte-identical to before.
- The player applies it in place: it does not touch the current slide/video, the playlist position, or `contentVersion`.
  Latency = one poll interval (≤ ~30 s). Older player builds ignore the key. The new player build id is `2026-12-02.1`
  (a running TV on an older build reloads itself once after deploy, through the existing `playerBuild` mechanism).
- The player stores the last ticker it received locally, so it is back immediately after a TV restart or with no internet.

### Layout on the TV

- **Reserved bottom band**, not an overlay. While on, every image, playlist slide, video and Layout Studio board (including its video zone) is fitted into the area **above** the band, so the ticker can never cover prices or other content. The picture shrinks by ~10–13% of the height (letterboxed, aspect ratio kept).
- Band height = `heightRatio` (8.5%) × the screen's shorter side (min 28 px), **plus 2.5% of the screen height of overscan padding** below the text (the background color runs to the edge; the text sits above the overscan zone).
- Text: bold, 56% of the band height, continuous right-to-left loop with the message repeated (`message   •   message …`), no gap.
- Off: the band is removed and content returns to the full screen, again without reloading media.
- Full-screen states (pairing code, paused plan, connecting) draw above the band as before.

## 5. What the Flutter app needs

- **Nothing to show the ticker on TVs.** There is no Flutter TV player; the web player renders it.
- Current app is unaffected: `ticker` is an extra key on `GET /api/displays`.
- Optional, only if Francisco approves separately: a settings UI in the Manage screen dialog using
  `PATCH /api/displays/:id { ticker }` and `POST /api/screen-groups/:id/settings { ticker }`, with the limits above
  (200 code points, enum speed, `#rrggbb`, contrast ≥ 3 when on) and the error `code`s above.
