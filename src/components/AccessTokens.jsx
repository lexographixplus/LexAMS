import { useEffect, useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';

async function api(body) {
  const response = await fetch('/api/access-tokens', body ? {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  } : { credentials: 'include' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Could not complete the request.');
  return data;
}

const shortDate = value => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const BLANK = { name: '', scope: 'read', days: 90 };

export default function AccessTokens({ style, onToast }) {
  const [tokens, setTokens] = useState(null);
  const [canWrite, setCanWrite] = useState(false);
  const [form, setForm] = useState(BLANK);
  const [created, setCreated] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const address = `${window.location.origin}/api/mcp`;

  useEffect(() => {
    let active = true;
    api().then(data => {
      if (!active) return;
      setTokens(data.tokens);
      setCanWrite(data.canWrite);
    }).catch(problem => active && setError(problem.message));
    return () => { active = false; };
  }, []);

  async function run(work) {
    setBusy(true);
    setError('');
    try { await work(); } catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }

  function create(event) {
    event.preventDefault();
    run(async () => {
      const data = await api({ action: 'create', ...form });
      setCreated(data.token);
      setTokens(current => [data.record, ...(current || [])]);
      setForm(BLANK);
    });
  }

  function revoke(token) {
    if (!window.confirm(`Revoke "${token.name}"? Any assistant using it loses access immediately.`)) return;
    run(async () => {
      await api({ action: 'revoke', id: token.id });
      setTokens(current => current.filter(item => item.id !== token.id));
      setCreated('');
      onToast('Token revoked');
    });
  }

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      onToast('Copied');
    } catch {
      onToast('Could not copy. Select the text and copy it instead.');
    }
  }

  const label = { display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 6 };
  const code = { fontFamily: 'ui-monospace, monospace', fontSize: 12, overflowWrap: 'anywhere' };

  return (
    <section style={style} aria-labelledby="access-tokens-title">
      <div id="access-tokens-title" style={{ fontSize: 16, fontWeight: 700 }}>AI assistant access</div>
      <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '6px 0 0', lineHeight: 1.6 }}>
        Connect an assistant such as Claude to this workspace with a personal access token. It acts as you, with your role. It cannot delete records, send email, issue certificates or change billing.
      </p>
      <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '10px 0 0' }}>Server address: <span style={code}>{address}</span></p>

      {created && (
        <div role="status" style={{ marginTop: 16, padding: 14, borderRadius: 'var(--radius-md)', background: '#F4FBF6', color: '#1B6A3A', fontSize: 13, lineHeight: 1.5 }}>
          <strong>Copy this token now. It will not be shown again.</strong>
          <div style={{ ...code, margin: '8px 0 10px' }}>{created}</div>
          <button type="button" className="lx-btn lx-btn-secondary lx-btn-small" onClick={() => copy(created)}><Copy size={14} /> Copy token</button>
        </div>
      )}

      <form onSubmit={create} style={{ marginTop: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14, alignItems: 'end' }}>
        <div>
          <label htmlFor="token-name" style={label}>Token name</label>
          <input id="token-name" className="lx-field" required maxLength={80} placeholder="Claude on my laptop" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} style={{ width: '100%' }} />
        </div>
        <div>
          <label htmlFor="token-scope" style={label}>Access</label>
          <select id="token-scope" className="lx-field" value={form.scope} onChange={event => setForm({ ...form, scope: event.target.value })} style={{ width: '100%' }}>
            <option value="read">Read only</option>
            {canWrite && <option value="write">Read and edit</option>}
          </select>
        </div>
        <div>
          <label htmlFor="token-days" style={label}>Expires after</label>
          <select id="token-days" className="lx-field" value={form.days} onChange={event => setForm({ ...form, days: Number(event.target.value) })} style={{ width: '100%' }}>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
            <option value={365}>1 year</option>
          </select>
        </div>
        <button type="submit" disabled={busy} className="lx-btn lx-btn-primary"><Plus size={15} /> Create token</button>
      </form>

      {error && <p role="alert" style={{ fontSize: 13, color: '#B3261E', margin: '12px 0 0' }}>{error}</p>}

      {tokens?.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '18px 0 0', padding: 0 }}>
          {tokens.map(token => (
            <li key={token.id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '12px 0', borderTop: '1px solid var(--border-default)', fontSize: 13 }}>
              <div style={{ minWidth: 0 }}>
                <strong style={{ overflowWrap: 'anywhere' }}>{token.name}</strong>
                <div style={{ color: 'var(--text-secondary)', marginTop: 3 }}>
                  {token.scope === 'write' ? 'Read and edit' : 'Read only'} · expires {shortDate(token.expires_at)} · {token.last_used_at ? `last used ${shortDate(token.last_used_at)}` : 'never used'}
                </div>
              </div>
              <button type="button" disabled={busy} className="lx-btn lx-btn-secondary lx-btn-small" onClick={() => revoke(token)} aria-label={`Revoke ${token.name}`}><Trash2 size={14} /> Revoke</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
