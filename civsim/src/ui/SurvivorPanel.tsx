import { useEffect, useRef, useState } from 'react';
import type { SimController } from '../app/SimController';
import { TICKS_PER_HOUR } from '../sim/core/constants';
import { formatClock } from '../sim/core/clock';
import { STAT_IDS, STAT_INFO, stat, type StatId, type Stats } from '../sim/agents/stats';
import { isAlive } from '../sim/outbreak/outbreak';
import {
  BACKGROUNDS, FLAWS, ORDERS, RESCUE_HOURS, STAT_BASE, STAT_MAX, STAT_POINTS, SV_DIFFICULTY, previewOdds, survivorScore,
  type Background, type Choice, type Flaw, type Household, type SurvivorSetup, type SvDifficulty, type SvOrder,
} from '../sim/game/survivor';
import { PRESETS } from './WorldControls';

const PRESSURE_SECONDS = 12;
const pct = (c: number) => `${Math.round(c * 100)}%`;
const NAMES = ['Sam', 'Robin', 'Jordan', 'Alex', 'Casey', 'Morgan', 'Riley', 'Jamie', 'Quinn', 'Avery', 'Rowan', 'Sasha'];
const base = (): Stats => ({ cooperation: STAT_BASE, valor: STAT_BASE, physical: STAT_BASE, wits: STAT_BASE, nerve: STAT_BASE });
const spent = (s: Stats) => STAT_IDS.reduce((a, k) => a + s[k] - STAT_BASE, 0);

// ------------------------------------------------------------------ character creation

export function SurvivorSetupBody({ ctl, onClose }: { ctl: SimController; onClose: () => void }) {
  const last = ctl.lastSv?.setup;
  const [name, setName] = useState(last?.name ?? NAMES[Math.floor(Math.random() * NAMES.length)]);
  const [age, setAge] = useState(last?.age ?? 32);
  const [household, setHousehold] = useState<Household>(last?.household ?? 'family');
  const [background, setBackground] = useState<Background>(last?.background ?? 'nurse');
  const [flaw, setFlaw] = useState<Flaw>(last?.flaw ?? 'none');
  const [stats, setStats] = useState<Stats>(last?.stats ?? { cooperation: 50, valor: 50, physical: 50, wits: 50, nerve: 50 });
  const [difficulty, setDifficulty] = useState<SvDifficulty>(last?.difficulty ?? 'outbreak');
  const cfg = ctl.sim.state.config;
  const [preset, setPreset] = useState(() => Math.max(0, PRESETS.findIndex((p) => p.size === 96)));
  const [fresh, setFresh] = useState(false);
  const [pressure, setPressure] = useState(ctl.pressure);
  const budget = STAT_POINTS + FLAWS[flaw].points;
  const left = budget - spent(stats);
  const odds = previewOdds({ stats, background, flaw });
  const bump = (k: StatId, d: number) => setStats((s) => {
    const v = Math.max(STAT_BASE, Math.min(STAT_MAX, s[k] + d));
    if (v > s[k] && budget - spent(s) < v - s[k]) return s;
    return { ...s, [k]: v };
  });
  const randomise = () => {
    const s = base(); let pts = budget;
    while (pts >= 5) { const k = STAT_IDS[Math.floor(Math.random() * 5)]; if (s[k] + 5 <= STAT_MAX) { s[k] += 5; pts -= 5; } }
    setStats(s);
  };
  const start = () => {
    const setup: SurvivorSetup = { name: name.trim() || 'Alex', age, household, background, flaw, stats, difficulty };
    const p = PRESETS[preset];
    ctl.startSurvivor(setup, p ? { size: p.size, population: p.pop } : { size: cfg.size, population: cfg.population }, fresh, pressure);
    onClose();
  };
  return (
    <div className="sv-setup">
      <p className="muted">You are one person in a town that doesn't know yet what's coming. The town lives on its own. When something happens to you, the game stops and asks what you do. Your stats decide the odds.</p>
      <h4>Who are you?</h4>
      <div className="row gap sv-who">
        <label>Name <input value={name} maxLength={18} onChange={(e) => setName(e.target.value)} /></label>
        <label>Age <b>{age}</b><input type="range" min={18} max={75} value={age} onChange={(e) => setAge(Number(e.target.value))} /></label>
      </div>
      <div className="row gap">
        {([['alone', '🧍 Live alone'], ['couple', '👫 With a partner'], ['family', '👨‍👩‍👧 With family']] as [Household, string][]).map(([k, l]) => (
          <button key={k} className={household === k ? 'primary' : ''} onClick={() => setHousehold(k)}>{l}</button>
        ))}
      </div>
      <h4>Background</h4>
      <div className="sv-cards">
        {(Object.keys(BACKGROUNDS) as Background[]).map((k) => (
          <button key={k} className={`diff-card ${background === k ? 'active' : ''}`} onClick={() => setBackground(k)} title={BACKGROUNDS[k].desc}>
            <b>{BACKGROUNDS[k].icon} {BACKGROUNDS[k].name}</b><span>{BACKGROUNDS[k].desc}</span>
          </button>
        ))}
      </div>
      <h4>A flaw <span className="muted small">(optional, +10 points)</span></h4>
      <div className="sv-cards four">
        {(Object.keys(FLAWS) as Flaw[]).map((k) => (
          <button key={k} className={`diff-card ${flaw === k ? 'active' : ''}`} onClick={() => setFlaw(k)} title={FLAWS[k].desc}>
            <b>{FLAWS[k].icon} {FLAWS[k].name}</b><span>{FLAWS[k].desc}</span>
          </button>
        ))}
      </div>
      <h4>Stats <span className={`sv-points ${left < 0 ? 'bad' : left === 0 ? 'done' : ''}`}>{left} points left</span>
        <button className="small-btn" onClick={randomise}>🎲 Random</button>
        <button className="small-btn" onClick={() => setStats(base())}>Reset</button>
      </h4>
      <div className="charsheet sv-stats">
        {STAT_IDS.map((k) => (
          <div key={k} className="cs-row sv-row" title={STAT_INFO[k].desc}>
            <span className="cs-l">{STAT_INFO[k].icon} {STAT_INFO[k].name}</span>
            <div className="track"><div className="fill" style={{ width: `${stats[k]}%`, background: STAT_INFO[k].color }} /></div>
            <span className="sv-pm">
              <button onClick={(e) => bump(k, e.shiftKey ? -15 : -5)} disabled={stats[k] <= STAT_BASE}>−</button>
              <b className="num">{stats[k]}</b>
              <button onClick={(e) => bump(k, e.shiftKey ? 15 : 5)} disabled={stats[k] >= STAT_MAX || left < 5}>+</button>
            </span>
          </div>
        ))}
        <div className="sv-statdesc muted small">{STAT_IDS.map((k) => <div key={k}>{STAT_INFO[k].icon} {STAT_INFO[k].desc}</div>)}</div>
      </div>
      <div className="sv-odds">
        <span title="Odds of putting a zombie down in a fight">👊 Fight {pct(odds.fight)}</span>
        <span title="Odds of outrunning a zombie">🏃 Run {pct(odds.run)}</span>
        <span title="Odds of hiding from a zombie">🫥 Hide {pct(odds.hide)}</span>
        <span title="Chance of freezing when one comes at you" className={odds.freeze > 0.2 ? 'bad' : ''}>🧊 Freeze {pct(odds.freeze)}</span>
      </div>
      <h4>The outbreak</h4>
      <div className="diff-cards">
        {(Object.keys(SV_DIFFICULTY) as SvDifficulty[]).map((d) => {
          const best = ctl.svBestScore(d);
          return (
            <button key={d} className={`diff-card ${difficulty === d ? 'active' : ''}`} onClick={() => setDifficulty(d)}>
              <b>{SV_DIFFICULTY[d].label}</b><span>{SV_DIFFICULTY[d].desc}</span>{best > 0 && <span className="best">🏆 Best {best}</span>}
            </button>
          );
        })}
      </div>
      <h4>Town size</h4>
      <div className="size-cards">
        {PRESETS.map((p, i) => (
          <button key={p.label} className={`diff-card ${preset === i ? 'active' : ''}`} onClick={() => setPreset(i)} title={p.hint}><b>{p.label}</b><span>{p.pop} people</span></button>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={pressure} onChange={(e) => setPressure(e.target.checked)} /> ⏱ Pressure mode: {PRESSURE_SECONDS} seconds to decide, or you do the worst thing</label>
      <label className="check"><input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} /> Play on a brand-new random town</label>
      <div className="row gap end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary big" disabled={left < 0} onClick={start}>{left > 0 ? `Start (${left} points unspent) ▶` : 'Start ▶'}</button>
      </div>
      <div className="muted small">Survive {RESCUE_HOURS / 24} days after the first zombie appears and the army arrives. Starting resets the town to morning of day 1.</div>
    </div>
  );
}

// ------------------------------------------------------------------ the HUD

function Bar({ v, color, label, title }: { v: number; color: string; label: string; title: string }) {
  return (
    <div className="sv-bar" title={title}>
      <span>{label}</span>
      <div className="track"><div className="fill" style={{ width: `${Math.max(0, Math.min(100, v))}%`, background: color }} /></div>
    </div>
  );
}

export function SurvivorHud({ ctl }: { ctl: SimController }) {
  const st = ctl.sim.state;
  const sv = st.survivor!;
  const me = st.residents[sv.playerId];
  const [journal, setJournal] = useState(false);
  const alive = isAlive(me);
  const where = me.state === 'inside' && me.insideId !== null ? `Inside ${st.world.buildings[me.insideId].name}`
    : me.targetBuilding !== null && me.state === 'walking' ? `${me.running ? 'Running' : 'Walking'} to ${st.world.buildings[me.targetBuilding].name}` : 'Out in the street';
  const hoursLeft = sv.spawned ? Math.max(0, Math.ceil((sv.spawnAt + RESCUE_HOURS * TICKS_PER_HOUR - st.tick) / TICKS_PER_HOUR)) : null;
  const bitten = !!me.infection && !!st.pathogens[me.infection.pathogen]?.traits.zombify;
  const { score } = survivorScore(st, sv, null);
  const bg = BACKGROUNDS[sv.setup.background];
  return (
    <aside className="panel outbreak defense-hud sv-hud">
      <div className="dh-head">
        <div><b>🧍 {me.firstName} {me.lastName}</b> <span className="muted small">{me.age} · {bg.icon} {bg.name}</span></div>
        <span className="points" title="Score so far">⭐ {score}</span>
      </div>
      <div className="sv-where">{alive ? `📍 ${where}` : me.condition === 'zombie' ? '🧟 Turned' : '🕯 Dead'}{sv.hiddenUntil > st.tick && alive ? ' · 🫥 hiding' : ''}</div>
      {bitten && <div className="sv-warn">🩸 {me.infection!.stage === 'sick' ? 'The fever has started.' : 'Bitten. It will take hold soon.'}</div>}
      <div className="sv-bars">
        <Bar v={me.needs.health} color="#5ad17a" label="❤" title={`Health ${Math.round(me.needs.health)}`} />
        <Bar v={100 - me.needs.hunger} color="#f4c84a" label="🍞" title={`Fed ${Math.round(100 - me.needs.hunger)} (starving below 15)`} />
        <Bar v={me.needs.energy} color="#6aa8ff" label="⚡" title={`Energy ${Math.round(me.needs.energy)}`} />
        <Bar v={me.needs.fear} color="#ef7b5b" label="😨" title={`Fear ${Math.round(me.needs.fear)}`} />
      </div>
      <div className="sv-statline">
        {STAT_IDS.map((k) => <span key={k} title={`${STAT_INFO[k].name}: ${STAT_INFO[k].desc}`}>{STAT_INFO[k].icon} {Math.round(stat(me, k))}</span>)}
      </div>
      <div className="sv-time muted small">
        {!sv.spawned ? 'An ordinary morning…' : hoursLeft !== null ? `🪖 The army arrives in ${hoursLeft}h` : ''}
      </div>
      {sv.family.length > 0 && <>
        <h4>Family</h4>
        <div className="sv-family">
          {sv.family.map((id) => {
            const o = st.residents[id];
            const rel = me.relationships.find((x) => x.id === id);
            const bit = !!o.infection && !!st.pathogens[o.infection.pathogen]?.traits.zombify;
            const status = o.condition === 'dead' ? '🕯 dead' : o.condition === 'zombie' ? '🧟 turned' : bit ? '🩸 bitten'
              : o.state === 'inside' && o.insideId === me.insideId ? '🏠 with you' : o.state === 'inside' && o.insideId !== null ? `🏢 at ${st.world.buildings[o.insideId].name}` : '🚶 outside';
            return (
              <div key={id} className="sv-fam" onClick={() => ctl.select({ kind: 'resident', id }, true)} title="Follow them">
                <span>{o.firstName} <span className="muted small">{rel?.kind ?? ''}{o.ageGroup === 'child' ? `, ${o.age}` : ''}</span></span>
                <span className="small">{status}</span>
              </div>
            );
          })}
        </div>
      </>}
      {alive && !sv.outcome && <>
        <h4>Do something</h4>
        <div className="sv-orders">
          {(Object.keys(ORDERS) as SvOrder[]).filter((o) => o !== 'family' || sv.family.length).map((o) => (
            <button key={o} onClick={() => ctl.svOrder(o)} title={ORDERS[o].desc}>{ORDERS[o].icon} {ORDERS[o].label}</button>
          ))}
        </div>
      </>}
      {sv.last && st.tick - sv.last.tick < TICKS_PER_HOUR * 2 && <div className={`sv-last ${sv.last.good === true ? 'good' : sv.last.good === false ? 'bad' : ''}`}>{sv.last.text}</div>}
      <div className="row gap sv-foot">
        <button className="small-btn" onClick={() => ctl.findMe()}>📍 Find me</button>
        <button className="small-btn" onClick={() => setJournal(!journal)}>📓 Journal ({sv.journal.length})</button>
        {sv.outcome ? <button className="small-btn" onClick={() => { ctl.showSvEnd = true; ctl.notify(); }}>See ending</button>
          : <button className="small-btn" onClick={() => { if (confirm('Give up this character?')) ctl.quitSurvivor(); }}>Give up</button>}
      </div>
      {journal && (
        <div className="sv-journal">
          {sv.journal.length === 0 && <div className="muted small">Nothing has happened yet.</div>}
          {sv.journal.slice().reverse().map((j, i) => (
            <div key={i} className={`sv-j ${j.good === true ? 'good' : j.good === false ? 'bad' : ''}`}>
              <span className="muted small">{formatClock(j.tick)}</span> <b>{j.icon} {j.title}</b>
              <div className="small">{j.picked} → {j.outcome}</div>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

// ------------------------------------------------------------------ the choice

export function ChoiceCard({ ctl }: { ctl: SimController }) {
  const c = ctl.sim.state.survivor?.pending as Choice | null | undefined;
  const picked = useRef(-1);
  const [, force] = useState(0);
  const pressure = ctl.pressure;
  useEffect(() => {
    if (!c || !pressure) return;
    const iv = setInterval(() => force((n) => n + 1), 100);
    return () => clearInterval(iv);
  }, [c, pressure]);
  const pick = (id: string) => { if (!c || picked.current === c.id) return; picked.current = c.id; ctl.svChoose(id); };
  useEffect(() => {
    if (!c) return;
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= c.options.length) {
        const o = c.options[n - 1];
        e.stopImmediatePropagation(); e.preventDefault();
        if (!o.locked) pick(o.id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  if (!c) return null;
  const left = pressure ? Math.max(0, PRESSURE_SECONDS - (performance.now() - ctl.choiceShownAt) / 1000) : null;
  if (left !== null && left <= 0 && picked.current !== c.id) {
    const fb = c.options.find((o) => o.fallback && !o.locked) ?? c.options.find((o) => !o.locked);
    if (fb) setTimeout(() => pick(fb.id), 0);
  }
  return (
    <div className="modal-back sv-choice-back">
      <div className={`panel modal sv-choice k-${c.kind}`}>
        <div className="sv-c-title"><span className="sv-c-icon">{c.icon}</span>{c.title}</div>
        <div className="muted small">{formatClock(c.tick)}</div>
        <p className="sv-c-text">{c.text}</p>
        {left !== null && <div className="sv-timer"><div style={{ width: `${(left / PRESSURE_SECONDS) * 100}%` }} /></div>}
        <div className="sv-options">
          {c.options.map((o, i) => (
            <button key={o.id} className={`sv-opt ${o.locked ? 'locked' : ''}`} disabled={!!o.locked} onClick={() => pick(o.id)}>
              <span className="sv-key">{i + 1}</span>
              <span className="sv-oi">{o.icon}</span>
              <span className="sv-ob">
                <b>{o.label}</b>
                <span className="small">{o.locked ? `🔒 ${o.locked}` : o.detail}</span>
                {o.stats && !o.locked && <span className="sv-ostats">{o.stats.map((k) => <i key={k} title={STAT_INFO[k].name}>{STAT_INFO[k].icon}</i>)}</span>}
              </span>
              {o.chance !== undefined && !o.locked && (
                <span className={`sv-odds-pill ${o.chance >= 0.65 ? 'good' : o.chance < 0.4 ? 'bad' : ''}`}>{pct(o.chance)}</span>
              )}
            </button>
          ))}
        </div>
        <div className="muted small">Press 1–{c.options.length} to choose. The town waits for you{pressure ? '… but not for long' : ''}.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the ending

export function SurvivorEnd({ ctl, onSetup }: { ctl: SimController; onSetup: () => void }) {
  const st = ctl.sim.state, sv = st.survivor;
  if (!sv?.outcome) return null;
  const o = sv.outcome;
  const me = st.residents[sv.playerId];
  const won = o.ending === 'rescued' || o.ending === 'cleared';
  const close = () => { ctl.showSvEnd = false; ctl.notify(); };
  const { parts } = survivorScore(st, sv, o.ending);
  const best = ctl.svBestScore(sv.setup.difficulty);
  const keyMoments = sv.journal.filter((j) => j.good !== null).slice(-6);
  return (
    <div className="modal-back" onClick={close}>
      <div className={`panel modal gameover sv-end ${won ? 'won' : o.ending === 'walked' ? 'walked' : 'lost'}`} onClick={(e) => e.stopPropagation()}>
        <div className="go-title">{won ? '🪖' : o.ending === 'walked' ? '🚶' : o.ending === 'turned' ? '🧟' : '🕯'} {o.title}</div>
        <div className="muted">{me.firstName} {me.lastName}, {me.age} · {BACKGROUNDS[sv.setup.background].name}</div>
        <p>{o.text}</p>
        {o.badges.length > 0 && <div className="sv-badges">{o.badges.map((b) => <span key={b}>{b}</span>)}</div>}
        <div className="sv-score">
          {parts.filter(([, v]) => v !== 0).map(([k, v]) => <div key={k}><span>{k}</span><b className={v < 0 ? 'bad' : ''}>{v > 0 ? '+' : ''}{v}</b></div>)}
          <div className="total"><span>Score{o.score >= best ? ' · best!' : ''}</span><b>{o.score}</b></div>
        </div>
        {keyMoments.length > 0 && (
          <div className="sv-moments">
            {keyMoments.map((j, i) => <div key={i} className={j.good ? 'good' : 'bad'}>{j.icon} {j.picked}: {j.outcome}</div>)}
          </div>
        )}
        <div className="row gap end">
          <button onClick={close}>Look around</button>
          <button onClick={() => { close(); onSetup(); }}>New character</button>
          {ctl.lastSv && <button className="primary" onClick={() => { close(); ctl.startSurvivor(ctl.lastSv!.setup, ctl.lastSv!.size, true, ctl.pressure); }}>Play again ▶</button>}
        </div>
      </div>
    </div>
  );
}
