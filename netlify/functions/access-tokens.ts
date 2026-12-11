import type { Config } from '@netlify/functions';
import { createToken, listTokens, MAX_ACTIVE_TOKENS, revokeToken, TOKEN_EXPIRY_DAYS, WRITE_ROLES } from './_shared/api-tokens';
import { getPool } from './_shared/db';
import { isPreviewDeployment, previewReadOnlyResponse } from './_shared/preview';
import { requireTenant, type Tenant } from './_shared/tenant';

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

async function audit(tenant: Tenant, action: string, id: string, metadata: Record<string, unknown>) {
  await getPool().query(
    `insert into audit_log (organization_id,user_id,action,entity_type,entity_id,metadata)
     values ($1,$2,$3,'api_access_token',$4,$5::jsonb)`,
    [tenant.organization_id, tenant.user.id, action, id, JSON.stringify(metadata)],
  );
}

// Signed-in browser sessions only: an access token cannot mint or revoke tokens.
export default async (request: Request) => {
  if (isPreviewDeployment(request)) return previewReadOnlyResponse();
  try {
    const tenant = await requireTenant(request);
    if (!tenant) return json({ error: 'Unauthorized.' }, 401);
    const canWrite = WRITE_ROLES.includes(tenant.role);

    if (request.method === 'GET') return json({ tokens: await listTokens(tenant), canWrite });

    const body = await request.json().catch(() => ({})) as any;

    if (body.action === 'create') {
      const name = String(body.name || '').trim().slice(0, 80);
      const scope = body.scope === 'write' ? 'write' : 'read';
      const days = Number(body.days);
      if (!name) return json({ error: 'Give the token a name.' }, 400);
      if (!TOKEN_EXPIRY_DAYS.includes(days)) return json({ error: 'Choose a valid expiry.' }, 400);
      if (scope === 'write' && !canWrite) return json({ error: 'Your role is read-only, so your tokens must be too.' }, 403);
      if ((await listTokens(tenant)).length >= MAX_ACTIVE_TOKENS) {
        return json({ error: `You can have up to ${MAX_ACTIVE_TOKENS} active tokens. Revoke one first.` }, 409);
      }
      const created = await createToken(tenant, { name, scope, days });
      await audit(tenant, 'api_token.created', created.record.id, { name, scope, days });
      return json(created, 201);
    }

    if (body.action === 'revoke') {
      const revoked = await revokeToken(tenant, String(body.id || ''));
      if (!revoked) return json({ error: 'Token not found.' }, 404);
      await audit(tenant, 'api_token.revoked', revoked.id, { name: revoked.name });
      return json({ revoked: revoked.id });
    }

    return json({ error: 'Unsupported action.' }, 400);
  } catch (error) {
    console.error('Access token request failed', error);
    return json({ error: 'Could not complete the request.' }, 500);
  }
};

export const config: Config = { path: '/api/access-tokens', method: ['GET', 'POST'] };
