import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

async function source(path) {
  return readFile(new URL(`../${path}`, import.meta.url), 'utf8');
}

test('billing checkout is restricted to workspace owners and admins', async () => {
  const checkout = await source('netlify/functions/billing-checkout.ts');
  assert.match(checkout, /\['owner', 'admin'\]\.includes/);
  assert.match(checkout, /BILLING_ROLE_REQUIRED/);
  assert.match(checkout, /status: 403/);
});

test('public registration and check-in share an edge rate limit', async () => {
  const limiter = await source('netlify/edge-functions/public-api-rate-limit.js');
  assert.match(limiter, /public-registration/);
  assert.match(limiter, /public-checkin/);
  assert.match(limiter, /windowLimit:\s*120/);
  assert.match(limiter, /aggregateBy:\s*\['ip', 'domain'\]/);
});

test('contact submissions use persistent rate limiting', async () => {
  const contact = await source('netlify/functions/contact.ts');
  const helper = await source('netlify/functions/_shared/rate-limit.ts');
  assert.match(contact, /consumePublicRateLimit/);
  assert.match(contact, /status: 429/);
  assert.match(helper, /sha256/);
  assert.match(helper, /public_rate_limits/);
});

test('migration baseline cannot silently expand with new migrations', async () => {
  const migrate = await source('scripts/migrate-neon.mjs');
  assert.match(migrate, /LEGACY_BASELINE_LAST = '013_phase_2c_2e_narrative_reporting\.sql'/);
  assert.doesNotMatch(migrate, /migrations\.slice\(0, -1\)/);
});

test('release CI includes upgrade-path, audit, browser smoke and security scanning', async () => {
  const ci = await source('.github/workflows/lexams-v2-ci.yml');
  const smoke = await source('scripts/ci-db-smoke.sh');
  const browserSmoke = await source('scripts/browser-smoke.sh');
  const codeql = await source('.github/workflows/codeql.yml');
  const dependabot = await source('.github/dependabot.yml');
  assert.match(ci, /npm run db:smoke/);
  assert.match(ci, /npm audit --audit-level=high/);
  assert.match(ci, /npm run browser:smoke/);
  assert.match(smoke, /Existing Training/);
  assert.match(smoke, /018_certificate_recipient_snapshot\.sql/);
  assert.match(browserSmoke, /assert_app_page "\/app" "dashboard"/);
  assert.match(browserSmoke, /assert_app_page "\/app\/billing" "billing"/);
  assert.match(codeql, /github\/codeql-action\/analyze@v(?:3|4)/);
  assert.match(dependabot, /package-ecosystem: "npm"/);
});

test('build notes and raw codes never reach the workspace UI', async () => {
  const { readFile } = await import('node:fs/promises');
  const files = [
    'src/components/reporting/ActivityReportWorkspace.jsx',
    'src/components/planning/ActivityPlanningWorkspace.jsx',
    'src/pages/ActivityDetail.jsx',
  ];
  for (const file of files) {
    const text = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /Phase \d[A-Z]|V2 check-in/, `${file} shows internal build language`);
  }
  const assessments = await readFile(new URL('../src/pages/Assessments.jsx', import.meta.url), 'utf8');
  assert.match(assessments, /assessmentTypeLabel\(a\.assessment_type\)/);
});

test('the billing page reads the same subscription as the rest of the app', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../src/components/BillingPlan.jsx', import.meta.url), 'utf8');
  assert.match(text, /\?\? accessBilling\?\.subscription/);
});

test('certificates cannot be written through the generic data API', async () => {
  const data = await source('netlify/functions/data.ts');
  assert.match(data, /body\.operation !== 'select' && table === 'certificates'\)/);
  assert.match(data, /certificate workflow' \}, 403\)/);
});

test('the unused, race-prone next_cert_no RPC stays removed', async () => {
  await assert.rejects(source('netlify/functions/rpc.ts'), { code: 'ENOENT' });
  const api = await source('src/lib/api.js');
  assert.doesNotMatch(api, /\/api\/rpc/);
});

test('direct certificate issuing numbers the record inside one transaction', async () => {
  const mutate = await source('netlify/functions/mutate.ts');
  const issue = mutate.slice(mutate.indexOf("case 'issue_certificate'"));
  const begin = issue.indexOf("client.query('begin')");
  const insert = issue.indexOf('insert into certificates');
  const number = issue.indexOf('update certificates set cert_no');
  const commit = issue.indexOf("client.query('commit')");
  assert.ok(begin > -1 && begin < insert && insert < number && number < commit);
  assert.doesNotMatch(issue.slice(0, commit), /db\.query\('update certificates set cert_no/);
});
