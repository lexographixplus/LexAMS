import * as z from 'zod/v4';
import planning from '../../../activity-planning';
import { calculatePlanningSummary, JOURNAL_ENTRY_MODES, JOURNAL_FOLLOW_UP_STATUSES, SESSION_PLANNING_STATUSES, TASK_PRIORITIES, TASK_STAGES, TASK_STATUSES } from '../../../../../shared/planning.js';
import { date, day, given, id, pageOf, paging, required, text, ToolError, type ToolContext } from '../context';

const oneOf = (values: string[]) => z.enum(values as [string, ...string[]]);
const time = (what: string) => z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').describe(`${what} (HH:MM, 24-hour)`);

// The dates in a planning snapshot arrive as timestamps; keep the calendar day.
const DATE_FIELDS = ['due_date', 'session_date', 'evidence_date', 'entry_date', 'period_end'];
function tidy(row: any) {
  const copy = { ...row };
  for (const field of DATE_FIELDS) if (field in copy) copy[field] = day(copy[field]);
  if (copy.linked_sessions) copy.linked_sessions = copy.linked_sessions.map((item: any) => ({ id: item.id, title: item.title }));
  delete copy.sort_order;
  delete copy.created_at;
  delete copy.updated_at;
  return copy;
}

export function registerPlanningTools({ tool, call }: ToolContext) {
  const path = (activityId: number) => `/api/activity-planning/${activityId}`;
  const plan = (activityId: number) => call(planning, path(activityId), undefined, { activityId: String(activityId) });
  const post = (activityId: number, body: unknown) => call(planning, path(activityId), body, { activityId: String(activityId) });

  async function existing(activityId: number, section: string, itemId: number, what: string) {
    const found = (await plan(activityId))[section].find((row: any) => Number(row.id) === itemId);
    if (!found) throw new ToolError(`Activity ${activityId} has no ${what} with id ${itemId}.`);
    return tidy(found);
  }

  const sections: Record<string, string> = { tasks: 'tasks', sessions: 'sessions', budget: 'budgetItems', journal: 'journalEntries', facilitators: 'facilitators', team: 'members' };

  tool('lexams_get_activity_plan', {
    title: 'Get activity plan',
    description: 'Get planning for an activity. Without section: progress summary and budget totals. With section: the tasks, sessions, budget lines, journal entries, facilitators (external directory) or team members (task assignees).',
    input: { activity_id: id('Activity id'), section: z.enum(['tasks', 'sessions', 'budget', 'journal', 'facilitators', 'team']).optional(), ...paging },
  }, async ({ activity_id, section, limit, offset }) => {
    const data = await plan(activity_id);
    if (section) {
      const all = data[sections[section]].map(tidy);
      return pageOf(all.slice(offset, offset + limit), all.length, offset, section === 'budget' ? { currency: data.activity.budget_currency } : {});
    }
    const sum = (field: string) => Math.round(data.budgetItems.reduce((total: number, item: any) => total + Number(item[field] || 0), 0) * 100) / 100;
    return {
      activity: data.activity,
      progress: calculatePlanningSummary({ tasks: data.tasks, sessions: data.sessions }),
      budget: { currency: data.activity.budget_currency, lines: data.budgetItems.length, planned: sum('planned_amount'), actual: sum('actual_amount') },
      journal_entries: data.journalEntries.length,
      permissions: data.permissions,
    };
  });

  tool('lexams_save_task', {
    title: 'Save task',
    description: 'Create a planning task, or change one by passing task_id. Assignees come from lexams_get_activity_plan section "team".',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      task_id: id('Existing task to change').optional(),
      title: required(180, 'Title; required for a new task').optional(),
      description: text(3000, 'Details').optional(),
      stage: oneOf(TASK_STAGES).optional().describe('Before, during or after the activity'),
      status: oneOf(TASK_STATUSES).optional(),
      priority: oneOf(TASK_PRIORITIES).optional(),
      due_date: date('Due date').optional(),
      assignee_user_id: z.uuid().optional().describe('Team member id'),
    },
  }, async ({ activity_id, task_id, ...fields }) => {
    const changes = given(fields);
    if (!task_id) {
      if (!changes.title) throw new ToolError('A new task needs a title.');
      return { created: tidy((await post(activity_id, { action: 'create_task', task: changes })).task) };
    }
    return { updated: tidy((await post(activity_id, { action: 'update_task', taskId: task_id, updates: changes })).task) };
  });

  tool('lexams_save_session', {
    title: 'Save session',
    description: 'Create a session, or change one by passing session_id. The date must fall within the activity dates and titles must be unique in the activity.',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      session_id: id('Existing session to change').optional(),
      title: required(180, 'Title; required for a new session').optional(),
      session_date: date('Date; required for a new session').optional(),
      starts_at: time('Start').optional(),
      ends_at: time('End').optional(),
      venue: text(240, 'Location').optional(),
      description: text(3000, 'Description').optional(),
      learning_objectives: text(3000, 'Learning objectives').optional(),
      planning_status: oneOf(SESSION_PLANNING_STATUSES).optional(),
      facilitator_id: id('Facilitator id from lexams_get_activity_plan section "facilitators"').optional(),
    },
  }, async ({ activity_id, session_id, ...fields }) => {
    const current = session_id ? await existing(activity_id, 'sessions', session_id, 'session') : {};
    const result = await post(activity_id, { action: 'save_session', session: { ...current, ...given(fields), ...(session_id ? { id: session_id } : {}) } });
    return { [session_id ? 'updated' : 'created']: tidy(result.session) };
  });

  tool('lexams_save_facilitator', {
    title: 'Save facilitator',
    description: 'Add someone to the workspace facilitator directory, so sessions can be assigned to them. This does not invite or email them.',
    write: 'create',
    input: { activity_id: id('Any activity id in the workspace'), name: required(180, 'Full name'), email: z.email().max(320), role: text(120, 'For example Lead facilitator').optional() },
  }, async ({ activity_id, ...fields }) => ({ created: tidy((await post(activity_id, { action: 'save_facilitator', facilitator: given(fields) })).facilitator) }));

  const money = (what: string) => z.number().min(0).max(999_999_999_999).describe(`${what}, in the activity's currency`);
  tool('lexams_save_budget_item', {
    title: 'Save budget line',
    description: 'Add a budget line, or change one by passing item_id.',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      item_id: id('Existing line to change').optional(),
      item_name: required(180, 'Name; required for a new line').optional(),
      category: text(100, 'Category').optional(),
      planned_amount: money('Planned amount').optional(),
      actual_amount: money('Actual amount').optional(),
      evidence_date: date('Date of spending').optional(),
      notes: text(3000, 'Notes').optional(),
    },
  }, async ({ activity_id, item_id, ...fields }) => {
    const current = item_id ? await existing(activity_id, 'budgetItems', item_id, 'budget line') : {};
    const result = await post(activity_id, { action: 'save_budget_item', item: { ...current, ...given(fields), ...(item_id ? { id: item_id } : {}) } });
    return { [item_id ? 'updated' : 'created']: tidy(result.item) };
  });

  const note = (what: string) => text(5000, what).optional();
  tool('lexams_save_journal_entry', {
    title: 'Save journal entry',
    description: 'Write a field journal entry for an activity, or change one by passing entry_id. Dates must fall within the activity dates. Weekly entries need period_end.',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      entry_id: id('Existing entry to change').optional(),
      entry_mode: oneOf(JOURNAL_ENTRY_MODES).optional(),
      entry_date: date('Entry date, or week start; required for a new entry').optional(),
      period_end: date('Week end, for weekly entries').optional(),
      progress_summary: required(5000, 'What happened; required for a new entry').optional(),
      achievements: note('Achievements'),
      challenges: note('Challenges'),
      observations_lessons: note('Observations and lessons'),
      actions_follow_up: note('Follow-up actions'),
      follow_up_status: oneOf(JOURNAL_FOLLOW_UP_STATUSES).optional(),
      include_in_report: z.boolean().optional(),
    },
  }, async ({ activity_id, entry_id, ...fields }) => {
    const current: any = entry_id ? await existing(activity_id, 'journalEntries', entry_id, 'journal entry') : {};
    const links = entry_id ? {
      session_ids: (current.linked_sessions || []).map((item: any) => Number(item.id)),
      task_ids: (current.linked_tasks || []).map((item: any) => Number(item.id)),
    } : {};
    const result = await post(activity_id, { action: 'save_journal_entry', entry: { ...current, ...links, ...given(fields), ...(entry_id ? { id: entry_id } : {}) } });
    return { [entry_id ? 'updated' : 'created']: tidy(result.entry) };
  });
}
