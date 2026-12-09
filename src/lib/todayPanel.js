// Works out which activities are running today and how check-in is going,
// for the Dashboard's Today panel. No imports, so it runs in Node tests.

function isoDay(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function dayDiff(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

const CLOSED = /^(completed|closed|cancell?ed|draft)$/i;
const CHECKED_IN = new Set(['present', 'late']);

export function todaysActivities({ activities = [], attendance = [], getRegistered = () => [], today }) {
  const day = isoDay(today);
  if (!day) return [];
  return activities
    .filter(activity => !CLOSED.test(String(activity.status || '').trim()))
    .map(activity => {
      const start = isoDay(activity.start_date);
      if (!start || start > day) return null;
      const end = isoDay(activity.end_date) || start;
      if (end < day) return null;
      const sessions = Math.max(1, Number(activity.sessions) || 1);
      const dayNumber = Math.min(sessions, dayDiff(start, day) + 1);
      const sessionLabel = `Day ${dayNumber}`;
      const registered = getRegistered(activity.id).length;
      const checkedIn = new Set(attendance
        .filter(row => row.activity_id === activity.id && row.session_label === sessionLabel && CHECKED_IN.has(row.status))
        .map(row => row.participant_id)).size;
      return { activity, sessionLabel, dayNumber, sessions, registered, checkedIn };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.activity.title || '').localeCompare(String(b.activity.title || '')));
}
