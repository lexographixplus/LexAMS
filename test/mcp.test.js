import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const source = path => readFile(new URL(path, root), 'utf8');

async function toolSources() {
  const folder = 'netlify/functions/_shared/mcp/tools/';
  const names = await readdir(new URL(folder, root));
  return Promise.all(names.map(name => source(folder + name)));
}

test('access tokens are stored hashed and can expire or be revoked', async () => {
  const migration = await source('db/migrations/017_api_access_tokens.sql');
  const tokens = await source('netlify/functions/_shared/api-tokens.ts');
  assert.match(migration, /token_hash text not null unique/);
  assert.match(migration, /expires_at timestamptz not null/);
  assert.match(migration, /references organization_members\(organization_id, user_id\) on delete cascade/);
  assert.match(tokens, /revoked_at is null and t\.expires_at > now\(\)/);
  assert.match(tokens, /join organization_members/);
});

test('the MCP endpoint refuses previews and authenticates before handling a request', async () => {
  const endpoint = await source('netlify/functions/mcp.ts');
  const preview = endpoint.indexOf('isPreviewDeployment(request)');
  const auth = endpoint.indexOf('authenticateToken(bearerToken(request))');
  const rate = endpoint.indexOf('consumePublicRateLimit(new Request');
  const handled = endpoint.indexOf('handler.fetch(request)');
  assert.ok(preview > 0 && preview < auth && auth < rate && rate < handled);
});

test('bearer tokens are accepted only by the MCP endpoint', async () => {
  const folder = 'netlify/functions/';
  for (const name of await readdir(new URL(folder, root))) {
    if (!name.endsWith('.ts') || name === 'mcp.ts') continue;
    assert.doesNotMatch(await source(folder + name), /authenticateToken|attachTenant/, name);
  }
});

test('MCP tools cannot delete, email, issue certificates or decide approvals', async () => {
  const all = (await toolSources()).join('\n');
  assert.doesNotMatch(all, /action: '(delete_|issue_certificate|review_approval|regenerate)/);
  assert.doesNotMatch(all, /from '[^']*(awards|certificate-delivery|billing-checkout|team)'/);
  assert.match(all, /reg_open: false/);
  assert.match(all, /status: 'draft'/);
});

test('every MCP tool that calls a write handler is marked as a write tool', async () => {
  for (const file of await toolSources()) {
    for (const block of file.split("tool('lexams_").slice(1)) {
      const name = block.slice(0, block.indexOf("'"));
      if (/call\((mutate|createParticipant|operations)|post\(|create\('/.test(block)) assert.match(block, /write: '(create|update)'/, name);
    }
  }
});
