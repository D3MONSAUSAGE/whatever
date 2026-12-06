import type { SimController } from '../app/SimController';
import { hourOfDay, inHours } from '../sim/core/clock';

const KIND_LABEL: Record<string, string> = {
  house: 'House', apartment: 'Apartment block', hospital: 'Hospital', police: 'Police station', school: 'School',
  supermarket: 'Supermarket', warehouse: 'Warehouse', cafe: 'Café', diner: 'Diner', office: 'Office', shop: 'Shop', firestation: 'Fire station',
};

export function BuildingInspector({ ctl, id }: { ctl: SimController; id: number }) {
  const st = ctl.sim.state;
  const b = st.world.buildings[id];
  if (!b) return null;
  const open = inHours(hourOfDay(st.tick), b.hours);
  const residents = st.residents.filter((r) => r.homeId === b.id);
  const staff = st.residents.filter((r) => r.workId === b.id);
  return (
    <aside className="panel inspector">
      <button className="close" onClick={() => ctl.select(null)}>×</button>
      <div className="name">{b.name}</div>
      <div className="muted">{KIND_LABEL[b.kind]} · {b.floors} floor{b.floors > 1 ? 's' : ''} · {b.w}×{b.d} tiles</div>
      <div className="row gap">
        <span className={`chip ${open ? 'pos' : 'neg'}`}>{b.hours ? (open ? 'Open' : 'Closed') : 'Always open'}</span>
        {b.hours && <span className="chip">{b.hours[0]}:00–{b.hours[1]}:00</span>}
        <span className={`chip ${b.accessible ? 'pos' : 'neg'}`}>{b.accessible ? 'Accessible' : 'Locked'}</span>
      </div>
      <h4>Occupancy</h4>
      <div className="bar"><span>Inside</span><div className="track"><div className="fill" style={{ width: `${Math.min(100, (b.occupants.length / b.capacity) * 100)}%`, background: '#6aa8ff' }} /></div><span className="num">{b.occupants.length}/{b.capacity}</span></div>
      <div className="rels">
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
    </aside>
  );
}
