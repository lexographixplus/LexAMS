function normalizeError(error) {
  if (!error) return null;
  if (typeof error === 'string') return { message: error };
  return { message: error.message || 'Request failed' };
}

class QueryBuilder {
  constructor(table) {
    this.table = table;
    this.operation = 'select';
    this.payload = null;
    this.filters = [];
    this.orderBy = null;
    this.singleRow = false;
    this.columns = '*';
  }

  select(columns = '*') { this.columns = columns; return this; }
  insert(payload) { this.operation = 'insert'; this.payload = payload; return this; }
  update(payload) { this.operation = 'update'; this.payload = payload; return this; }
  upsert(payload, options = {}) { this.operation = 'upsert'; this.payload = payload; this.onConflict = options.onConflict || null; return this; }
  delete() { this.operation = 'delete'; return this; }
  eq(column, value) { this.filters.push({ column, operator: 'eq', value }); return this; }
  order(column, options = {}) { this.orderBy = { column, ascending: options.ascending !== false }; return this; }
  single() { this.singleRow = true; return this.execute(); }

  async execute() {
    try {
      const response = await fetch('/api/data', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          table: this.table,
          operation: this.operation,
          payload: this.payload,
          filters: this.filters,
          orderBy: this.orderBy,
          single: this.singleRow,
          columns: this.columns,
          onConflict: this.onConflict,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) return { data: null, error: normalizeError(body.error || body.message || `Request failed (${response.status})`) };
      return { data: body.data ?? null, error: null };
    } catch (error) {
      return { data: null, error: normalizeError(error) };
    }
  }

  then(resolve, reject) { return this.execute().then(resolve, reject); }
}

function makeStorage(state) {
  return {
    async upload(file) {
      try {
        const form = new FormData();
        form.append('file', file);
        const response = await fetch('/api/logo', { method: 'POST', credentials: 'include', body: form });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) return { data: null, error: normalizeError(body.error || body.message) };
        state.storageUrls[body.key] = body.publicUrl;
        return { data: { key: body.key, publicUrl: body.publicUrl }, error: null };
      } catch (error) {
        return { data: null, error: normalizeError(error) };
      }
    },
  };
}

function makeApiClient() {
  const state = { storageUrls: {} };
  return {
    from(table) { return new QueryBuilder(table); },
    storage: makeStorage(state),
  };
}

export const apiClient = makeApiClient();
