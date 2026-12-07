import { useState } from 'react';
import type { SimController, Tool } from '../app/SimController';
import { TICKS_PER_SECOND } from '../sim/core/constants';
import {
  PIECE_INFO, TD_DIFFICULTY, TOWERS, ZTYPES, sellValue, waveList,
  type PieceKind, type TdDifficulty, type TowerKind, type ZType,
} from '../sim/game/td';
import { PRESETS } from './WorldControls';

const TOWER_KINDS: TowerKind[] = ['rifle', 'flame', 'grenade', 'sniper', 'tesla'];
const secs = (ticks: number) => `${Math.max(0, Math.ceil(ticks / TICKS_PER_SECOND))}s`;

/** Setup body for classic tower defence: difficulty and map size. */
export function TdSetupBody({ ctl, onClose }: { ctl: SimController; onClose: () => void }) {
  const [diff, setDiff] = useState<TdDifficulty>('normal');
  const cfg = ctl.sim.state.config;
  const [preset, setPreset] = useState(() => Math.max(0, PRESETS.findIndex((p) => p.size === cfg.size)));
  const [fresh, setFresh] = useState(false);
  return (
    <>
      <p className="muted">Zombies enter on one side of the map and walk the streets to the other side. Every one that gets through costs you lives. Block streets with walls to make them walk the long way round, and line the route with towers.</p>
      <ul className="how">
        <li><b>🧱 Walls</b> (💰5) go on streets. Drag to paint a line of them. You can never seal the road completely: there is always one way through, so use walls to make it long and twisty.</li>
        <li><b>Towers</b> go anywhere: on rooftops, in gardens, or on the street (then they block it like a wall).</li>
        <li>{TOWER_KINDS.map((k) => <span key={k} className="tw-chip" title={TOWERS[k].desc}>{TOWERS[k].icon} {TOWERS[k].name}</span>)}</li>
        <li><b>Earn money</b> for every kill and every wave you clear. Send the next wave early for a bonus.</li>
      </ul>
      <h4>Difficulty</h4>
      <div className="diff-cards">
        {(Object.keys(TD_DIFFICULTY) as TdDifficulty[]).map((d) => {
          const x = TD_DIFFICULTY[d];
          const best = ctl.tdBestScore(d);
          return (
            <button key={d} className={`diff-card ${diff === d ? 'active' : ''}`} onClick={() => setDiff(d)}>
              <b>{x.label}</b>
              <span>{x.waves} waves</span>
              <span>❤ {x.lives} lives</span>
              <span>💰 {x.money} to start</span>
              {best > 0 && <span className="best">🏆 Best {best}</span>}
            </button>
          );
        })}
      </div>
      <h4>Map size</h4>
      <div className="size-cards">
        {PRESETS.map((p, i) => (
          <button key={p.label} className={`diff-card ${preset === i ? 'active' : ''}`} onClick={() => setPreset(i)} title={p.hint}>
            <b>{p.label}</b><span>{p.size}×{p.size}</span><span className="muted">{i === 0 ? 'Short route' : i === 3 ? 'Very long route' : i === 2 ? 'Long route' : 'Medium route'}</span>
          </button>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} /> Play on a brand-new random town</label>
      <div className="row gap end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary big" onClick={() => { const p = PRESETS[preset]; ctl.startTd(diff, p.size, p.pop, fresh); onClose(); }}>Start ▶</button>
      </div>
      <div className="muted small">Starting builds a new map of that size. You can undo it from the pop-up.</div>
    </>
  );
}

function BuildBtn({ ctl, kind }: { ctl: SimController; kind: PieceKind }) {
  const td = ctl.sim.state.td!;
  const info = PIECE_INFO[kind];
  const active = ctl.tool === kind;
  const title = kind === 'wall' ? 'Block a street tile. Drag to paint several.' : TOWERS[kind].desc;
  return (
    <button className={`dbtn ${active ? 'active' : ''}`} disabled={!active && td.money < info.cost} title={title}
      onClick={() => ctl.setTool(active ? 'select' : (kind as Tool))}>
      <span className="ic">{info.icon}</span><span className="lb">{info.name}</span><span className="cost">💰{info.cost}</span>
    </button>
  );
}

/** In-game HUD for classic tower defence. */
export function TdHud({ ctl }: { ctl: SimController }) {
  const st = ctl.sim.state;
  const td = st.td!;
  const live = st.zombies.filter((z) => z.td).length;
  const next = td.wave < td.waves ? waveList(td, td.wave + 1) : [];
  const counts = next.reduce<Partial<Record<ZType, number>>>((m, t) => ((m[t] = (m[t] ?? 0) + 1), m), {});
  const early = td.nextWaveTick !== null ? Math.max(0, Math.floor((td.nextWaveTick - st.tick) / 10)) : 0;
  const lifeShare = td.lives / td.maxLives;
  return (
    <aside className="panel outbreak defense-hud td-hud">
      <div className="dh-head">
        <div><b>🧱 Tower Defense</b> <span className="muted small">{TD_DIFFICULTY[td.difficulty].label}</span></div>
        <span className="points" title="Money">💰 {td.money}</span>
      </div>
      <div className="td-stats">
        <span className={lifeShare < 0.34 ? 'bad' : ''} title="Lives: each zombie that gets through costs 1 (brutes 2, bosses 5)">❤ {td.lives}/{td.maxLives}</span>
        <span title="Wave">🌊 {td.wave}/{td.waves}</span>
        <span title="Zombies on the map">🧟 {live + td.queue.length}</span>
        <span title="Killed">🎯 {td.stats.kills}</span>
      </div>
      {td.outcome ? (
        <div className={`wave-box ${td.outcome.won ? 'won' : 'lost'}`}>{td.outcome.won ? '🏆 Victory!' : '☠ Defeat'} <a onClick={() => { ctl.showGameOver = true; ctl.notify(); }}>See results</a></div>
      ) : td.nextWaveTick !== null && td.wave < td.waves ? (
        <div className={`wave-box ${td.nextWaveTick - st.tick < 50 ? 'soon' : ''}`}>
          <div>🧟 Wave <b>{td.wave + 1}</b> in <b>{secs(td.nextWaveTick - st.tick)}</b>
            <button className="small-btn send" onClick={() => ctl.dispatch({ type: 'tdNextWave' })} title="Start it now and get bonus money for the time you skip">Send now +💰{early}</button>
          </div>
          <div className="wave-preview">{(Object.keys(counts) as ZType[]).map((t) => <span key={t} className={`zt zt-${t}`} title={`${ZTYPES[t].name}: ${ZTYPES[t].leak} ${ZTYPES[t].leak === 1 ? 'life' : 'lives'} if it gets through`}>{counts[t]}× {ZTYPES[t].name}</span>)}</div>
        </div>
      ) : (
        <div className="wave-box">🧟 Wave <b>{td.wave}</b> is coming through… {td.queue.length > 0 && <span className="muted">({td.queue.length} still to enter)</span>}</div>
      )}
      <h4>Build</h4>
      <div className="dgrid">
        <BuildBtn ctl={ctl} kind="wall" />
        {TOWER_KINDS.map((k) => <BuildBtn key={k} ctl={ctl} kind={k} />)}
      </div>
      <div className="muted small td-tip">{ctl.tool === 'wall' ? 'Drag across streets to paint walls. Right-drag moves the camera.' : 'Click a tower to upgrade or sell it.'}</div>
      <div className="row gap end"><button className="small-btn" onClick={() => { if (confirm('Give up and stop the game?')) ctl.quitTd(); }}>Give up</button></div>
    </aside>
  );
}

/** Inspector for a wall or tower. */
export function PieceInspector({ ctl, id }: { ctl: SimController; id: number }) {
  const td = ctl.sim.state.td;
  const p = td?.pieces.find((x) => x.id === id);
  if (!td || !p) return null;
  const over = !!td.outcome;
  const close = () => ctl.select(null);
  if (p.kind === 'wall') {
    return (
      <aside className="panel inspector piece-insp">
        <button className="close" onClick={close}>×</button>
        <div className="name">🧱 Wall</div>
        <div className="muted small">Blocks this street tile, so zombies have to walk round it.</div>
        <div className="row gap"><button disabled={over} onClick={() => ctl.dispatch({ type: 'tdSell', id })}>Remove +💰{sellValue(p)}</button></div>
      </aside>
    );
  }
  const spec = TOWERS[p.kind], L = p.level - 1;
  const up = p.level < 3 ? spec.upgrade[L] : null;
  const stat = (label: string, arr: number[], fmt: (v: number) => string = String) => (
    <div className="pstat"><span>{label}</span><b>{fmt(arr[L])}</b>{up !== null && arr[L + 1] !== arr[L] && <i>→ {fmt(arr[L + 1])}</i>}</div>
  );
  const perSec = (r: number) => `${(TICKS_PER_SECOND / r).toFixed(1)}/s`;
  return (
    <aside className="panel inspector piece-insp">
      <button className="close" onClick={close}>×</button>
      <div className="name">{spec.icon} {spec.name}</div>
      <div className="lvl-pips">{[1, 2, 3].map((i) => <span key={i} className={i <= p.level ? 'on' : ''}>★</span>)}<span className="muted small"> level {p.level}</span></div>
      <div className="muted small">{spec.desc}</div>
      <div className="pstats">
        {stat('Range', spec.range, (v) => `${v} tiles`)}
        {stat('Damage', spec.dmg)}
        {stat('Fire rate', spec.reload, perSec)}
        {p.kind === 'flame' && stat('Burn', spec.extra, (v) => `${(v * TICKS_PER_SECOND).toFixed(1)}/s`)}
        {p.kind === 'grenade' && stat('Blast', spec.extra, (v) => `${v} tiles`)}
        {p.kind === 'tesla' && stat('Chains to', spec.extra, (v) => `${v} zombies`)}
      </div>
      <div className="muted small">🎯 {p.kills} kill{p.kills === 1 ? '' : 's'} · 💥 {Math.round(p.damage)} damage dealt</div>
      <div className="row gap wrap">
        {up !== null && <button className="primary" disabled={over || td.money < up} onClick={() => ctl.dispatch({ type: 'tdUpgrade', id })}>⬆ Upgrade · 💰{up}</button>}
        <button disabled={over} onClick={() => ctl.dispatch({ type: 'tdSell', id })}>Sell +💰{sellValue(p)}</button>
      </div>
    </aside>
  );
}

export function TdGameOver({ ctl, onSetup }: { ctl: SimController; onSetup: () => void }) {
  const td = ctl.sim.state.td;
  if (!td?.outcome) return null;
  const o = td.outcome;
  const close = () => { ctl.showGameOver = false; ctl.notify(); };
  const best = ctl.tdBestScore(td.difficulty);
  const cfg = ctl.sim.state.config;
  return (
    <div className="modal-back" onClick={close}>
      <div className={`panel modal gameover ${o.won ? 'won' : 'lost'}`} onClick={(e) => e.stopPropagation()}>
        <div className="go-title">{o.won ? '🏆 Victory!' : '☠ They broke through'}</div>
        {o.won && <div className="stars">{[1, 2, 3].map((i) => <span key={i} className={i <= o.stars ? 'on' : ''}>★</span>)}</div>}
        <p>{o.won ? `You held off all ${o.waves} waves with ${o.lives} of ${o.maxLives} lives left.` : `Too many zombies got through on wave ${o.wave} of ${o.waves}.`}</p>
        <div className="go-stats">
          <div><b>{o.lives}</b><span>of {o.maxLives} lives</span></div>
          <div><b>{o.kills}</b><span>zombies killed</span></div>
          <div><b>{o.wave}</b><span>of {o.waves} waves</span></div>
          <div><b>{o.score}</b><span>score{o.won && o.score >= best ? ' · best!' : ''}</span></div>
        </div>
        <div className="row gap end">
          <button onClick={close}>Look around</button>
          <button onClick={() => { close(); onSetup(); }}>Change settings</button>
          <button className="primary" onClick={() => { close(); ctl.startTd(td.difficulty, cfg.size, cfg.population); }}>Play again</button>
        </div>
      </div>
    </div>
  );
}
