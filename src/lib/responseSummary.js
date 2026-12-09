// Pure counting helpers for the survey and assessment lists. No imports, so
// they run in Node tests as well as the browser.

export function summariseSurveyResponses(rows = []) {
  const counts = new Map();
  for (const row of rows) counts.set(row.survey_id, (counts.get(row.survey_id) || 0) + 1);
  return counts;
}

export function summariseAssessmentSubmissions(rows = []) {
  const stats = new Map();
  for (const row of rows) {
    if (!row.submitted_at) continue;
    const entry = stats.get(row.assessment_id) || { count: 0, passed: 0 };
    entry.count += 1;
    if (row.passed) entry.passed += 1;
    stats.set(row.assessment_id, entry);
  }
  return stats;
}
