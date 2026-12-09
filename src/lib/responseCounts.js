import { useEffect, useState } from 'react';
import { apiClient } from './api';
import { isReportingPreviewDemo, getPreviewResponseRows } from './reportPreviewDemo';
import { summariseAssessmentSubmissions, summariseSurveyResponses } from './responseSummary';

// Per-survey response counts and per-assessment submission stats for the
// list pages. Only the id columns are fetched, scoped to the organisation by
// the data API, so this stays light even for large workspaces.

function useRows(table, columns, previewKey) {
  const demo = isReportingPreviewDemo();
  const [rows, setRows] = useState(() => (demo ? getPreviewResponseRows()[previewKey] : null));
  useEffect(() => {
    if (demo) return undefined;
    let active = true;
    apiClient.from(table).select(columns).then(({ data, error }) => {
      if (active) setRows(error ? null : data || []);
    });
    return () => { active = false; };
  }, [demo, table, columns]);
  return rows;
}

export function useSurveyResponseCounts() {
  const rows = useRows('survey_responses', 'survey_id', 'surveyResponses');
  return rows ? summariseSurveyResponses(rows) : null;
}

export function useAssessmentStats() {
  const rows = useRows('assessment_submissions', 'assessment_id,passed,submitted_at', 'assessmentSubmissions');
  return rows ? summariseAssessmentSubmissions(rows) : null;
}
