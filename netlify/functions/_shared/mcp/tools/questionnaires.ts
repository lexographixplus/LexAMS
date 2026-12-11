import * as z from 'zod/v4';
import data from '../../../data';
import analytics from '../../../report-analytics';
import { getPlanAccess } from '../../billing';
import { appBaseUrl } from '../../communications';
import { clean, date, given, id, pageOf, paging, required, text, ToolError, type ToolContext } from '../context';

const KINDS = {
  survey: { table: 'surveys', questions: 'survey_questions', answers: 'survey_responses', key: 'survey_id', route: 'survey', limit: 'surveyQuestions',
    columns: 's.allow_anonymous', answerColumns: 'id,participant_id,respondent_name,respondent_email,answers,submitted_at' },
  assessment: { table: 'assessments', questions: 'assessment_questions', answers: 'assessment_submissions', key: 'assessment_id', route: 'assessment', limit: 'assessmentQuestions',
    columns: 's.assessment_type,s.passing_score,s.time_limit_minutes', answerColumns: 'id,participant_id,respondent_name,respondent_email,score,total_points,percentage,passed,submitted_at' },
} as const;
type Kind = keyof typeof KINDS;

export function registerQuestionnaireTools({ tool, call, rows, list, activity, tenant, session, db }: ToolContext) {
  const insert = (table: string, payload: unknown) => call(data, '/api/data', { table, operation: 'insert', payload });

  for (const kind of Object.keys(KINDS) as Kind[]) {
    const k = KINDS[kind];
    tool(`lexams_list_${kind}s`, {
      title: `List ${kind}s`,
      description: `List ${kind}s, newest first, with question and response counts.`,
      input: { activity_id: id('Only this activity').optional(), status: z.enum(['draft', 'active', 'closed']).optional(), ...paging },
    }, ({ activity_id, status, limit, offset }) => list(
      `select s.id,s.title,s.status,s.activity_id,a.title as activity,${k.columns},s.created_at,
              (select count(*)::int from ${k.questions} q where q.${k.key}=s.id) as questions,
              (select count(*)::int from ${k.answers} r where r.${k.key}=s.id) as responses,
              count(*) over() as total_count
       from ${k.table} s left join activities a on a.id=s.activity_id and a.organization_id=s.organization_id
       where s.organization_id=$1 and ($2::bigint is null or s.activity_id=$2) and ($3::text is null or s.status=$3)
       order by s.created_at desc,s.id desc`, [activity_id ?? null, status ?? null], limit, offset));

    tool(`lexams_get_${kind}`, {
      title: `Get ${kind}`,
      description: `Get one ${kind} with its questions${kind === 'assessment' ? ', including correct answers' : ''}, and the public link when active. Set include_responses to also page through what people ${kind === 'survey' ? 'answered' : 'scored'}.`,
      input: { [`${kind}_id`]: id(`${kind === 'survey' ? 'Survey' : 'Assessment'} id`), include_responses: z.boolean().default(false), ...paging },
    }, async ({ include_responses, limit, offset, ...args }) => {
      const recordId = args[`${kind}_id`];
      const [found] = await rows(
        `select s.id,s.title,s.description,s.status,s.activity_id,${k.columns},s.share_token from ${k.table} s where s.organization_id=$1 and s.id=$2`, [recordId]);
      if (!found) throw new ToolError(`No ${kind} with id ${recordId}.`);
      const details = {
        ...found,
        public_link: found.status === 'active' ? `${appBaseUrl(new Request(session.requestUrl))}/${k.route}/${found.share_token}` : null,
        questions: (await db.query(
          `select id,question_text,question_type,options${kind === 'assessment' ? ',correct_answer,points' : ',required'} from ${k.questions} where ${k.key}=$1 order by sort_order,id`, [recordId])).rows,
      };
      if (!include_responses) return details;
      const answers = (await db.query(
        `select ${k.answerColumns},count(*) over() as total_count from ${k.answers} where ${k.key}=$1 order by submitted_at desc nulls last,id desc limit $2 offset $3`, [recordId, limit, offset])).rows;
      return pageOf(answers.map(({ total_count: _total, ...row }: any) => row), Number(answers[0]?.total_count ?? offset), offset, details);
    });
  }

  // Creates a draft with its questions, or nothing at all.
  async function create(kind: Kind, record: Record<string, unknown>, questions: Record<string, unknown>[]) {
    const k = KINDS[kind];
    if (record.activity_id) await activity(Number(record.activity_id));
    const { entitlements, subscription } = await getPlanAccess(db, tenant.organization_id);
    if (questions.length > entitlements[k.limit]) {
      throw new ToolError(`The ${subscription.plan} plan allows ${entitlements[k.limit]} questions per ${kind}. Nothing was created.`);
    }
    const created = (await insert(k.table, { ...record, status: 'draft' })).data;
    try {
      await insert(k.questions, questions.map((question, index) => ({
        ...question,
        options: question.options || [],
        [k.key]: created.id,
        sort_order: index,
      })));
    } catch (error) {
      await db.query(`delete from ${k.table} where id=$1 and organization_id=$2`, [created.id, tenant.organization_id]);
      throw error;
    }
    return { created: { id: created.id, title: created.title, status: 'draft', questions: questions.length }, next_step: `Review and publish this ${kind} in LexAMS.` };
  }

  const options = z.array(required(300, 'Choice')).min(2).max(20).describe('Choices, for multiple_choice only').optional();
  const common = { title: required(180, 'Title'), description: text(3000, 'Shown to respondents').optional(), activity_id: id('Activity it belongs to').optional() };

  function checkOptions(questions: any[]) {
    questions.forEach((question, index) => {
      const where = `Question ${index + 1}`;
      if (question.question_type === 'multiple_choice' && !question.options) throw new ToolError(`${where} is multiple_choice, so it needs options.`);
      if (question.question_type !== 'multiple_choice' && question.options) throw new ToolError(`${where}: only multiple_choice questions take options.`);
      const allowed = question.question_type === 'true_false' ? ['True', 'False'] : question.options;
      if (allowed && question.correct_answer !== undefined && !allowed.includes(question.correct_answer)) {
        throw new ToolError(`${where}: correct_answer must be exactly one of ${allowed.join(', ')}.`);
      }
    });
  }

  tool('lexams_create_survey', {
    title: 'Create survey draft',
    description: 'Create a draft survey with its questions. Rating questions are 1 to 5. The user reviews and publishes it in LexAMS.',
    write: 'create',
    input: {
      ...common,
      allow_anonymous: z.boolean().default(false),
      questions: z.array(z.strictObject({
        question_text: required(1000, 'Question'),
        question_type: z.enum(['rating', 'multiple_choice', 'text', 'yes_no']),
        options,
        required: z.boolean().default(true),
      })).min(1).max(100),
    },
  }, async ({ questions, ...record }) => {
    checkOptions(questions);
    return create('survey', given(record), questions);
  });

  tool('lexams_create_assessment', {
    title: 'Create assessment draft',
    description: 'Create a draft quiz or test with its questions. Give every auto-marked question a correct_answer. The user reviews and publishes it in LexAMS.',
    write: 'create',
    input: {
      ...common,
      assessment_type: z.enum(['pre', 'post', 'standalone']).default('standalone').describe('Before the activity, after it, or neither'),
      passing_score: z.number().int().min(1).max(100).default(70).describe('Pass mark, percent'),
      time_limit_minutes: z.number().int().min(1).max(600).optional().describe('Pro plan only'),
      questions: z.array(z.strictObject({
        question_text: required(1000, 'Question'),
        question_type: z.enum(['multiple_choice', 'true_false', 'short_answer', 'long_answer']),
        options,
        correct_answer: required(1000, 'The right answer; exactly one of the options, or True/False').optional(),
        points: z.number().int().min(0).max(100).default(1),
      })).min(1).max(100),
    },
  }, async ({ questions, ...record }) => {
    checkOptions(questions);
    const unmarked = questions.findIndex((question: any) => ['multiple_choice', 'true_false'].includes(question.question_type) && !question.correct_answer);
    if (unmarked >= 0) throw new ToolError(`Question ${unmarked + 1} needs a correct_answer.`);
    return create('assessment', given(record), questions.map((question: any) => ({
      ...question,
      options: question.question_type === 'true_false' ? ['True', 'False'] : question.options,
      correct_answer: question.correct_answer ?? null,
    })));
  });

  tool('lexams_get_analytics', {
    title: 'Get survey and assessment analytics',
    description: 'Averages, answer distributions, pass rates and pre/post improvement across surveys and assessments, with plain-language insights. Pro plan only. Narrow with filters if the result is large.',
    input: {
      activity_id: id('Only this activity').optional(),
      survey_id: id('Only this survey').optional(),
      assessment_id: id('Only this assessment').optional(),
      from: date('Submitted on or after').optional(),
      to: date('Submitted on or before').optional(),
    },
  }, async ({ activity_id, survey_id, assessment_id, from, to }) => {
    const query = new URLSearchParams(given({ activity: activity_id, survey: survey_id, assessment: assessment_id, from, to }) as any);
    const { surveys, assessments } = await call(analytics, `/api/report-analytics?${query}`);
    const { responseRecords: _responses, ...surveyResults } = surveys;
    const { submissionRecords: _submissions, ...assessmentResults } = assessments;
    return clean({ surveys: surveyResults, assessments: assessmentResults });
  });
}
