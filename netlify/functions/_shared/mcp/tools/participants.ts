import * as z from 'zod/v4';
import operations from '../../../activity-operations';
import mutate from '../../../mutate';
import createParticipant from '../../../participant-create-v2';
import { given, id, like, paging, required, text, ToolError, type ToolContext } from '../context';

const registrationStatus = z.enum(['confirmed', 'pending', 'waitlisted', 'cancelled']);

export function registerParticipantTools({ tool, call, rows, list, activity, tenant }: ToolContext) {
  const isAdmin = ['owner', 'admin'].includes(tenant.role);

  tool('lexams_list_participants', {
    title: 'List participants',
    description: 'List or search people in the workspace directory, by name.',
    input: {
      query: z.string().trim().min(1).max(100).optional().describe('Search name, email or organisation'),
      category: z.string().trim().min(1).max(80).optional(),
      ...paging,
    },
  }, ({ query, category, limit, offset }) => list(
    `select id,name,email,phone,org,category,count(*) over() as total_count from participants
     where organization_id=$1 and ($2::text is null or name ilike $2 or email ilike $2 or org ilike $2)
       and ($3::text is null or category=$3)
     order by name,id`, [query ? like(query) : null, category ?? null], limit, offset));

  tool('lexams_get_participant', {
    title: 'Get participant',
    description: 'Get one person with their registrations, attendance totals per activity, and certificates.',
    input: { participant_id: id('Participant id') },
  }, async ({ participant_id }) => {
    const [found] = await rows('select id,name,email,phone,org,category,created_at from participants where organization_id=$1 and id=$2', [participant_id]);
    if (!found) throw new ToolError(`No participant with id ${participant_id}. Use lexams_list_participants to find them.`);
    const [registrations, certificates] = await Promise.all([
      rows(`select r.id as registration_id,r.activity_id,a.title as activity,r.status,r.registered_at,
                   (select count(*)::int from attendance t where t.activity_id=r.activity_id and t.participant_id=r.participant_id and t.status in ('present','late')) as sessions_attended,
                   (select count(*)::int from attendance t where t.activity_id=r.activity_id and t.participant_id=r.participant_id and t.status='absent') as sessions_absent
            from registrations r join activities a on a.id=r.activity_id
            where r.organization_id=$1 and r.participant_id=$2 order by r.registered_at desc limit 100`, [participant_id]),
      rows(`select id,cert_no,certificate_type,award_title,status,issued_date::text,activity_id from certificates
            where organization_id=$1 and participant_id=$2 order by issued_date desc limit 100`, [participant_id]),
    ]);
    return { ...found, registrations, certificates };
  });

  tool('lexams_list_registrations', {
    title: 'List registrations',
    description: 'List who is registered for an activity. Gives the registration_id and participant_id other tools need.',
    input: { activity_id: id('Activity id'), status: registrationStatus.optional(), ...paging },
  }, async ({ activity_id, status, limit, offset }) => {
    await activity(activity_id);
    return list(
      `select r.id as registration_id,r.participant_id,p.name,p.email,p.org,p.category,r.status,r.registered_at,r.custom_answers,count(*) over() as total_count
       from registrations r join participants p on p.id=r.participant_id and p.organization_id=r.organization_id
       where r.organization_id=$1 and r.activity_id=$2 and ($3::text is null or r.status=$3) order by p.name,p.id`,
      [activity_id, status ?? null], limit, offset);
  });

  tool('lexams_get_attendance', {
    title: 'Get attendance',
    description: 'Attendance for an activity: one row per confirmed participant with present, late, absent and unmarked totals. Pass session_id to get each person\'s status for one session instead.',
    input: { activity_id: id('Activity id'), session_id: id('One session').optional(), ...paging },
  }, async ({ activity_id, session_id, limit, offset }) => {
    await activity(activity_id);
    if (session_id) {
      const [session] = await rows('select id from activity_sessions where organization_id=$1 and activity_id=$2 and id=$3', [activity_id, session_id]);
      if (!session) throw new ToolError(`Activity ${activity_id} has no session with id ${session_id}. Use lexams_get_activity to list its sessions.`);
      return list(
        `select r.participant_id,p.name,coalesce(t.status,'unmarked') as status,t.recorded_at,count(*) over() as total_count
         from registrations r join participants p on p.id=r.participant_id and p.organization_id=r.organization_id
         left join attendance t on t.activity_id=r.activity_id and t.participant_id=r.participant_id and t.session_id=$3
         where r.organization_id=$1 and r.activity_id=$2 and r.status='confirmed' order by p.name,p.id`,
        [activity_id, session_id], limit, offset);
    }
    return list(
      `select r.participant_id,p.name,
              count(t.id) filter (where t.status='present')::int as present,
              count(t.id) filter (where t.status='late')::int as late,
              count(t.id) filter (where t.status='absent')::int as absent,
              greatest(0,(select count(*)::int from activity_sessions s where s.organization_id=$1 and s.activity_id=$2)-count(t.id)::int) as unmarked,
              count(*) over() as total_count
       from registrations r join participants p on p.id=r.participant_id and p.organization_id=r.organization_id
       left join attendance t on t.activity_id=r.activity_id and t.participant_id=r.participant_id
       where r.organization_id=$1 and r.activity_id=$2 and r.status='confirmed'
       group by r.participant_id,p.name,p.id order by p.name,p.id`, [activity_id], limit, offset);
  });

  const details = {
    phone: text(80, 'Phone number'),
    org: text(180, 'Organisation'),
    category: required(80, 'Category, for example Community member'),
  };
  const person = { name: required(180, 'Full name'), email: z.email().max(320).describe('Email address') };

  tool('lexams_add_participant', {
    title: 'Add participant',
    description: 'Add a person to the workspace directory, optionally registering them for activities. No email is sent. If your role is not owner or admin this files an approval request instead.',
    write: 'create',
    input: { ...person, ...z.object(details).partial().shape, activity_ids: z.array(id('Activity id')).max(20).default([]).describe('Activities to register them for') },
  }, async ({ activity_ids, ...fields }) => {
    const participant = given({ ...fields, email: fields.email.toLowerCase() });
    if (isAdmin) {
      const created = await call(createParticipant, '/api/participant-create-v2', { participant, activityIds: activity_ids });
      return { created: { id: created.id, name: created.name, email: created.email }, registered_for: activity_ids };
    }
    const [duplicate] = await rows('select id from participants where organization_id=$1 and lower(btrim(email))=$2', [participant.email]);
    if (duplicate) throw new ToolError(`A participant with this email already exists (id ${duplicate.id}).`);
    await call(mutate, '/api/mutate', { action: 'add_participant', payload: { participant, activityIds: activity_ids } });
    return { pending_approval: true, message: 'An administrator must approve this in LexAMS before the person is added.' };
  });

  tool('lexams_update_participant', {
    title: 'Update participant',
    description: 'Change a participant\'s contact details. Only the fields you pass are changed.',
    write: 'update',
    input: { participant_id: id('Participant id'), ...z.object({ ...person, ...details }).partial().shape },
  }, async ({ participant_id, ...changes }) => {
    const updates = given(changes) as any;
    if (updates.email) {
      updates.email = updates.email.toLowerCase();
      const [duplicate] = await rows('select id from participants where organization_id=$1 and lower(btrim(email))=$2 and id<>$3', [updates.email, participant_id]);
      if (duplicate) throw new ToolError(`Another participant (id ${duplicate.id}) already uses that email.`);
    }
    await call(mutate, '/api/mutate', { action: 'update_participant', payload: { id: participant_id, updates } });
    return { updated: { id: participant_id, ...updates } };
  });

  tool('lexams_register_participants', {
    title: 'Register participants',
    description: 'Register existing participants for an activity. Already-registered people are left as they are. No email is sent.',
    write: 'create',
    input: { activity_id: id('Activity id'), participant_ids: z.array(id('Participant id')).min(1).max(50) },
  }, async ({ activity_id, participant_ids }) => {
    const found = await activity(activity_id);
    const ids = [...new Set<number>(participant_ids)];
    const known = await rows('select id from participants where organization_id=$1 and id=any($2::bigint[])', [ids]);
    const missing = ids.filter(value => !known.some(row => Number(row.id) === value));
    if (missing.length) throw new ToolError(`These participant ids do not exist: ${missing.join(', ')}. Nobody was registered.`);
    if (found.registration_capacity) {
      const [{ taken, existing }] = await rows(
        `select count(*) filter (where status='confirmed')::int as taken, count(*) filter (where participant_id=any($3::bigint[]))::int as existing
         from registrations where organization_id=$1 and activity_id=$2`, [activity_id, ids]);
      const free = Number(found.registration_capacity) - taken;
      if (ids.length - existing > free) throw new ToolError(`This activity has ${Math.max(0, free)} free place(s) out of ${found.registration_capacity}. Nobody was registered.`);
    }
    const registrations = [];
    for (const participantId of ids) {
      const row = await call(mutate, '/api/mutate', { action: 'add_registration', payload: { activityId: activity_id, participantId } });
      registrations.push({ registration_id: row.id, participant_id: row.participant_id, status: row.status });
    }
    return { activity_id, registrations };
  });

  tool('lexams_set_registration_status', {
    title: 'Set registration status',
    description: 'Confirm, waitlist, hold or cancel one registration. Cancelling may promote the next person on the waitlist. No email is sent.',
    write: 'update',
    input: { activity_id: id('Activity id'), registration_id: id('Registration id from lexams_list_registrations'), status: registrationStatus },
  }, async ({ activity_id, registration_id, status }) => {
    const result = await call(operations, `/api/activity-operations/${activity_id}`,
      { action: 'set_registration_status', registrationId: registration_id, status }, { activityId: String(activity_id) });
    return { registration_id, status: result.registration.status, promoted_from_waitlist: result.promoted ? { registration_id: result.promoted.id, participant_id: result.promoted.participant_id } : null };
  });

  tool('lexams_record_attendance', {
    title: 'Record attendance',
    description: 'Mark confirmed participants present, late or absent for one session. Replaces any existing mark. Results list any that failed.',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      session_id: id('Session id from lexams_get_activity'),
      records: z.array(z.strictObject({ participant_id: id('Participant id'), status: z.enum(['present', 'late', 'absent']) })).min(1).max(50),
    },
  }, async ({ activity_id, session_id, records }) => {
    const saved: number[] = [];
    const failed: { participant_id: number; error: string }[] = [];
    for (const record of records) {
      try {
        await call(operations, `/api/activity-operations/${activity_id}`,
          { action: 'staff_attendance', sessionId: session_id, participantId: record.participant_id, status: record.status }, { activityId: String(activity_id) });
        saved.push(record.participant_id);
      } catch (error) {
        failed.push({ participant_id: record.participant_id, error: error instanceof ToolError ? error.message : 'Could not be saved.' });
      }
    }
    if (!saved.length) throw new ToolError(`No attendance was recorded: ${failed[0].error}`);
    return { recorded: saved.length, failed };
  });
}
