-- Personal access tokens for the LexAMS MCP server (/api/mcp).
-- Only a SHA-256 hash is stored; the token itself is shown once on creation.
-- The membership foreign key removes a member's tokens when they leave.
create table if not exists api_access_tokens (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  name text not null,
  token_hash text not null unique,
  token_prefix text not null,
  scope text not null default 'read' check (scope in ('read','write')),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organization_id, user_id)
    references organization_members(organization_id, user_id) on delete cascade
);

create index if not exists idx_api_access_tokens_member
  on api_access_tokens (organization_id, user_id, created_at desc);
