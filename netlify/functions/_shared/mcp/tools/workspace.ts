import * as z from 'zod/v4';
import { getBillingSnapshot } from '../../billing';
import { like, paging, ToolError, id, type ToolContext } from '../context';

export function registerWorkspaceTools({ tool, rows, list, tenant, session, db }: ToolContext) {
  tool('lexams_whoami', {
    title: 'Who am I',
    description: 'Show the connected person, workspace, role, token access level, plan, and usage against plan limits.',
    input: {},
  }, async () => {
    const billing = await getBillingSnapshot(db, tenant.organization_id);
    return {
      name: tenant.profile_full_name || tenant.user.name,
      workspace: tenant.organization_name,
      role: tenant.role,
      token_access: session.scope,
      token_expires_at: session.expiresAt,
      plan: billing.subscription.plan,
      plan_status: billing.subscription.status,
      trial_days_remaining: billing.subscription.trial_days_remaining,
      usage: billing.usage,
      limits: billing.entitlements,
    };
  });

  tool('lexams_workspace_overview', {
    title: 'Workspace overview',
    description: 'Summarise the workspace: totals, current and upcoming activities, overdue tasks, and pending approvals. A good first call.',
    input: {},
  }, async () => {
    const [[totals], activities, overdue] = await Promise.all([
      rows(`select
          (select count(*)::int from activities where organization_id=$1) as activities,
          (select count(*)::int from activities where organization_id=$1 and status='Ongoing') as ongoing_activities,
          (select count(*)::int from activities where organization_id=$1 and status='Upcoming') as upcoming_activities,
          (select count(*)::int from participants where organization_id=$1) as participants,
          (select count(*)::int from registrations where organization_id=$1 and status='confirmed') as confirmed_registrations,
          (select count(*)::int from surveys where organization_id=$1) as surveys,
          (select count(*)::int from assessments where organization_id=$1) as assessments,
          (select count(*)::int from certificates where organization_id=$1 and status='active') as active_certificates,
          (select count(*)::int from pending_approvals where organization_id=$1 and status='pending') as pending_approvals`),
      rows(`select id,title,type,status,start_date::text,end_date::text,venue from activities
            where organization_id=$1 and status<>'Completed' order by start_date limit 10`),
      rows(`select t.id,t.title,t.due_date::text,t.status,t.activity_id,a.title as activity
            from activity_tasks t join activities a on a.id=t.activity_id
            where t.organization_id=$1 and t.status<>'done' and t.due_date < current_date and a.status<>'Completed'
            order by t.due_date limit 10`),
    ]);
    return { workspace: tenant.organization_name, totals, current_and_upcoming_activities: activities, overdue_tasks: overdue };
  });

  tool('lexams_list_certificates', {
    title: 'List certificates and awards',
    description: 'List issued certificates and awards, newest first.',
    input: {
      activity_id: id('Only this activity').optional(),
      participant_id: id('Only this participant').optional(),
      status: z.enum(['active', 'revoked', 'superseded']).optional(),
      query: z.string().trim().min(1).max(100).optional().describe('Search certificate number, recipient or award title'),
      ...paging,
    },
  }, ({ activity_id, participant_id, status, query, limit, offset }) => list(
    `select c.id,c.cert_no,c.certificate_kind,c.certificate_type,c.award_title,c.status,c.issued_date::text,
            coalesce(c.recipient_name,p.name) as recipient,c.participant_id,c.activity_id,a.title as activity,
            count(*) over() as total_count
     from certificates c
     left join participants p on p.id=c.participant_id and p.organization_id=c.organization_id
     left join activities a on a.id=c.activity_id and a.organization_id=c.organization_id
     where c.organization_id=$1 and ($2::bigint is null or c.activity_id=$2) and ($3::bigint is null or c.participant_id=$3)
       and ($4::text is null or c.status=$4)
       and ($5::text is null or c.cert_no ilike $5 or coalesce(c.recipient_name,p.name,'') ilike $5 or coalesce(c.award_title,'') ilike $5)
     order by c.issued_date desc,c.id desc`,
    [activity_id ?? null, participant_id ?? null, status ?? null, query ? like(query) : null], limit, offset));

  tool('lexams_list_approvals', {
    title: 'List approval requests',
    description: 'List requests from team members waiting for an administrator. Owners and admins only. Decisions are made in LexAMS, not here.',
    input: { status: z.enum(['pending', 'approved', 'rejected']).default('pending'), ...paging },
  }, async ({ status, limit, offset }) => {
    if (!['owner', 'admin'].includes(tenant.role)) throw new ToolError('Only workspace owners and admins can see approval requests.');
    return list(
      `select p.id,p.action_type,p.payload,p.status,p.created_at,coalesce(pr.full_name,u.name,u.email) as requested_by,count(*) over() as total_count
       from pending_approvals p left join users u on u.id=p.requested_by left join profiles pr on pr.user_id=p.requested_by
       where p.organization_id=$1 and p.status=$2 order by p.created_at desc,p.id desc`, [status], limit, offset);
  });
}
