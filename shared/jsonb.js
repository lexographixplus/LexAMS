// Columns stored as jsonb in the tables the generic data API writes to.
const JSONB_COLUMNS = new Set(['options', 'answers', 'payload']);

// The Postgres driver sends a JavaScript array as an SQL array ({"a","b"}),
// which a jsonb column rejects. Encode these values as JSON text instead.
export function encodeJsonColumns(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key,
    JSONB_COLUMNS.has(key) && value !== null && typeof value === 'object' ? JSON.stringify(value) : value,
  ]));
}
