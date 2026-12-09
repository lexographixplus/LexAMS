// Workspace search over the records the app has already loaded, so results are
// instant and need no new endpoint. When workspaces outgrow loading everything
// up front, this is the one place to swap in a server-side search.

const PER_GROUP = 5;

function matches(query, ...fields) {
  return fields.some(field => String(field || '').toLowerCase().includes(query));
}

export function buildResults(query, data = {}, pages = []) {
  const q = String(query || '').trim().toLowerCase();
  const pageResults = pages.map(page => ({
    id: `page-${page.to}`, kind: 'Go to', label: page.label, hint: '', to: page.to, icon: page.icon,
  }));
  if (!q) return pageResults.slice(0, 8);

  const participantsById = new Map((data.participants || []).map(p => [p.id, p]));
  const out = [];
  const push = items => out.push(...items.slice(0, PER_GROUP));

  push(pageResults.filter(page => matches(q, page.label)));
  push((data.activities || []).filter(a => matches(q, a.title, a.venue, a.facilitator)).map(a => ({
    id: `activity-${a.id}`, kind: 'Activity', label: a.title,
    hint: [a.venue, a.start_date].filter(Boolean).join(' · '), to: `/app/activities/${a.id}`,
  })));
  push((data.participants || []).filter(p => matches(q, p.name, p.email, p.org, p.phone)).map(p => ({
    id: `participant-${p.id}`, kind: 'Participant', label: p.name,
    hint: [p.email, p.org].filter(Boolean).join(' · '), to: '/app/participants', state: { search: p.name },
  })));
  push((data.certificates || []).filter(c => matches(q, c.cert_no, participantsById.get(c.participant_id)?.name)).map(c => ({
    id: `certificate-${c.id}`, kind: 'Certificate', label: c.cert_no,
    hint: participantsById.get(c.participant_id)?.name || '', to: '/app/certificates',
  })));
  push((data.surveys || []).filter(s => matches(q, s.title)).map(s => ({
    id: `survey-${s.id}`, kind: 'Survey', label: s.title, hint: s.status || '', to: '/app/surveys',
  })));
  push((data.assessments || []).filter(a => matches(q, a.title)).map(a => ({
    id: `assessment-${a.id}`, kind: 'Assessment', label: a.title, hint: a.status || '', to: '/app/assessments',
  })));
  return out;
}
