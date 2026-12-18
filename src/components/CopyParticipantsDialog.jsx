import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { fmtRange } from '../lib/format';
import { planRegistrationCopy } from '../../shared/registration-copy.js';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// "Add from another activity": pick a source activity, review its confirmed
// participants (all ticked), and add them to this activity as confirmed.
// People already registered here are shown but cannot be ticked.
export default function CopyParticipantsDialog({ activity, registrations, activities, loadSource, onCopy, onClose }) {
  const [sourceId, setSourceId] = useState('');
  const [source, setSource] = useState({ loading: false, error: '', people: [] });
  const [selected, setSelected] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const options = useMemo(() => activities
    .filter(item => String(item.id) !== String(activity.id))
    .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')) || String(a.title).localeCompare(String(b.title))), [activities, activity.id]);

  const here = useMemo(() => new Map(registrations.map(reg => [Number(reg.participant_id), reg.status])), [registrations]);

  useEffect(() => {
    function onKey(event) { if (event.key === 'Escape' && !saving) onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  async function chooseSource(value) {
    setSourceId(value);
    setError('');
    setQuery('');
    setSelected(new Set());
    if (!value) { setSource({ loading: false, error: '', people: [] }); return; }
    setSource({ loading: true, error: '', people: [] });
    try {
      const data = await loadSource(value);
      const people = (data.registrations || []).filter(reg => reg.status === 'confirmed');
      setSource({ loading: false, error: '', people });
      setSelected(new Set(people.map(reg => Number(reg.participant_id)).filter(id => !here.has(id))));
    } catch (loadError) {
      setSource({ loading: false, error: loadError.message || 'Could not load that activity.', people: [] });
    }
  }

  const addable = source.people.filter(reg => !here.has(Number(reg.participant_id)));
  const alreadyHere = source.people.length - addable.length;
  const plan = planRegistrationCopy({
    sourceConfirmedIds: source.people.map(reg => reg.participant_id),
    requestedIds: [...selected],
    targetRegistrations: registrations,
    capacity: activity.registration_capacity,
  });
  const visible = query
    ? source.people.filter(reg => `${reg.name} ${reg.email} ${reg.org || ''}`.toLowerCase().includes(query.toLowerCase()))
    : source.people;
  const allTicked = addable.length > 0 && addable.every(reg => selected.has(Number(reg.participant_id)));

  function toggle(id) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected(allTicked ? new Set() : new Set(addable.map(reg => Number(reg.participant_id))));
  }

  async function submit() {
    setSaving(true);
    setError('');
    try {
      await onCopy(Number(sourceId), plan.add);
    } catch (copyError) {
      setError(copyError.message || 'Could not add these participants.');
      setSaving(false);
    }
  }

  const capacityNote = plan.free == null ? '' : ` · ${plural(plan.free, 'place')} free of ${activity.registration_capacity}`;

  return (
    <div className="lexops-modal-backdrop" onMouseDown={e => e.target === e.currentTarget && !saving && onClose()}>
      <section className="lexops-modal lexops-modal-large" role="dialog" aria-modal="true" aria-labelledby="lexcopy-title">
        <div className="lexops-modal-head">
          <div><div className="lexops-kicker">Participants</div><h3 id="lexcopy-title">Add from another activity</h3></div>
          <button className="lexops-icon" onClick={onClose} disabled={saving} aria-label="Close"><X size={17} /></button>
        </div>

        <div className="lexops-form-grid">
          <label className="wide">
            <span>Copy confirmed participants from</span>
            <select className="lx-field" value={sourceId} onChange={e => chooseSource(e.target.value)} disabled={saving} autoFocus>
              <option value="">Choose an activity</option>
              {options.map(item => <option key={item.id} value={item.id}>{item.title} · {fmtRange(item)}</option>)}
            </select>
          </label>
        </div>
        {!options.length && <div className="lexops-empty-small">There are no other activities in this workspace yet.</div>}

        {sourceId && <div className="lexcopy-list" aria-busy={source.loading}>
          {source.loading && <div className="lexops-empty-small">Loading participants…</div>}
          {source.error && <div className="lexops-error" role="alert">{source.error}</div>}
          {!source.loading && !source.error && !source.people.length && <div className="lexops-empty-small">That activity has no confirmed participants.</div>}
          {!source.loading && source.people.length > 0 && <>
            <div className="lexcopy-tools">
              <label className="lexops-inline-check"><input type="checkbox" checked={allTicked} disabled={!addable.length || saving} onChange={toggleAll} /> {addable.length ? `All ${addable.length} not yet registered here` : 'Everyone is already registered here'}</label>
              {source.people.length > 8 && <div className="lexops-search"><Search size={14} aria-hidden="true" /><input className="lx-field" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter by name, email or organisation" aria-label="Filter participants" /></div>}
            </div>
            <div className="lexcopy-rows">
              {visible.map(reg => {
                const id = Number(reg.participant_id);
                const status = here.get(id);
                return (
                  <label className={`lexcopy-row${status ? ' is-skipped' : ''}`} key={reg.id}>
                    <input type="checkbox" checked={!status && selected.has(id)} disabled={Boolean(status) || saving} onChange={() => toggle(id)} />
                    <span><span className="lexops-person-name">{reg.name}</span><span className="lexops-person-meta">{reg.email}{reg.org ? ` · ${reg.org}` : ''}</span></span>
                    {status && <span className="lexcopy-skip">{status === 'confirmed' ? 'Already registered' : `Already here · ${status}`}</span>}
                  </label>
                );
              })}
              {!visible.length && <div className="lexops-empty-small">No participants match that filter.</div>}
            </div>
          </>}
        </div>}

        {sourceId && !source.loading && source.people.length > 0 && (
          <p className="lexcopy-summary" aria-live="polite">
            {plural(plan.add.length, 'person', 'people')} will be added as confirmed{alreadyHere ? ` · ${alreadyHere} skipped, already registered` : ''}{capacityNote}
          </p>
        )}
        {plan.overBy > 0 && <div className="lexops-error" role="alert">This activity has {plural(plan.free, 'free place')}. Untick {plural(plan.overBy, 'person', 'people')}, or raise the capacity in Settings.</div>}
        {error && <div className="lexops-error" role="alert">{error}</div>}

        <div className="lexops-modal-actions">
          <button className="lexops-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="lexops-primary" onClick={submit} disabled={saving || !plan.add.length || plan.overBy > 0}>
            {saving ? 'Adding…' : plan.add.length ? `Add ${plural(plan.add.length, 'participant')}` : 'Add participants'}
          </button>
        </div>
      </section>
    </div>
  );
}
