# Scrolling ticker (PAN-37 screen ticker, PAN-38 board ticker): API contract

Status: §1–5 (screen ticker, PAN-37) approved by Gother for Flutter compatibility (with the three polish notes applied).
**§6 (board ticker, PAN-38) is new and awaiting Gother's review.** Everything below is **additive**. No existing field, route or behavior changes.
Source of truth in code: `lib/ticker.ts` (types, limits, validation, precedence), migrations `supabase/migrations/0042_display_ticker.sql` (screens) and `supabase/migrations/0043_menu_ticker.sql` (boards).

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

## 6. Board ticker (PAN-38, new, for review)

A menu board (the web "Digital Boards" section; the route is still `/dashboard/media/menus` and every API name is
unchanged) can carry its own ticker. Same object, same rules (200 code points, `slow|normal|fast`, `#rrggbb`,
contrast ≥ 3 when on) and the same five 400 `code`s as §2–3.

### 6.1 Where it lives

| copy | where | written by | read by |
|---|---|---|---|
| **Published** (what TVs show) | `menus.ticker` (jsonb, nullable, migration 0043) | Publish (web editor), `POST /api/menus`, `PATCH /api/menus/:id` with `ticker` | TVs, `GET /api/menus` |
| **Working copy** (template/layout boards only) | `ticker` key inside the board document (`menus.content`, `layoutVersion: 1`) | Save draft and Publish (`POST /api/layout-studio`) | the web editor |

- `null` / absent = the board adds no ticker. Every existing board, every template and every new board starts that way.
  A ticker that is off **and** has no message is dropped (the document has no `ticker` key), so a board that never used
  it saves byte-for-byte as before.
- Why not only in the content: a draft must not reach TVs (the draft/published split already exists for the board
  image), classic boards' content is edited by older clients that would strip unknown keys, and a ticker change must not
  re-render the board image or bump `contentVersion` (that would reload media on every screen showing the board).
- Not drawn into the board image (PNG). Not part of `contentVersion`.

### 6.2 Management API (additive)

- `GET /api/menus` and `GET /api/menus/:id`: each board gains `ticker: <object> | null` (published copy, with `updatedAt`).
  Template/layout boards also have `content.ticker` when one is in use.
- `POST /api/menus` (classic create): optional `ticker` (object). Omitted = none.
- `PATCH /api/menus/:id`: optional `ticker` (object, or `null` to remove it). Written only when the key is sent, so a
  client that doesn't know about it (the current Flutter app) never changes it.
  - `{ "ticker": {...} }` **alone**: writes the published ticker (and, for a template/layout board, the working copy).
    No re-render, no image swap, no content-version bump. 200 `{ id, mediaId, playlistId, ticker }`.
  - Together with `name`/`content`/`displayIds`: the existing save runs first; the ticker is written after it succeeds.
  - 400 with the §3 codes; 503 `"The ticker isn't available yet..."` when only `ticker` is sent and 0043 isn't applied.
- `POST /api/layout-studio` (web editor): `document.ticker` is validated (400 + code). `mode: "draft"` stores only the
  working copy. `mode: "publish"` also writes `menus.ticker`.
  **A missing `document.ticker` key keeps the stored ticker** (a publish keeps the published one, a draft keeps the
  working copy), so a client that doesn't know about the ticker never clears it. Only an explicit `"ticker": null`
  (remove it) or `"ticker": { "enabled": false, ... }` (off, message kept) changes it. `parseLayout` still passes the key
  through unchanged; the carry-over happens in the save, before parsing. When the **only** difference from what is already on the
  screens is the ticker, the board image is left alone and the answer carries `tickerOnly: true` (additive).
- `POST /api/displays/publish`, `PATCH /api/displays/:id`, screen groups: unchanged.

### 6.3 How TVs get it

- Same poll, `GET /api/player/state`. New optional key, only while the screen's own ticker is **off** and at least one
  board in the account has its ticker on (otherwise absent, so payloads stay byte-identical):
  ```json
  "boardTickers": { "<board image mediaId>": { "message": "...", "speed": "normal", "pixelsPerSecond": 150,
                     "textColor": "#ffffff", "backgroundColor": "#7a1f1f", "heightRatio": 0.085, "updatedAt": "..." } }
  ```
  Keys are the `mediaId`s the TV already gets for playlist items / the single image (the board's published image).
  At most 100 entries.
- Player build `2026-12-03.2` (TVs on an older build reload once after deploy, through `playerBuild`).

### 6.4 Precedence (the player applies it as each slide or video is shown)

1. The screen's own ticker (`displays.ticker`, §1–5) is on → it shows, whatever is playing.
2. Otherwise, the item on screen is a board image listed in `boardTickers` → that board's ticker shows.
3. Otherwise → no band, full screen.

So in a playlist, the band appears with the board's slide and goes away when the playlist moves to a video, an image or
a board without a ticker (unless the screen's own ticker is on). Switching only re-fits the picture above or into the
band; nothing is reloaded and a playing video keeps its position. Same reserved band, sizes and overscan padding as §4.
The TV remembers the last `boardTickers` locally, like the screen ticker.

**Absent means none.** Every 200 poll answer replaces what the TV knows: an answer without `boardTickers` (or without
`ticker`) means "no board tickers" ("no screen ticker"). The TV drops the in-memory map **and** its saved copy and
re-draws the band at once, so a ticker that was turned off never comes back from a stale cache. The saved copy is used
only while the TV can't reach the server (restart with no internet) and is replaced by the first answer that arrives.

### 6.5 What the Flutter app needs

- **Nothing.** `ticker` is an extra key on `GET /api/menus` rows; `PATCH /api/menus/:id` without `ticker` keeps it.
  The app's classic-board editor and layout-board rename/assign keep working and never clear a board's ticker.
- Optional later (needs Francisco's approval): show/edit a board's ticker with `PATCH /api/menus/:id { ticker }`.

### 6.5 Ticker boards fill the screen (PAN-40, player build `2026-12-03.2`)

The reserved band leaves the board an area wider than 16:9 (1920 × 961 on a 1920 × 1080 screen). A template board
(`content.design` set) whose ticker is **in use** (`enabled` with a message) is therefore drawn on a canvas of that
shape, **2158 × 1080** (vertical boards: **1165 × 1920**), instead of 1920 × 1080 (1080 × 1920). The template lays itself
out for the extra width (wider columns, a wider photo), so the picture fills the screen edge to edge above the band
with no side bars, and the band still never covers anything. Text is not stretched or cropped.

- **Only template boards with the ticker on change.** Every board with no ticker, with the ticker off, every original
  layout and every classic board keeps its canvas and its pixels. Boards published before this change keep their old
  image until they are published again (they still show with side bars while the ticker is on).
- **Turning a board ticker on or off is now a real publish** (it re-draws the image and bumps the content version, so a
  screen reloads that board once). Changing only the message, speed or colors stays ticker-only (no re-render, no restart).
  `tickerOnly: true` is returned only for that case.
- `GET /api/player/state` composition for a video board carries `canvasWidth`/`canvasHeight` of the canvas the **published
  image** was drawn on (read from the stored image size), so the video zone always lines up with the picture.
- `PATCH /api/menus/:id { ticker }` turning a ticker **off** on a ticker-canvas template board also re-draws and
  republishes the board's full-screen image (otherwise the TV would letterbox the wide picture). Turning it **on**
  through this call only writes the ticker: the board keeps its current image (side bars) until it is published from the
  web editor. Flutter needs no change: `canvasWidth`/`canvasHeight` are existing optional fields.
- **Screen ticker over a board** (a screen's own ticker, §1–5): that board's image is not drawn for the ticker, so it is
  still fitted above the band with its own shape.

