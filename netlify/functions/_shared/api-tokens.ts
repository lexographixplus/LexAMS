import { createHash, randomBytes } from 'node:crypto';
import { getPool } from './db';
import type { Tenant } from './tenant';

export const TOKEN_PREFIX = 'lexams_pat_';
export const TOKEN_EXPIRY_DAYS = [30, 90, 365];
export const MAX_ACTIVE_TOKENS = 10;
export const WRITE_ROLES = ['owner', 'admin', 'programme_manager', 'facilitator', 'me_officer'];

const TOKEN_PATTERN = /^lexams_pat_[A-Za-z0-9_-]{43}$/;

export type TokenScope = 'read' | 'write';
export type TokenIdentity = { tokenId: string; scope: TokenScope; expiresAt: Date; tenant: Tenant };

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function bearerToken(request: Request) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
  return match ? match[1] : null;
}

// Role comes from the live membership, so a demotion or removal takes effect
// on the next call rather than when the token expires.
export async function authenticateToken(token: string | null): Promise<TokenIdentity | null> {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const db = getPool();
  const result = await db.query(
    `select t.id, t.scope, t.expires_at, t.last_used_at, t.organization_id, om.role,
            o.name as organization_name, o.slug, o.logo_url,
            u.id as user_id, u.email, u.name as user_name, p.full_name
     from api_access_tokens t
     join organization_members om on om.organization_id=t.organization_id and om.user_id=t.user_id
     join organizations o on o.id=t.organization_id
     join users u on u.id=t.user_id
     left join profiles p on p.user_id=t.user_id
     where t.token_hash=$1 and t.revoked_at is null and t.expires_at > now()
     limit 1`,
    [hashToken(token)],
  );
  const row = result.rows[0];
  if (!row) return null;

  await db.query(
    `update api_access_tokens set last_used_at=now()
     where id=$1 and (last_used_at is null or last_used_at < now() - interval '1 minute')`,
    [row.id],
  );

  return {
    tokenId: row.id,
    scope: row.scope,
    expiresAt: new Date(row.expires_at),
    tenant: {
      user: { id: row.user_id, email: row.email, name: row.user_name },
      organization_id: row.organization_id,
      organization_name: row.organization_name,
      organization_logo_url: row.logo_url,
      profile_full_name: row.full_name,
      slug: row.slug,
      role: row.role,
    },
  };
}

export async function listTokens(tenant: Tenant) {
  const result = await getPool().query(
    `select id, name, token_prefix, scope, expires_at, last_used_at, created_at
     from api_access_tokens
     where organization_id=$1 and user_id=$2 and revoked_at is null and expires_at > now()
     order by created_at desc`,
    [tenant.organization_id, tenant.user.id],
  );
  return result.rows;
}

export async function createToken(tenant: Tenant, input: { name: string; scope: TokenScope; days: number }) {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const result = await getPool().query(
    `insert into api_access_tokens (organization_id,user_id,name,token_hash,token_prefix,scope,expires_at)
     values ($1,$2,$3,$4,$5,$6, now() + make_interval(days => $7::int))
     returning id, name, token_prefix, scope, expires_at, last_used_at, created_at`,
    [tenant.organization_id, tenant.user.id, input.name, hashToken(token), token.slice(0, TOKEN_PREFIX.length + 4), input.scope, input.days],
  );
  return { token, record: result.rows[0] };
}

export async function revokeToken(tenant: Tenant, id: string) {
  const result = await getPool().query(
    `update api_access_tokens set revoked_at=now()
     where id::text=$1 and organization_id=$2 and user_id=$3 and revoked_at is null returning id, name`,
    [id, tenant.organization_id, tenant.user.id],
  );
  return result.rows[0] || null;
}
