import { useRef } from 'react';
import type { SimController } from '../app/SimController';
import { storageIsPersistent } from '../app/saves';
import { WorldControls } from './WorldControls';

const SLOTS = [
  { slot: 'quick', name: 'Quick save' },
  { slot: 's1', name: 'Slot 1' },
  { slot: 's2', name: 'Slot 2' },
  { slot: 's3', name: 'Slot 3' },
];

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

export function GamePanel({ ctl, onClose }: { ctl: SimController; onClose: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const cp = ctl.checkpoint;
  const auto = ctl.saves.find((s) => s.slot === 'auto');
  const act = (fn: () => void) => () => { fn(); onClose(); };

  const row = (slot: string, name: string, canSave = true) => {
    const m = ctl.saves.find((s) => s.slot === slot);
    return (
      <div key={slot} className="slot">
        <div className="slot-info">
          <b>{name}</b>
          {m ? <div className="muted small">{m.seed} · {m.clock} · 👥 {m.alive}{m.zombies ? ` · 🧟 ${m.zombies}` : ''}{m.dead ? ` · 💀 ${m.dead}` : ''} · {ago(m.savedAt)}</div>
             : <div className="muted small">Empty</div>}
        </div>
        <div className="slot-btns">
          {canSave && <button onClick={() => void ctl.saveSlot(slot, name)}>Save</button>}
          <button disabled={!m} onClick={() => { void ctl.loadSlot(slot); onClose(); }}>Load</button>
          {canSave && m && <button className="del" title="Delete" onClick={() => ctl.removeSlot(slot)}>🗑</button>}
        </div>
      </div>
    );
  };

  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel modal">
        <button className="close" onClick={onClose}>×</button>
        <div className="name">🏙 Town &amp; saves</div>

        <h4>Build a new town</h4>
        <WorldControls key={ctl.generation} ctl={ctl} onDone={onClose} />

        <h4>Start over</h4>
        <div className="reset-grid">
          <button disabled={!cp} onClick={act(() => ctl.rewind())} title="Back to just before you released the first disease — replay the scenario differently">
            <span className="big">⏪</span><b>Rewind outbreak</b>
            <span className="muted small">{cp ? `Back to ${cp.clock.split('· ')[1] ?? cp.clock}, before the first disease` : 'Available once a disease is released'}</span>
          </button>
          <button onClick={act(() => ctl.restart())} title="Same town and people, back to day 1">
            <span className="big">↺</span><b>Restart town</b>
            <span className="muted small">Same town &amp; people, day 1, no diseases</span>
          </button>
          <button onClick={act(() => { const seed = Math.random().toString(36).slice(2, 8); ctl.newWorld({ ...ctl.sim.state.config, seed }); ctl.showToast(`New town: ${seed}`); })}>
            <span className="big">🎲</span><b>New random town</b>
            <span className="muted small">Different streets and residents</span>
          </button>
        </div>
        <div className="muted small">You can always undo a reset or load from the message that pops up.</div>

        <h4>Saves</h4>
        {SLOTS.map((s) => row(s.slot, s.name))}
        {row('auto', 'Autosave', false)}
        {!auto && <div className="muted small">The game autosaves every minute while running.</div>}

        <h4>File</h4>
        <div className="row">
          <button onClick={() => ctl.exportFile()}>⬇ Export to file</button>
          <button onClick={() => file.current?.click()}>⬆ Load from file</button>
          <input ref={file} type="file" accept=".json,application/json" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) { void ctl.importFile(f); onClose(); } e.target.value = ''; }} />
        </div>
        {!storageIsPersistent() && <div className="warn small">This page can't use browser storage, so saves only last until you close it. Use Export to keep them.</div>}
        <div className="muted small keys">Ctrl/⌘+S quick save · T opens this menu</div>
      </div>
    </div>
  );
}

export function ToastView({ ctl }: { ctl: SimController }) {
  const t = ctl.toast;
  if (!t) return null;
  return (
    <div key={t.id} className={`panel toast ${t.kind}`}>
      {t.text}
      {t.action && <button className="primary" onClick={() => { t.action!.run(); }}>{t.action.label}</button>}
    </div>
  );
}
