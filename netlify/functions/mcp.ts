import type { Config } from '@netlify/functions';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { authenticateToken, bearerToken, type TokenIdentity } from './_shared/api-tokens';
import { createLexamsServer } from './_shared/mcp/server';
import { isPreviewDeployment, previewReadOnlyResponse } from './_shared/preview';
import { consumePublicRateLimit } from './_shared/rate-limit';

function unauthorized() {
  return Response.json(
    { error: 'A valid LexAMS access token is required. Create one in LexAMS under My account.' },
    { status: 401, headers: { 'www-authenticate': 'Bearer realm="LexAMS"', 'cache-control': 'no-store' } },
  );
}

export default async (request: Request) => {
  if (isPreviewDeployment(request)) return previewReadOnlyResponse();

  let identity: TokenIdentity | null;
  try {
    identity = await authenticateToken(bearerToken(request));
    if (!identity) return unauthorized();

    // Counted per token: the header-free request keeps the caller's IP out of the key.
    const rate = await consumePublicRateLimit(new Request(request.url), {
      scope: `mcp:${identity.tokenId}`,
      limit: 120,
      windowSeconds: 60,
    });
    if (!rate.allowed) {
      return Response.json({ error: 'Too many requests. Try again in a minute.' }, { status: 429, headers: { 'retry-after': '60' } });
    }
  } catch (error) {
    console.error('MCP authentication failed', error);
    return Response.json({ error: 'LexAMS is temporarily unavailable.' }, { status: 503 });
  }

  const session = identity;
  const handler = createMcpHandler(() => createLexamsServer({ ...session, requestUrl: request.url }), {
    onerror: error => console.error('MCP request failed', error),
  });
  return handler.fetch(request);
};

export const config: Config = { path: '/api/mcp', method: ['GET', 'POST', 'DELETE'] };
