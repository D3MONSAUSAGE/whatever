# Meta Pixel + Conversions API (dark, behind flags)

Spec: Marketing's `pekko-tracking-spec_v2.md` rev 2.2. Built on the existing analytics (docs/ANALYTICS_EVENTS.md): no
second funnel, no new table, no migration. **Off by default. Nothing is visible and nothing is sent while
`META_PIXEL_ENABLED` and `META_CAPI_ENABLED` are unset.** Turning it on needs Francisco's approval, the privacy-policy
update live, and an Events Manager test (see "Go-live"). Decisions approved by Francisco on Nov 28, 2026 (3:40 PM PT):
privacy text published, completed-menu rule below, Limited Data Use on.

## Switches and secrets (server env only)
| Variable | Meaning |
|---|---|
| `META_PIXEL_ENABLED` | `"true"` or `"on"` = consent banner + browser Pixel after Allow. Anything else = off. |
| `META_CAPI_ENABLED` | `"true"` or `"on"` = consent banner + server Conversions API copy after Allow. Anything else = off. |
| `META_CAPI_ACCESS_TOKEN` | Conversions API token (Sensitive env var, installed by Marketing). Never in code, logs or the client bundle. Without it CAPI sends nothing. |
| `META_TEST_EVENT_CODE` | Optional Events Manager test code. Applied only when set, and **ignored on Production deployments** (`VERCEL_ENV=production`) even if set. |
| `META_LDU` | Limited Data Use, **on by default**. `"off"`/`"false"` turns it off (not recommended). |
| `META_ALLOW_INTERNAL_TEST` | Preview-only test override, see "Testing CompleteRegistration". `1`/`true`/`on` (needs the test code) or `live` (no test code). Never effective on Production. |
| `META_GRAPH_VERSION` | Optional, default `v27.0`. |

Pixel id: `3361990140675171` (Pekko TV Pixel), hard-coded in `lib/meta/shared.ts`; any other id disables Meta
(allowlist guard). A unit test fails the build if another business's pixel id appears anywhere in the repository
(checked by SHA-256, so that id is not written in the repo).

With both flags off: the layout does not render the consent component (its code is a separate chunk that is not
downloaded), the "Privacy choices" link renders nothing, `/api/meta/event` returns 404, and `fbq`/`connect.facebook.net`
are never loaded.

## Rules (all must hold for anything to reach Meta)
1. A flag is on.
2. **Opt-in**: the visitor clicked "Allow" (first-party cookie `pk_mkt=g.<unix s>`, 13 months). No script before that.
3. **GPC or Do Not Track = nothing**, in the browser (no banner, no script) and on the server (`Sec-GPC: 1` / `DNT: 1`
   → refused), even with a stored Allow.
4. **Not internal/test**: browsers marked `pekko_internal` (a developer/staff account signed in there, existing rule),
   QA links `utm_campaign=pekko-qa-*` in Production, signed-in sessions (except CompleteRegistration), and for
   CompleteRegistration accounts on internal domains (`mail.grokbot.com`, `teamtegrate.com`, `example.com`,
   `DEV_ANALYTICS_INTERNAL_DOMAINS`), `developer_users`, comp accounts and `analytics_exclusions` rows. Lookup errors
   fail closed. No internal email list is ever uploaded to Meta.
5. **Public pages only**: PageView on `/`, `/features`, `/pricing`, `/faq`, `/support`, `/contact` (EN + `/es`) and
   `/create`, `/es/create`. Banner also on `/login`, `/signup`, `/privacy`, `/terms`, `/account-deletion`. Never
   `/dashboard`, `/developer`, `/dev`, `/tv`, `/player`, `/pair`, `/preview`, `/layout-studio`, `/api`.

## Flow
Browser → `POST /api/meta/event {event_name, event_id, event_source_url, custom}` → server re-checks flags, same-origin,
GPC/DNT, bot UA, consent cookie, rate limit, event name/id shape/page, QA, account (CompleteRegistration), once-guard
→ `{accepted:true, event_id}` and the CAPI copy is sent after the response (`after()`, 5 s timeout, 2 retries on
5xx/429/network with a byte-identical body). Only on `accepted:true` does the browser call
`fbq(track|trackCustom, name, params, {eventID})` with the **same id**, so Meta deduplicates the pair.
Pixel loads with `fbq('set','autoConfig',false,id)` (no automatic events / form-field matching) and no advanced matching.

## Browser (Pixel) events in Events Manager "Test events"
Meta has no `test_event_code` for the Pixel (it is a Conversions API field only, and Pekko sends it there only on
non-Production). Browser events appear in Test events only for a session started from the **"Test browser events"** launcher
in Events Manager (it opens the site in a Meta-marked browser session); otherwise they show up in Overview/Diagnostics as
"Browser" events within minutes. Deduplication = a Browser row and a Server row with the same name + event id merged.

## Limited Data Use (LDU)
Every event is sent with Meta's Limited Data Use flag, with geolocation left to Meta (country `0`, state `0`), so Meta
applies LDU wherever a US state privacy law calls for it (California and the other states Meta lists) and processes
normally elsewhere. Both copies carry it:
- Pixel: `fbq('dataProcessingOptions', ['LDU'], 0, 0)` is queued **before** `fbq('init', …)` (`loadPixel` in `lib/meta/client.ts`).
- Conversions API: each event has `data_processing_options: ["LDU"]`, `data_processing_options_country: 0`,
  `data_processing_options_state: 0` (`capiBody` in `lib/server/meta-capi.ts`).

Constants live in `LDU` in `lib/meta/shared.ts`. `META_LDU=off` sends `[]` instead (explicitly no LDU). The privacy policy
("Marketing cookies and Meta" → "Limited Data Use") describes this. Effect: for LDU-covered visitors Meta limits how it
uses the events (e.g. reduced ad optimization/measurement), so reported numbers from those states may be lower.

## Event mapping
| Spec event | Fired from (existing step) | Rule | event_id | Params |
|---|---|---|---|---|
| PageView (standard) | page load / route change (same pages as the cookieless counter + /create) | every view | `pv:<uuid per view>` | none |
| GuestEditorOpened | `guest_editor_opened` when a draft opens in the editor (not the bare gallery) | once per draft | `<draft_id>:editor_opened` | entry_point, template_preselected |
| **MenuCreationStarted** (optimization) | `guest_customization_started`'s change handler (`onChange` in guest-create) | first **meaningful customization** (definition below); trigger `item_changed` / `item_added` / `text_changed` / `photo_added`; once per draft | `<draft_id>:started` | trigger, template_id, draft_ordinal, first_for_session |
| MenuCreationCompleted | finish actions: Preview (`guest_menu_previewed`), Save, Show on TV, Share, Download (`guest_action_clicked`) | meaningful customization (same definition), then a finish action; no minimum item count; once per draft | `<draft_id>:completed` | item_count, customized_item_count, template_id, trigger_action, menu_ordinal, first_for_session, is_guest |
| RegistrationStarted | `registration_started` (sign-up mode, guest sheet) via `registerConversionSink` | once per draft | `regstart:<draft_id>` | method, from_guest_menu, menu_completed |
| CompleteRegistration (standard) | HeyCatch `signup_completed` (all sign-up paths: guest sheet, /login, /auth/confirm) | server verifies the access token, account < 24 h old, not internal | `reg:<sha256(user_id)>` | status=true, registration_method=email |

`guest_editor_opened` itself still fires twice for gallery → editor (existing behaviour, unchanged); Meta uses the
per-draft id so it counts once.

### CompleteRegistration: server copy now, Pixel copy on the next page
Sign-up from the guest sheet ends in a full page load (`/dashboard/claim`), which cancels a Pixel request fired on the
same page. So `metaCompleteRegistration` writes a one-shot marker (`localStorage pk_meta_reg` = event id + time, never a
token, 10 min TTL), sends the server copy (keepalive), and the Pixel copy is fired by `metaResumeRegistration()` from
the MetaConsent effect on whichever page is alive next (or after 4 s if the visitor stays), with the **same event id**.
If the server never saw the event, it is asked again with that id; `already_fired` counts as accepted. At most once:
`pk_meta_px` records the id before `fbq` is called. Refusals (internal, not new, no consent) drop the marker. Needs
consent, no GPC/DNT, and the flags, exactly like every other event.

### Meaningful customization (Started and Completed)
One definition for both events, in `customization()` (`lib/meta/shared.ts`), compared with the untouched document of the
design the draft came from (`designDocument(design)`; drafts from scratch compare with an empty document). A draft is
meaningfully customized when **any** of these holds:
- an item has a name **and** a price, and that (name, price) pair is not one of the template's (edited price or name,
  or an added item); whitespace and letter case are ignored;
- the headline/title, subtitle, footer, promo band (`featureTitle`, `featureDetail`) or a section heading is set to
  new, non-empty text that is not already one of the template's texts — so **promotional and simple boards qualify**;
- the visitor uploaded a photo or logo (`guest:` media ids on the board, logo or an item).

Never counts: the untouched template, reopening/reloading a draft, colour/font/layout/variant changes, choosing a
bundled stock photo, clearing text, or renaming the draft.

### Completed-menu definition (approved Nov 28, 2026)
MenuCreationCompleted = meaningful customization (above) **followed by an explicit finish action**, no minimum item
count (`MENU_COMPLETED` in `lib/meta/shared.ts`). Finish actions: `guest-preview`/"Preview" → `preview_full_screen`,
`guest-save`/"Save my menu" → `save`, `guest-display`/"Show on my TV", Share, Download (all open the create-account
sheet) → `continue_create_account`. Once per draft: event id `<draft_id>:completed`, the browser's sent-id record
(`pk_meta_sent`, survives reloads) and the server once-guard (`rate_limits`), plus Meta's own 48 h dedup.

## Exactly what Meta receives
- Browser Pixel (after Allow): Meta's script sets `_fbp` (and `_fbc` from `fbclid`); the Pixel sees the page URL
  (incl. query) as any Pixel does; event name, the params above, eventID. Attribution: the landing page's `fbclid` is
  kept in memory only (no storage) until the visitor chooses; if they click Allow on a later page of the same visit and
  no `_fbc` exists, the banner sets `_fbc=fb.1.<landing ms>.<fbclid>` (90 days, first-party). Existing first-touch UTM
  attribution (`lib/signup-attribution.ts`) is unchanged.
- Conversions API: `event_name`, `event_time` (s), `event_id`, `action_source: "website"`, `event_source_url`
  (origin + path, **query and fragment removed**), `user_data` = `client_ip_address`, `client_user_agent` (from the
  consenting request), `fbp`/`fbc` cookies when present (`fbc` built as `fb.1.<ms>.<fbclid>` if only the link has it,
  case preserved), and for CompleteRegistration only `external_id: [sha256(user_id)]`. `custom_data` allowlist only
  (`CUSTOM_ALLOWLIST`). LDU fields (above). `test_event_code` only when `META_TEST_EVENT_CODE` is set and not Production.
- **Never**: email (plain or hashed), phone, names, business/account names, menu text, item names, prices, photos,
  screens, media, trial or payment data. The raw user id is never sent (event id and external_id use its SHA-256).

## Not implemented (and why)
| Spec item | Status |
|---|---|
| StartTrial, Subscribe (and never Purchase) | **Skipped.** Server-only events need a stored, account-linked consent record (spec §4.4); there is none without a new table, and Subscribe would come from Stripe webhooks. No Stripe change made. |
| Hashed `em` on CompleteRegistration/StartTrial | Skipped (minimal data). Can be added later under consent if Francisco approves. |
| `funnel_events` table, `visitor_id`/`visitor_links`, `menu_starters_unique` queries, attribution capture, `org_id` in Stripe metadata, `is_internal` backfill | Skipped: reuse existing `funnel_daily`, HeyCatch visitor funnel, `lib/signup-attribution.ts`, `analytics_exclusions` (Marketing's instruction). Unique-visitor counts come from HeyCatch. |
| DB unique once-guards (`meta_claim`) | Replaced by the existing `rate_limits` table (`meta1:<sha256(id)>`), deterministic ids, a browser record of sent ids and Meta's 48 h dedup. No migration. |
| Server-issued `page_view_id` | PageView uses a random UUID per view generated in the browser and sent to the server, so browser and CAPI copies share it. |
| Server-side check of the draft for Started/Completed | Guest drafts live only in the browser (IndexedDB), so the rule runs in the browser; the server validates id shape, page, consent and once-guard. |

## Testing CompleteRegistration (Preview only)
Test inboxes use internal domains, which are excluded. `META_ALLOW_INTERNAL_TEST` lets Preview testing through
without weakening Production: it is effective only when **all** hold — `VERCEL_ENV` is not `production`,
`META_TEST_EVENT_CODE` is set (so every server event lands in Test events only), `META_ALLOW_INTERNAL_TEST` is
`1`/`true`/`on` — (or the value `live`, which skips the test-code requirement so a deliberate, marked test registration reaches the live dataset; used to prove browser/server deduplication in Overview) and then only for internal-domain addresses whose local part contains `+metatest`
(e.g. `name+metatest1@mail.grokbot.com`). Developer accounts, comp accounts and `analytics_exclusions` rows stay
excluded; other internal addresses stay excluded, so the exclusion test still works on the same Preview.
(`internalTestAllowed` in `lib/server/meta-capi.ts`.) Use a fresh browser profile (no `pekko_internal` marker).

## Go-live
1. Privacy text published (EN and ES at `/privacy`; Spanish is chosen by the `pekko_locale=es` cookie, e.g. via the language switch on any `/es/…` page. `?lang=es` is not supported on legal pages, only `?lang=en` for the English original) — done Nov 28, 2026.
2. `META_CAPI_ACCESS_TOKEN` in Vercel as a Sensitive var, Preview first (Marketing installs it) — never in chat.
3. Preview: `META_PIXEL_ENABLED=on`, `META_CAPI_ENABLED=on`, `META_TEST_EVENT_CODE`; run the Events Manager test plan.
4. Production: token, then flags. The test code is ignored on Production anyway. Rollback: unset both flags (or
   set to `off`) and redeploy.


## _fbp and _fbc on the very first event

The Conversions API copy of an event is requested before fbevents.js has loaded, so on a visitor's first event the browser
had no `_fbp` yet and Meta reported low `fbp` coverage. After consent (on Allow, and before every send for an Allow stored on
an earlier visit) `ensureFbCookies()` (lib/meta/client.ts):

- creates `_fbp` in Meta's documented format `fb.1.<ms>.<10 random digits>` when none exists; fbevents.js then reuses it, so the Pixel and the
  server copy carry one value (checked with the real fbevents.js: every `tr` hit has the same `fbp` as the cookie);
- creates `_fbc` = `fb.1.<ms>.<fbclid>` (case kept) from the landing page's fbclid when none exists;
- never overwrites an existing `_fbp`/`_fbc`, and creates nothing without Allow, under GPC/DNT, on internal browsers or QA links;
- writes on the highest domain the browser accepts (".pekkotv.com"; the exact host under a public suffix such as vercel.app), like Meta's script;
- Withdraw deletes both, as before.

The server log line adds presence flags only: `meta capi sent event=… id=… dpo=LDU/0/0 test=0|1 fbp=0|1 fbc=0|1 status=200 received=1 fbtrace=…`
(`received` is Meta's `events_received` count; no other part of the response and never the token).
