# Player never goes blank (PAN-41, player build `2026-12-03.3`)

Symptom: a board tab left open for hours, then shown again, had lost its picture while the ticker kept scrolling.

Cause: the picture on a single-picture screen is painted from a signed Supabase link that lives 1 hour (`URL_TTL_SECONDS`).
The player never read it again, so nothing ever refreshed it. When the browser dropped its decoded copy during a long
sleep and had to read the link again, the link answered 400 and the stage went black. Nothing in the player noticed
(a CSS background has no error event).

What the player does now (public/player.html, all client side, no API change):
- Moves the picture on screen to a copy held in this browser (a blob URL) once it has been shown, with no visible change
  (both are fully loaded first; the identical picture keeps its stacking, so a board's video zone stays above it).
- A remote link is trusted for 25 minutes; older ones are re-read before they are drawn. Links are refreshed every 20 minutes.
- A slide that is already on the stage is not redrawn when its slide time comes round again.
- A swap keeps the old picture underneath until the new one proves it can be read, and puts the old one back if not.
- A watchdog (every 5 s, and on visibilitychange/pageshow/focus/online) repaints an empty stage from the local copy, reads
  the picture once a minute, and asks the server for fresh links when one cannot be read.
- A page that wakes after more than a minute (a sleeping tab or computer) re-checks the stage and polls at once.
- A single picture whose link died asks the server again as if nothing was shown (`v=` empty), which returns a fresh link.
- Failed loads retry with growing waits (2, 4, 8 ... 30 s); the last good picture stays up the whole time.

Tests: `node scripts/simulate-player-stability.mjs` (virtual clock, part of `npm run test:player`).
