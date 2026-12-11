import * as z from 'zod/v4';
import reportsHandler from '../../../activity-reports';
import { date, day, given, id, paging, required, ToolError, type ToolContext } from '../context';

const PREVIEW_CHARS = 1500;

export function registerReportTools({ tool, call, list }: ToolContext) {
  const path = (activityId: number) => `/api/activity-reports/${activityId}`;
  const load = (activityId: number) => call(reportsHandler, path(activityId), undefined, { activityId: String(activityId) });
  const post = (activityId: number, body: unknown) => call(reportsHandler, path(activityId), body, { activityId: String(activityId) });

  async function findSection(activityId: number, sectionId: number) {
    for (const report of (await load(activityId)).reports) {
      const section = report.sections.find((row: any) => Number(row.id) === sectionId);
      if (section) return section;
    }
    throw new ToolError(`Activity ${activityId} has no report section with id ${sectionId}. Use lexams_get_report to list sections.`);
  }

  tool('lexams_list_reports', {
    title: 'List reports',
    description: 'List activity reports, most recently updated first.',
    input: { activity_id: id('Only this activity').optional(), status: z.enum(['draft', 'in_review', 'approved', 'archived']).optional(), ...paging },
  }, ({ activity_id, status, limit, offset }) => list(
    `select r.id,r.title,r.status,r.activity_id,a.title as activity,r.reporting_period_start::text,r.reporting_period_end::text,r.updated_at,count(*) over() as total_count
     from activity_reports r join activities a on a.id=r.activity_id and a.organization_id=r.organization_id
     where r.organization_id=$1 and ($2::bigint is null or r.activity_id=$2) and ($3::text is null or r.status=$3)
     order by r.updated_at desc,r.id desc`, [activity_id ?? null, status ?? null], limit, offset));

  tool('lexams_list_report_templates', {
    title: 'List report templates',
    description: 'List the templates a new report can be based on.',
    input: { activity_id: id('Activity the report will cover') },
  }, async ({ activity_id }) => ({
    templates: (await load(activity_id)).templates.map((template: any) => ({
      id: template.id, name: template.name, description: template.description, is_builtin: template.is_builtin,
      sections: (template.sections || []).map((section: any) => section.title),
    })),
  }));

  tool('lexams_get_report', {
    title: 'Get report',
    description: `Get one report and its sections. Long sections are shortened to ${PREVIEW_CHARS} characters; pass section_id for the full text.`,
    input: { activity_id: id('Activity id'), report_id: id('Report id'), section_id: id('One section, in full').optional() },
  }, async ({ activity_id, report_id, section_id }) => {
    const report = (await load(activity_id)).reports.find((row: any) => Number(row.id) === report_id);
    if (!report) throw new ToolError(`Activity ${activity_id} has no report with id ${report_id}.`);
    const wanted = section_id ? report.sections.filter((row: any) => Number(row.id) === section_id) : report.sections;
    if (!wanted.length && section_id) throw new ToolError(`Report ${report_id} has no section with id ${section_id}.`);
    return {
      id: report.id, title: report.title, status: report.status,
      reporting_period_start: day(report.reporting_period_start), reporting_period_end: day(report.reporting_period_end),
      completion: report.completion,
      sections: wanted.map((section: any) => {
        const content = String(section.content_text || '');
        const shortened = !section_id && content.length > PREVIEW_CHARS;
        return {
          id: section.id, title: section.title, section_type: section.section_type, source_type: section.source_type,
          instructions: section.instructions, content_state: section.content_state,
          has_source_data: section.has_source_data, source_changed: section.source_changed,
          content_text: shortened ? content.slice(0, PREVIEW_CHARS) : content.slice(0, 40_000),
          ...(shortened ? { shortened: true, full_length: content.length } : {}),
        };
      }),
    };
  });

  tool('lexams_create_report', {
    title: 'Create report',
    description: 'Start a draft report for an activity from a template. The period defaults to the activity dates.',
    write: 'create',
    input: {
      activity_id: id('Activity id'),
      title: required(160, 'Report title'),
      template_id: id('Template id from lexams_list_report_templates'),
      reporting_period_start: date('Period start').optional(),
      reporting_period_end: date('Period end').optional(),
    },
  }, async ({ activity_id, ...report }) => {
    const { reportId } = await post(activity_id, { action: 'create_report', report: given(report) });
    return { created: { id: reportId, activity_id, title: report.title } };
  });

  tool('lexams_update_report_section', {
    title: 'Write report section',
    description: 'Write the text of one report section. Refuses to replace existing text unless confirm_replace is true; ask the user first. Editing returns an approved report to review.',
    write: 'update',
    input: {
      activity_id: id('Activity id'),
      section_id: id('Section id from lexams_get_report'),
      content_text: required(60_000, 'New text for the whole section'),
      confirm_replace: z.boolean().default(false),
    },
  }, async ({ activity_id, section_id, content_text, confirm_replace }) => {
    const section = await findSection(activity_id, section_id);
    if (String(section.content_text || '').trim() && !confirm_replace) {
      throw new ToolError('This section already has text. Ask the user, then call again with confirm_replace true to replace it.');
    }
    const saved = await post(activity_id, { action: 'save_section', section: { id: section_id, title: section.title, instructions: section.instructions || '', content_text } });
    return { updated: { id: section_id, title: saved.section.title, content_state: saved.section.content_state } };
  });

  tool('lexams_generate_report_section', {
    title: 'Generate report section',
    description: 'Have LexAMS draft a report section from the activity\'s own records (attendance, surveys, budget and so on). Pro plan only. Refuses to replace edited text unless confirm_replace is true; ask the user first.',
    write: 'update',
    input: { activity_id: id('Activity id'), section_id: id('Section id from lexams_get_report'), confirm_replace: z.boolean().default(false) },
  }, async ({ activity_id, section_id, confirm_replace }) => {
    await post(activity_id, { action: 'generate_section', sectionId: section_id, confirmReplace: confirm_replace });
    const section = await findSection(activity_id, section_id);
    return { generated: { id: section_id, title: section.title, content_text: section.content_text } };
  });
}
