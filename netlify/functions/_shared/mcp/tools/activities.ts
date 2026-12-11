import * as z from 'zod/v4';
import mutate from '../../../mutate';
import { appBaseUrl } from '../../communications';
import { date, given, id, like, paging, required, text, ToolError, type ToolContext } from '../context';

const status = z.enum(['Upcoming', 'Ongoing', 'Completed']);

export function registerActivityTools({ tool, call, rows, list, activity, session }: ToolContext) {
  tool('lexams_list_activities', {
    title: 'List activities',
    description: 'List or search activities (trainings, workshops, courses), latest start date first, with registration counts.',
    input: {
      query: z.string().trim().min(1).max(100).optional().describe('Search title, type or venue'),
      status: status.optional(),
      from: date('Only activities ending on or after').optional(),
      to: date('Only activities starting on or before').optional(),
      ...paging,
    },
  }, ({ query, status: wanted, from, to, limit, offset }) => list(
    `select a.id,a.title,a.type,a.status,a.start_date::text,a.end_date::text,a.venue,a.facilitator,a.reg_open,
            (select count(*)::int from registrations r where r.activity_id=a.id and r.status='confirmed') as confirmed_registrations,
            count(*) over() as total_count
     from activities a
     where a.organization_id=$1 and ($2::text is null or a.title ilike $2 or a.type ilike $2 or a.venue ilike $2)
       and ($3::text is null or a.status=$3) and ($4::date is null or a.end_date>=$4) and ($5::date is null or a.start_date<=$5)
     order by a.start_date desc,a.id desc`,
    [query ? like(query) : null, wanted ?? null, from ?? null, to ?? null], limit, offset));

  tool('lexams_get_activity', {
    title: 'Get activity',
    description: 'Get one activity with its sessions, registration counts, attendance per session, and the public registration link when registration is open.',
    input: { activity_id: id('Activity id') },
  }, async ({ activity_id }) => {
    const found = await activity(activity_id);
    const [registrations, sessions] = await Promise.all([
      rows(`select status,count(*)::int as count from registrations where organization_id=$1 and activity_id=$2 group by status`, [activity_id]),
      rows(`select s.id,s.title,s.session_date::text,s.starts_at::text,s.ends_at::text,s.venue,s.planning_status,f.name as facilitator,
                   count(t.id) filter (where t.status='present')::int as present,
                   count(t.id) filter (where t.status='late')::int as late,
                   count(t.id) filter (where t.status='absent')::int as absent
            from activity_sessions s
            left join facilitators f on f.id=s.facilitator_id and f.organization_id=s.organization_id
            left join attendance t on t.session_id=s.id and t.organization_id=s.organization_id
            where s.organization_id=$1 and s.activity_id=$2
            group by s.id,f.name order by s.session_date,s.sort_order,s.id`, [activity_id]),
    ]);
    return {
      ...found,
      registration_link: found.reg_open ? `${appBaseUrl(new Request(session.requestUrl))}/register/${found.reg_token}` : null,
      registrations: Object.fromEntries(registrations.map(row => [row.status, row.count])),
      sessions,
    };
  });

  const fields = {
    type: text(80, 'For example Training, Workshop, Seminar'),
    venue: text(240, 'Location'),
    organizer: text(180, 'Organising body'),
    facilitator: text(180, 'Lead facilitator name'),
    description: text(5000, 'Description'),
  };

  tool('lexams_create_activity', {
    title: 'Create activity',
    description: 'Create an activity. Public registration starts closed; the user opens it in LexAMS. Counts toward the plan limit on active activities.',
    write: 'create',
    input: {
      title: required(180, 'Activity title'),
      start_date: date('First day'),
      end_date: date('Last day'),
      status: status.default('Upcoming'),
      ...z.object(fields).partial().shape,
    },
  }, async args => {
    if (args.end_date < args.start_date) throw new ToolError('end_date must be on or after start_date.');
    const { reg_open: _open, ...created } = await call(mutate, '/api/mutate', { action: 'add_activity', payload: { activity: { ...given(args), reg_open: false } } });
    return { created: { id: created.id, title: created.title, status: created.status, start_date: args.start_date, end_date: args.end_date }, registration: 'closed' };
  });

  tool('lexams_update_activity', {
    title: 'Update activity',
    description: 'Change details of an activity. Only the fields you pass are changed. Opening or closing registration is done in LexAMS.',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      ...z.object({ title: required(180, 'Activity title'), start_date: date('First day'), end_date: date('Last day'), status, ...fields }).partial().shape,
    },
  }, async ({ activity_id, ...changes }) => {
    const current = await activity(activity_id);
    const updates = given(changes);
    if (!Object.keys(updates).length) throw new ToolError('Pass at least one field to change.');
    if ((updates.end_date || current.end_date) < (updates.start_date || current.start_date)) throw new ToolError('end_date must be on or after start_date.');
    await call(mutate, '/api/mutate', { action: 'update_activity', payload: { id: activity_id, updates } });
    return { updated: { id: activity_id, ...updates } };
  });
}
