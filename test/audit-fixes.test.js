import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { encodeJsonColumns } from '../shared/jsonb.js';
import { normalizePlanningTask } from '../shared/planning.js';

const root = new URL('../', import.meta.url);
const source = path => readFile(new URL(path, root), 'utf8');

test('question options are encoded as JSON, not as a Postgres array', () => {
  assert.deepEqual(
    encodeJsonColumns({ question_text: 'Q', options: ['Yes', 'No'], points: 1 }),
    { question_text: 'Q', options: '["Yes","No"]', points: 1 },
  );
  assert.equal(encodeJsonColumns({ options: [] }).options, '[]');
  assert.equal(encodeJsonColumns({ options: null }).options, null);
});

test('a task read from the database keeps its due date when only the status changes', () => {
  const stored = { title: 'Book hall', due_date: new Date(2026, 11, 9), status: 'todo' };
  const task = normalizePlanningTask({ ...stored, status: 'done' });
  assert.equal(task.due_date, '2026-12-09');
  assert.equal(task.status, 'done');
});

test('a questionnaire is removed when its questions cannot be saved', async () => {
  assert.match(await source('src/pages/Surveys.jsx'), /questionsError\) \{[\s\S]*?from\('surveys'\)\.delete\(\)/);
  assert.match(await source('src/pages/Assessments.jsx'), /questionsError\) \{[\s\S]*?from\('assessments'\)\.delete\(\)/);
});

test('the retired public data endpoint stays removed', async () => {
  await assert.rejects(access(new URL('netlify/functions/public-data.ts', root)));
  assert.doesNotMatch(await source('src/lib/api.js'), /public-data/);
});

test('timed assessments submit from an effect so the latest answers are sent', async () => {
  const page = await source('src/pages/public/AssessmentPublic.jsx');
  assert.match(page, /useEffect\(\(\)=>\{if\(timeLeft===0\)submit\(null,true\)\},\[timeLeft\]\)/);
  assert.doesNotMatch(page, /setTimeLeft\(v=>/);
});
