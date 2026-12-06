import { useState } from 'react';
import type { SimController } from '../app/SimController';
import type { SimEvent } from '../sim/core/types';
import { formatClock } from '../sim/core/clock';
import { townName } from '../sim/events/stories';

const ICON: Record<string, string> = { family: '👪', barricade: '🪵', story: '⭐', fire: '🔥', god: '✨', world: '🌦', mutation: '🧬', outbreak: '☣' };

function iconFor(e: SimEvent) {
  if (e.kind === 'outbreak') {
    if (/broke into/.test(e.text)) return '💥';
    if (/stopped a zombie|holds the door/.test(e.text)) return '🛡';
    if (/turned into/.test(e.text)) return '🧟';
    if (/died of/.test(e.text)) return '🕯';
  }
  if (e.kind === 'world' && /Blackout|Power/.test(e.text)) return '⚡';
  return ICON[e.kind] ?? '•';
}

type Tab = 'highlights' | 'heroes' | 'papers';

export function StoriesPanel({ ctl, onClose }: { ctl: SimController; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('highlights');
  const [onlyStories, setOnlyStories] = useState(false);
  const st = ctl.sim.state;
  return (
    <aside className="panel stories">
      <button className="close" onClick={onClose}>×</button>
      <div className="name">📖 Stories of {townName(st.config.seed)}</div>
      <div className="seg tabs">
        <button className={tab === 'highlights' ? 'active' : ''} onClick={() => setTab('highlights')}>Highlights</button>
        <button className={tab === 'heroes' ? 'active' : ''} onClick={() => setTab('heroes')}>Heroes</button>
        <button className={tab === 'papers' ? 'active' : ''} onClick={() => setTab('papers')}>📰 Papers {st.story.days.length ? `(${st.story.days.length})` : ''}</button>
      </div>
      {tab === 'highlights' && <Highlights ctl={ctl} only={onlyStories} setOnly={setOnlyStories} />}
      {tab === 'heroes' && <Heroes ctl={ctl} />}
      {tab === 'papers' && <Papers ctl={ctl} />}
    </aside>
  );
}

function Highlights({ ctl, only, setOnly }: { ctl: SimController; only: boolean; setOnly: (v: boolean) => void }) {
  const st = ctl.sim.state;
  const feed = st.story.feed.filter((e) => !only || e.kind === 'story').slice(-80).reverse();
  return (
    <>
      <label className="toggle"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Big moments only</label>
      {!feed.length && <div className="muted small empty-note">Nothing has happened yet. Start an outbreak, a fire or a storm from ☣ Outbreak and the stories will write themselves.</div>}
      <div className="feed">
        {feed.map((e, i) => {
          const actor = e.actors[0] !== undefined ? st.residents[e.actors[0]] : undefined;
          return (
            <div key={`${e.tick}-${i}`} className={`feed-row k-${e.kind}`}>
              <span className="feed-icon">{iconFor(e)}</span>
              <div className="feed-text">
                <div>{e.text}</div>
                <div className="muted small">{formatClock(e.tick)}</div>
              </div>
              {e.x !== undefined && (
                <button className="jump" title={actor && actor.condition !== 'dead' ? `Go there and follow ${actor.firstName}` : 'Go there'}
                  onClick={() => ctl.jumpTo(e.x!, e.z!, actor && actor.condition !== 'dead' && actor.condition !== 'zombie' ? actor.id : null)}>📍</button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Heroes({ ctl }: { ctl: SimController }) {
  const st = ctl.sim.state;
  const status = (id: number) => {
    const r = st.residents[id];
    return r.condition === 'dead' ? ' 🕯' : r.condition === 'zombie' ? ' 🧟' : '';
  };
  const top = (f: (id: number) => number, n = 5) => st.residents.map((r) => ({ r, v: f(r.id) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, n);
  const pick = (id: number) => { const r = st.residents[id]; ctl.select({ kind: 'resident', id }, r.condition !== 'dead' && r.state !== 'inside'); };
  const board = (title: string, hint: string, rows: { r: (typeof st.residents)[number]; v: number }[], unit: string) => (
    <div className="board">
      <h4>{title} <span className="muted small">{hint}</span></h4>
      {!rows.length && <div className="muted small">Nobody yet</div>}
      {rows.map(({ r, v }, i) => (
        <div key={r.id} className="board-row" onClick={() => pick(r.id)}>
          <span className="rank">{['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`}</span>
          <span className="who">{r.firstName} {r.lastName}{status(r.id)}</span>
          <b>{v} {unit}</b>
        </div>
      ))}
    </div>
  );
  const zombies = [...st.zombies].filter((z) => z.bites > 0).sort((a, b) => b.bites - a.bites).slice(0, 3);
  return (
    <div className="heroes">
      {board('🛡 Zombie stoppers', 'fought one off and won', top((id) => st.residents[id].feats.stopped), 'stopped')}
      {board('🚪 Door holders', 'kept the zombies out', top((id) => st.residents[id].feats.held), 'held')}
      {board('🦠 Super-spreaders', 'passed a disease on', top((id) => st.residents[id].feats.spread), 'infected')}
      <div className="board">
        <h4>🧟 Most dangerous zombies</h4>
        {!zombies.length && <div className="muted small">None yet</div>}
        {zombies.map((z) => {
          const was = z.fromResident !== null ? st.residents[z.fromResident] : null;
          return (
            <div key={z.id} className="board-row" title="Go there and follow it" onClick={() => ctl.followZombie(z.id)}>
              <span className="rank">🧟</span><span className="who">{was ? `Once ${was.firstName} ${was.lastName}` : 'From out of town'}</span><b>{z.bites} bitten</b>
            </div>
          );
        })}
      </div>
      <div className="board">
        <h4>🧫 Patient zero</h4>
        {!st.pathogens.length && <div className="muted small">No diseases yet</div>}
        {st.pathogens.map((p) => {
          const r = p.patientZero !== null ? st.residents[p.patientZero] : null;
          return (
            <div key={p.id} className="board-row" onClick={() => r && pick(r.id)}>
              <span className="rank" style={{ color: `#${p.color.toString(16).padStart(6, '0')}` }}>●</span>
              <span className="who">{p.name}</span><b>{r ? `${r.firstName} ${r.lastName}${status(r.id)}` : 'came from outside'}</b>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Papers({ ctl }: { ctl: SimController }) {
  const days = ctl.sim.state.story.days;
  if (!days.length) return <div className="muted small empty-note">The first edition of the Gazette comes out at midnight. Speed up time to read it sooner.</div>;
  return (
    <div className="papers">
      {[...days].reverse().map((d) => (
        <button key={d.day} className="paper-row" onClick={() => { ctl.paperDay = d.day; ctl.notify(); }}>
          <b>Day {d.day}</b>
          <span className="muted small">{d.deaths + d.turned ? `${d.deaths + d.turned} lost · ` : ''}{d.infections ? `${d.infections} infected · ` : ''}{d.alive}/{d.population} alive</span>
        </button>
      ))}
    </div>
  );
}
