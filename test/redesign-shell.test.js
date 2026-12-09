import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildResults } from '../src/lib/workspaceSearch.js';

const source = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const data = {
  activities: [{ id: 7, title: 'Digital Marketing Bootcamp', venue: 'Banjul', start_date: '2026-12-08' }],
  participants: [
    { id: 1, name: 'Aminata Ceesay', email: 'aminata@example.gm', org: 'GTSC' },
    { id: 2, name: 'Lamin Touray', email: 'lamin@example.gm', org: 'Gamcel' },
  ],
  certificates: [{ id: 9, cert_no: 'LEX-2026-0214', participant_id: 2 }],
  surveys: [{ id: 3, title: 'Bootcamp feedback', status: 'open' }],
  assessments: [],
};
const pages = [{ to: '/app', label: 'Dashboard' }, { to: '/app/certificates', label: 'Certificates' }];

test('workspace search lists pages when the query is empty', () => {
  assert.deepEqual(buildResults('', data, pages).map(r => r.to), ['/app', '/app/certificates']);
});

test('workspace search finds activities, people and certificates by their own fields', () => {
  const kinds = query => buildResults(query, data, pages).map(r => `${r.kind}:${r.label}`);
  assert.deepEqual(kinds('bootcamp'), ['Activity:Digital Marketing Bootcamp', 'Survey:Bootcamp feedback']);
  assert.deepEqual(kinds('gamcel'), ['Participant:Lamin Touray']);
  assert.deepEqual(kinds('0214'), ['Certificate:LEX-2026-0214']);
  // A certificate is also found by its recipient's name.
  assert.ok(kinds('lamin').includes('Certificate:LEX-2026-0214'));
});

test('workspace search sends people to a pre-filtered participant list', async () => {
  const [hit] = buildResults('aminata', data, pages);
  assert.equal(hit.to, '/app/participants');
  assert.deepEqual(hit.state, { search: 'Aminata Ceesay' });
  const participants = await source('src/pages/Participants.jsx');
  assert.match(participants, /useState\(\(\) => location\.state\?\.search \|\| ''\)/);
});

test('the workspace shell carries no inline styles beyond the plan meter width', async () => {
  const layout = await source('src/components/AppLayout.jsx');
  const inline = layout.match(/style=\{\{/g) || [];
  assert.equal(inline.length, 1);
  assert.match(layout, /style=\{\{ width: `\$\{used\}%` \}\}/);
  assert.doesNotMatch(layout, /<style>/);
});

test('navigation is grouped by job and no longer shows record counts', async () => {
  const layout = await source('src/components/AppLayout.jsx');
  for (const label of ['Run', 'Engage', 'Insights', 'Admin']) assert.match(layout, new RegExp(`label: '${label}'`));
  assert.doesNotMatch(layout, /counts\[/);
});

test('workspace titles use Inter while certificates and wordmarks keep a serif', async () => {
  const css = await source('src/index.css');
  assert.match(css, /--font-display: 'Inter'/);
  assert.match(css, /--font-serif: 'Merriweather'/);
  for (const file of ['src/components/CertificatePreview.jsx', 'src/pages/public/CertificatePublic.jsx']) {
    const text = await source(file);
    assert.doesNotMatch(text, /--font-display/, `${file} should keep the certificate serif`);
  }
  const shell = await source('src/shell.css');
  assert.match(shell, /\.lx-side-wordmark \{\n  font-family: var\(--font-heading\)/);
});

test('a finished activity lists unfinished tasks as left open, not overdue', async () => {
  const { isActivityClosed } = await import('../shared/planning.js');
  assert.equal(isActivityClosed({ status: 'Completed' }), true);
  assert.equal(isActivityClosed({ status: 'Ongoing' }), false);
  assert.equal(isActivityClosed({}), false);
  const pulse = await source('src/components/planning/ActivityOperationalPulse.jsx');
  assert.match(pulse, /isActivityClosed\(activity\)[\s\S]*left open/);
});

test('activity Planning and Report tabs open with a slim header', async () => {
  const planning = await source('src/components/planning/ActivityPlanningWorkspace.jsx');
  const report = await source('src/components/reporting/ActivityReportWorkspace.jsx');
  assert.match(planning, /<h3>Activity plan<\/h3>/);
  assert.match(report, /<h3>Activity report<\/h3>/);
  assert.doesNotMatch(planning + report, /Plan, deliver and document in one place|Build the report while the activity happens/);
});

test('reports open on the report itself, not a hero and tile wall', async () => {
  const reports = await source('src/pages/ReportsWorkspace.jsx');
  assert.doesNotMatch(reports, /lex-report-hero|Programme intelligence/);
  assert.match(reports, /<h1>Reports<\/h1>/);
  assert.match(reports, /<details className="lex-report-filters"/);
  const wrapper = await source('src/pages/Reports.jsx');
  assert.doesNotMatch(wrapper, /Need a narrative activity report/);
});

test('certificates lead with completion certificates and keep awards one tab away', async () => {
  const page = await source('src/pages/Certificates.jsx');
  assert.match(page, /<h1>Certificates<\/h1>/);
  assert.match(page, /\{tab === 'awards' && <AwardsRecognitionPanel embedded \/>\}/);
  // An activity's "Give award" link must still open the awards tab.
  assert.match(page, /award\(Activity\|Participant\)=/);
});

test('survey and assessment lists count responses per item', async () => {
  const { summariseSurveyResponses, summariseAssessmentSubmissions } = await import('../src/lib/responseSummary.js');
  const counts = summariseSurveyResponses([{ survey_id: 1 }, { survey_id: 1 }, { survey_id: 2 }]);
  assert.equal(counts.get(1), 2);
  assert.equal(counts.get(2), 1);
  const stats = summariseAssessmentSubmissions([
    { assessment_id: 5, passed: true, submitted_at: '2026-08-01' },
    { assessment_id: 5, passed: false, submitted_at: '2026-08-01' },
    { assessment_id: 5, passed: true, submitted_at: null },
  ]);
  assert.deepEqual(stats.get(5), { count: 2, passed: 1 });
});

test('attendance is set with explicit choices, not by cycling', async () => {
  const detail = await source('src/pages/ActivityDetail.jsx');
  assert.doesNotMatch(detail, /cycleAttendance/);
  assert.match(detail, /\['present', 'late', 'absent'\]\.map/);
  const comms = await source('src/pages/Communications.jsx');
  assert.match(comms, /<h1>Communications<\/h1>/);
});

test('the Today panel finds activities running today and counts check-ins for that day', async () => {
  const { todaysActivities } = await import('../src/lib/todayPanel.js');
  const activities = [
    { id: 1, title: 'Bootcamp', status: 'ongoing', start_date: '2026-12-08', end_date: '2026-12-10', sessions: 3 },
    { id: 2, title: 'Past clinic', status: 'completed', start_date: '2026-12-09', end_date: '2026-12-09', sessions: 1 },
    { id: 3, title: 'Next week', status: 'upcoming', start_date: '2026-12-16', sessions: 1 },
  ];
  const attendance = [
    { activity_id: 1, participant_id: 'a', session_label: 'Day 2', status: 'present' },
    { activity_id: 1, participant_id: 'b', session_label: 'Day 2', status: 'absent' },
    { activity_id: 1, participant_id: 'c', session_label: 'Day 1', status: 'present' },
  ];
  const rows = todaysActivities({ activities, attendance, getRegistered: () => ['a', 'b', 'c'], today: '2026-12-09' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sessionLabel, 'Day 2');
  assert.equal(rows[0].checkedIn, 1);
  assert.equal(rows[0].registered, 3);
});

test('share links show a short form but copy the full link', async () => {
  const { shortLink } = await import('../src/lib/shareLink.js');
  assert.equal(shortLink('https://lexams.app/register/3f9a2c81d0e94b7a'), 'lexams.app/register/3f9a2c…');
  assert.equal(shortLink('https://lexams.app/join'), 'lexams.app/join');
  const detail = await source('src/pages/ActivityDetail.jsx');
  assert.match(detail, /copyToClipboard\(regLink/);
  assert.match(detail, /\?session=|get\('session'\)/);
});

test('Team and Settings use the standard page header and responsive grids', async () => {
  for (const file of ['src/pages/Team.jsx', 'src/pages/Settings.jsx']) {
    const page = await source(file);
    assert.match(page, /className="lx-page-head"/, file);
    assert.doesNotMatch(page, /gridTemplateColumns: 'repeat\(|gridTemplateColumns: isPro/, file);
  }
  const css = await source('src/index.css');
  assert.doesNotMatch(css, /\.lexams-ui-settings h2|\.lexams-ui-team h2/);
});

test('the check-in page shows the date once and the form first', async () => {
  const page = await source('src/pages/public/AttendancePublic.jsx');
  assert.equal((page.match(/<PublicCard\b/g) || []).length, 1);
  assert.match(page, /lex-checkin-status/);
});
