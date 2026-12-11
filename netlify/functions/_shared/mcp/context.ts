import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { getPool } from '../db';
import { attachTenant } from '../tenant';
import { WRITE_ROLES, type TokenIdentity } from '../api-tokens';

export type McpSession = TokenIdentity & { requestUrl: string };

/** An error whose message is safe and useful to show to the assistant. */
export class ToolError extends Error {}

type ToolSpec<S extends z.ZodRawShape> = {
  title: string;
  description: string;
  input: S;
  /** Omit for read-only tools. `update` may overwrite existing data. */
  write?: 'create' | 'update';
};

export type ToolContext = ReturnType<typeof createToolContext>;

const MAX_OUTPUT_CHARS = 25_000;

// Credentials that let the holder act as a participant or open a record.
const SECRET_KEYS = new Set(['pass_token', 'access_token', 'checkin_token', 'checkin_pin', 'reg_token', 'att_token', 'share_token', 'token', 'reference_code']);

export const id = (what: string) => z.number().int().positive().describe(what);
export const date = (what: string) => z.iso.date().describe(`${what} (YYYY-MM-DD)`);
export const text = (max: number, what: string) => z.string().trim().max(max).describe(what);
export const required = (max: number, what: string) => z.string().trim().min(1).max(max).describe(what);
export const paging = {
  limit: z.number().int().min(1).max(100).default(25).describe('Maximum results to return'),
  offset: z.number().int().min(0).default(0).describe('Results to skip; use next_offset from the previous call'),
};

/** Remove credentials and turn Postgres bigint id strings into numbers. */
export function clean(value: any, key = ''): any {
  if (Array.isArray(value)) return value.map(item => clean(item, key));
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([name]) => !SECRET_KEYS.has(name))
      .map(([name, item]) => [name, clean(item, name)]));
  }
  if (typeof value === 'string' && /^(id|.*_id)$/.test(key) && /^\d{1,15}$/.test(value)) return Number(value);
  return value;
}

/** Page of results, shortened further if needed to stay readable. */
export function pageOf(rows: any[], total: number, offset: number, extra: Record<string, unknown> = {}) {
  let items = rows;
  const build = () => {
    const next = offset + items.length;
    return clean({ ...extra, total, count: items.length, items, has_more: next < total, ...(next < total ? { next_offset: next } : {}) });
  };
  let result = build();
  while (items.length > 1 && JSON.stringify(result).length > MAX_OUTPUT_CHARS) {
    items = items.slice(0, Math.ceil(items.length / 2));
    result = build();
  }
  return result;
}

/** Copy of an object without keys the caller left out. */
export function given<T extends Record<string, any>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

export const day = (value: unknown) => (value ? String(value).slice(0, 10) : null);

export function createToolContext(server: McpServer, session: McpSession) {
  const { tenant } = session;
  const db = getPool();
  const canWrite = session.scope === 'write' && WRITE_ROLES.includes(tenant.role);

  function tool<S extends z.ZodRawShape>(name: string, spec: ToolSpec<S>, run: (args: any) => Promise<unknown>) {
    if (spec.write && !canWrite) return;
    server.registerTool(name, {
      title: spec.title,
      description: spec.description,
      inputSchema: z.strictObject(spec.input),
      annotations: {
        readOnlyHint: !spec.write,
        destructiveHint: spec.write === 'update',
        idempotentHint: spec.write !== 'create',
        openWorldHint: false,
      },
    }, async (args: any) => {
      try {
        const output = JSON.stringify(clean(await run(args)));
        if (output.length > MAX_OUTPUT_CHARS * 2) {
          throw new ToolError('That result is too large to return. Ask for a smaller page or a narrower filter.');
        }
        if (spec.write) {
          await db.query(
            `insert into audit_log (organization_id,user_id,action,entity_type,entity_id,metadata)
             values ($1,$2,$3,'api_access_token',$4,$5::jsonb)`,
            [tenant.organization_id, tenant.user.id, `mcp.${name.replace('lexams_', '')}`, session.tokenId,
              JSON.stringify(Object.fromEntries(Object.entries(args || {}).filter(([key]) => key === 'id' || key.endsWith('_id'))))],
          ).catch(error => console.error('MCP audit entry failed', error));
        }
        return { content: [{ type: 'text' as const, text: output }] };
      } catch (error) {
        if (!(error instanceof ToolError)) console.error('MCP tool failed', { name, error });
        const message = error instanceof ToolError ? error.message : 'LexAMS could not complete that request. Check the ids and values, then try again.';
        return { isError: true, content: [{ type: 'text' as const, text: message }] };
      }
    });
  }

  // Runs one of the app's own API handlers as this member, so permissions,
  // plan limits and tenancy are enforced by exactly the same code as the UI.
  async function call(handler: (request: Request, context: any) => Promise<Response>, path: string, body?: unknown, params: Record<string, string> = {}) {
    const request = new Request(new URL(path, session.requestUrl), body === undefined ? {} : {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const response = await handler(attachTenant(request, tenant), { params });
    const data = await response.json().catch(() => null) as any;
    if (response.ok) return data;
    if (response.status >= 500) {
      console.error('MCP handler error', { path, status: response.status, data });
      throw new Error('handler failed');
    }
    throw new ToolError(data?.error || 'LexAMS rejected that request.');
  }

  async function rows(sql: string, values: unknown[] = []) {
    return (await db.query(sql, [tenant.organization_id, ...values])).rows as any[];
  }

  /** Run a list query that selects count(*) over() as total_count. */
  async function list(sql: string, values: unknown[], limit: number, offset: number) {
    const found = await rows(`${sql} limit $${values.length + 2} offset $${values.length + 3}`, [...values, limit, offset]);
    const total = Number(found[0]?.total_count ?? offset);
    return pageOf(found.map(({ total_count: _total, ...row }) => row), total, offset);
  }

  async function activity(activityId: number) {
    const [found] = await rows(
      `select id,title,type,status,venue,organizer,facilitator,start_date::text,end_date::text,sessions as session_count,
              reg_open,reg_token,registration_capacity,waitlist_enabled,registration_approval_required,description,budget_currency
       from activities where organization_id=$1 and id=$2`, [activityId]);
    if (!found) throw new ToolError(`No activity with id ${activityId}. Use lexams_list_activities to find it.`);
    return found;
  }

  return { server, session, tenant, db, tool, call, rows, list, activity };
}

/** Escape a search term for use inside ILIKE. */
export const like = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;
