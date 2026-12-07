import { useState } from 'react';
import type { SimController } from '../app/SimController';
import { hourOfDay, inHours, formatClock } from '../sim/core/clock';
import { buildingStory, type StoryLine } from '../sim/events/houseStory';
import { BuildingDefense } from './DefensePanel';

const KIND_LABEL: Record<string, string> = {
  house: 'House', apartment: 'Apartment block', hospital: 'Hospital', police: 'Police station', school: 'School',
  supermarket: 'Supermarket', warehouse: 'Warehouse', cafe: 'Café', diner: 'Diner', office: 'Office', shop: 'Shop', firestation: 'Fire station',
};

function Line({ ctl, line }: { ctl: SimController; line: StoryLine }) {
  const r = line.who.length ? ctl.sim.state.residents[line.who[0]] : null;
  return (
    <p className={`story-line ${line.tone}${r ? ' clickable' : ''}`} title={r ? `Inspect ${r.firstName}` : undefined}
      onClick={r ? () => ctl.select({ kind: 'resident', id: r.id }) : undefined}>{line.text}</p>
  );
}

export function BuildingInspector({ ctl, id }: { ctl: SimController; id: number }) {
  const [details, setDetails] = useState(false);
  const st = ctl.sim.state;
  const b = st.world.buildings[id];
  if (!b) return null;
  const story = buildingStory(st, b);
  const open = inHours(hourOfDay(st.tick), b.hours);
  const residents = st.residents.filter((r) => r.homeId === b.id);
  const staff = st.residents.filter((r) => r.workId === b.id);
  const boards = Math.round(b.barricade ?? 0);
  return (
    <aside className="panel inspector">
      <button className="close" onClick={() => ctl.select(null)}>×</button>
      <div className="name">{story.title}</div>
      <div className="muted">{story.title !== b.name ? `${b.name} · ` : ''}{KIND_LABEL[b.kind]} · {b.floors} floor{b.floors > 1 ? 's' : ''}</div>
      <div className="row gap">
        <span className={`chip mood ${story.moodTone}`}>{story.mood}</span>
        <span className="chip">👥 {b.occupants.length}/{b.capacity}</span>
        {b.hours && <span className={`chip ${open ? 'pos' : 'neg'}`}>{open ? 'Open' : 'Closed'}</span>}
        {boards > 0 && <span className="chip" title="How well the doors and windows are boarded up">🪵 {boards}%</span>}
      </div>

      <BuildingDefense ctl={ctl} id={id} />
      <h4>What's going on inside</h4>
      <div className="story">
        {story.lines.map((l, i) => <Line key={i} ctl={ctl} line={l} />)}
      </div>
      {story.away.length > 0 && (
        <>
          <h4>The rest of the family</h4>
          <div className="story">{story.away.map((l, i) => <Line key={i} ctl={ctl} line={l} />)}</div>
        </>
      )}
      {story.recent.length > 0 && (
        <>
          <h4>Recently here</h4>
          <ul className="mem timeline">
            {story.recent.slice(0, 8).map((e, i) => <li key={i}><span className="muted">{formatClock(e.tick).split('· ')[1]}</span> {e.text}</li>)}
          </ul>
        </>
      )}

      <button className="link-btn" onClick={() => setDetails(!details)}>{details ? '▾ Hide details' : '▸ Details: people, food & supplies'}</button>
      {details && (
        <>
          <div className="row gap">
            <span className={`chip ${b.accessible ? 'pos' : 'neg'}`}>{b.accessible ? 'Accessible' : 'Locked'}</span>
            {b.hours ? <span className="chip">{b.hours[0]}:00–{b.hours[1]}:00</span> : <span className="chip">Always open</span>}
          </div>
          <h4>Inside now</h4>
          <div className="rels">
            {b.occupants.length === 0 && <span className="muted">Nobody</span>}
            {b.occupants.slice(0, 16).map((oid) => { const o = st.residents[oid]; return <a key={oid} className="chip link" onClick={() => ctl.select({ kind: 'resident', id: oid })}>{o.firstName} {o.lastName}</a>; })}
          </div>
          <h4>Resources</h4>
          <div className="traits">
            <span className="chip">🍞 Food {b.resources.food}</span>
            <span className="chip">💊 Medicine {b.resources.medicine}</span>
            <span className="chip">🧰 Supplies {b.resources.supplies}</span>
          </div>
          {residents.length > 0 && (<><h4>Residents</h4><div className="rels">{residents.map((o) => <a key={o.id} className="chip link" onClick={() => ctl.select({ kind: 'resident', id: o.id })}>{o.firstName} {o.lastName}</a>)}</div></>)}
          {staff.length > 0 && (<><h4>{b.kind === 'school' ? 'Staff & students' : 'Staff'}</h4><div className="rels">{staff.map((o) => <a key={o.id} className="chip link" onClick={() => ctl.select({ kind: 'resident', id: o.id })}>{o.firstName} · {o.occupation}</a>)}</div></>)}
        </>
      )}
    </aside>
  );
}
