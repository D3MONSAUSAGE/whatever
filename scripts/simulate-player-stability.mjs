// PAN-41 "never blank": scenarios for a player tab that stays open for hours, sleeps in the background, and wakes up
// with its saved links expired (Supabase signed links live 1 hour). Virtual clock, fresh player per scenario.
// Run: node scripts/simulate-player-stability.mjs     (PLAYER_HTML=<file> runs the same checks on another copy)
import { createPlayer, report } from "./player-harness.mjs";

const R = report();
const MIN = 60_000, HOUR = 60 * MIN;
const img = (n, ms = 8000) => ({ mediaId: n, url: `https://cdn.test/${n}.jpg`, durationMs: ms, kind: "image" });
const playlist = (items) => ({ id: "p1", transition: "none", playbackMode: "auto", items });
// Longest time (virtual ms) the stage showed nothing a viewer could see, sampled on every timer.
function blankTime(p, ms, hidden = false) {
  let last = p.now, blank = 0;
  p.run(ms, (t) => { if (p.paintBlank()) blank += t - last; last = t; });
  return blank;
}

for (const cache of [true, false]) {
  const kind = cache ? "Chrome/Edge (saved copies)" : "older TV browser (no saved copies)";
  const mk = (setup) => { const p = createPlayer({ cache }); p.S.linkTtlMs = HOUR; setup(p); p.boot(); p.run(20_000); return p; };

  // 1. One picture assigned to the screen, tab open for 5 hours. Links expire after 1 hour; then the browser drops the
  //    decoded picture (tab was in the background) and must paint it again.
  {
    const p = mk((q) => { q.S.url = "https://cdn.test/board.jpg"; });
    p.run(5 * HOUR);
    R.check(`[${kind}] single picture: 5 hours later it is still painted, not blank`, !p.paintBlank(), p.shown());
    p.fire("document", "visibilitychange");
    p.run(2 * MIN);
    R.check(`[${kind}] single picture: still painted after the tab is shown again`, !p.paintBlank(), p.shown());
  }

  // 2. Same, but the tab is frozen (no timer runs for 5 hours) and wakes up.
  {
    const p = mk((q) => { q.S.url = "https://cdn.test/board.jpg"; });
    p.setHidden(true);
    p.freeze(5 * HOUR);
    p.setHidden(false);
    const blank = blankTime(p, 3 * MIN);
    R.check(`[${kind}] single picture, tab frozen 5 hours: painted again within a minute of waking`, !p.paintBlank() && blank <= MIN, `blank ${Math.round(blank / 1000)}s, shown ${p.shown()}`);
  }

  // 2b. The computer slept (no visibility event at all): timers simply stopped for 5 hours.
  {
    const p = mk((q) => { q.S.url = "https://cdn.test/board.jpg"; });
    p.freeze(5 * HOUR);
    const blank = blankTime(p, 3 * MIN);
    R.check(`[${kind}] single picture, computer asleep 5 hours (no tab event): painted again within a minute`, !p.paintBlank() && blank <= MIN, `blank ${Math.round(blank / 1000)}s`);
  }

  // 3. A single-slide playlist (loops itself every 8 seconds), tab frozen for 3 hours.
  {
    const p = mk((q) => { q.S.playlist = playlist([img("board", 8000)]); });
    p.watchBlank(true);
    p.setHidden(true);
    p.freeze(3 * HOUR);
    p.setHidden(false);
    const blank = blankTime(p, 3 * MIN);
    R.check(`[${kind}] one-slide playlist, tab frozen 3 hours: painted again within a minute of waking`, !p.paintBlank() && blank <= MIN, `blank ${Math.round(blank / 1000)}s, shown ${p.shown()}`);
    R.check(`[${kind}] one-slide playlist: the stage is never empty (no frame with nothing on it)`, p.blank === 0, p.blank);
  }

  // 4. Several slides, tab frozen 3 hours.
  {
    const p = mk((q) => { q.S.playlist = playlist([img("a"), img("b"), img("c")]); });
    p.setHidden(true);
    p.freeze(3 * HOUR);
    p.setHidden(false);
    const blank = blankTime(p, 3 * MIN);
    R.check(`[${kind}] three slides, tab frozen 3 hours: painted again within a minute of waking`, !p.paintBlank() && blank <= MIN, `blank ${Math.round(blank / 1000)}s`);
  }

  // 5. A picture whose link is already dead when a slide comes round must never replace the good one.
  {
    const p = mk((q) => { q.S.playlist = playlist([img("a", 5000), img("b", 5000)]); });
    p.S.linkTtlMs = 40 * MIN; // shorter than the real hour: links must be renewed by polls, on time
    const blank = blankTime(p, 30 * MIN);
    R.check(`[${kind}] links living 40 minutes: the viewer sees a picture at least 99% of the time`, blank < 30 * MIN * 0.01, `${Math.round(blank / 1000)}s blank`);
  }

  // 6. Server unreachable for 2 hours while the tab sleeps: the picture stays, and content returns when it is back.
  {
    const p = mk((q) => { q.S.url = "https://cdn.test/board.jpg"; });
    p.S.online = false;
    p.setHidden(true); p.freeze(2 * HOUR); p.setHidden(false);
    p.run(2 * MIN);
    const stillUp = p.visible().length > 0;
    p.S.online = true; p.fire("window", "online");
    p.run(2 * MIN);
    R.check(`[${kind}] offline for 2 hours: the last picture is still on the stage, and painted after the network is back`, stillUp && !p.paintBlank(), p.shown());
  }
}

// 7. A video playing must be left alone by the new checks: sleeping and waking restarts it no more often than the
//    same time awake does, and nothing is drawn on top of it.
{
  const run = (sleep) => {
    const p = createPlayer({ cache: true });
    p.S.playlist = playlist([{ mediaId: "v", url: "https://cdn.test/v.mp4?dur=600000", durationMs: 0, kind: "video" }]);
    p.boot(); p.run(30_000);
    if (sleep) { p.setHidden(true); p.run(30 * MIN); p.setHidden(false); } else p.run(30 * MIN);
    p.run(3 * MIN);
    return p;
  };
  const awake = run(false), slept = run(true);
  R.check("video: after a long sleep the video is on top, restarted no more than when awake, no errors", slept.visible().some((k) => k === "va" || k === "vb") && slept.stats.videoStarts <= awake.stats.videoStarts + 1 && slept.errors.length === 0, `awake ${awake.stats.videoStarts}, slept ${slept.stats.videoStarts}`);
}

// 8. Nothing leaks: saved copies are released, timers stay bounded, no exceptions.
{
  const p = createPlayer({ cache: true });
  p.S.linkTtlMs = HOUR;
  p.S.playlist = playlist([img("a", 5000), img("b", 5000)]);
  p.boot(); p.run(10_000);
  let maxTimers = 0;
  p.run(24 * HOUR, () => { if (p.timers > maxTimers) maxTimers = p.timers; });
  R.check("24 hours: no exceptions", p.errors.length === 0, p.errors.slice(0, 2).join("|"));
  R.check("24 hours: timers stay bounded", maxTimers < 12, maxTimers);
  R.check("24 hours: at most a handful of saved copies alive (none leaked)", p.live() <= 6, p.live());
}

R.done();
