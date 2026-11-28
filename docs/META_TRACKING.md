# Meta Pixel + Conversions API (dark, behind flags)

Spec: Marketing's `pekko-tracking-spec_v2.md` rev 2.2. Built on the existing analytics (docs/ANALYTICS_EVENTS.md): no
second funnel, no new table, no migration. **Off by default. Nothing is visible and nothing is sent while
`META_PIXEL_ENABLED` and `META_CAPI_ENABLED` are unset.** Turning it on needs Francisco's approval, the privacy-policy
update live, and an Events Manager test (see "Go-live").

## Switches and secrets (server env only)
| Variable | Meaning |
|---|---|
| `META_PIXEL_ENABLED` | `"true"` = consent banner + browser Pixel after Allow. Anything else = off. |
| `META_CAPI_ENABLED` | `"true"` = consent banner + server Conversions API copy after Allow. Anything else = off. |
| `META_CAPI_ACCESS_TOKEN` | Conversions API token. Never in code, logs or the client bundle. Without it CAPI sends nothing. |
| `META_TEST_EVENT_CODE` | Optional Events Manager test code (preview only; empty in Production). |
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

## Event mapping
| Spec event | Fired from (existing step) | Rule | event_id | Params |
|---|---|---|---|---|
| PageView (standard) | page load / route change (same pages as the cookieless counter + /create) | every view | `pv:<uuid per view>` | none |
| GuestEditorOpened | `guest_editor_opened` when a draft opens in the editor (not the bare gallery) | once per draft | `<draft_id>:editor_opened` | entry_point, template_preselected |
| **MenuCreationStarted** (optimization) | `guest_customization_started`'s change handler (`onChange` in guest-create) | first change where an item's (name, price) differs from the design's sample, or an added item has a name and price; template content, title/colour edits, reloads never fire; once per draft | `<draft_id>:started` | trigger, template_id, draft_ordinal, first_for_session |
| MenuCreationCompleted | finish actions: Preview (`guest_menu_previewed`), Save, Show on TV, Share, Download (`guest_action_clicked`) | ≥ 3 customized items (same rule) at a finish action; once per draft. **Provisional** (see below) | `<draft_id>:completed` | item_count, customized_item_count, template_id, trigger_action, menu_ordinal, first_for_session, is_guest |
| RegistrationStarted | `registration_started` (sign-up mode, guest sheet) via `registerConversionSink` | once per draft | `regstart:<draft_id>` | method, from_guest_menu, menu_completed |
| CompleteRegistration (standard) | HeyCatch `signup_completed` (all sign-up paths: guest sheet, /login, /auth/confirm) | server verifies the access token, account < 24 h old, not internal | `reg:<sha256(user_id)>` | status=true, registration_method=email |

`guest_editor_opened` itself still fires twice for gallery → editor (existing behaviour, unchanged); Meta uses the
per-draft id so it counts once.

### Completed-menu definition (provisional)
Claude's guest editor has **no completed-menu definition and no minimum item count** in code. This build uses the spec
proposal mapped to the shipped buttons: N = 3 customized items (`MENU_COMPLETED.minCustomizedItems` in
`lib/meta/shared.ts`); finish actions `guest-preview`/"Preview" → `preview_full_screen`, `guest-save`/"Save my menu" →
`save`, `guest-display`/"Show on my TV", Share, Download (all open the create-account sheet) →
`continue_create_account`. Confirm or change before go-live.

## Exactly what Meta receives
- Browser Pixel (after Allow): Meta's script sets `_fbp` (and `_fbc` from `fbclid`); the Pixel sees the page URL
  (incl. query) as any Pixel does; event name, the params above, eventID.
- Conversions API: `event_name`, `event_time` (s), `event_id`, `action_source: "website"`, `event_source_url`
  (origin + path, **query and fragment removed**), `user_data` = `client_ip_address`, `client_user_agent` (from the
  consenting request), `fbp`/`fbc` cookies when present (`fbc` built as `fb.1.<ms>.<fbclid>` if only the link has it,
  case preserved), and for CompleteRegistration only `external_id: [sha256(user_id)]`. `custom_data` allowlist only
  (`CUSTOM_ALLOWLIST`). `test_event_code` only when `META_TEST_EVENT_CODE` is set.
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

## Go-live (Francisco)
1. Approve the privacy-policy text (draft outside the repo) and publish it; it must name Meta before anything is on.
2. Put `META_CAPI_ACCESS_TOKEN` in Vercel as a secret (Preview first) — never in chat.
3. Confirm the completed-menu definition.
4. Preview with `META_TEST_EVENT_CODE`, check each pair deduplicates in Events Manager → Test events.
5. Then set the flags in Production (remove the test code). Rollback: unset both flags.
