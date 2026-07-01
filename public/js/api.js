// Tiny JSON API client for the dashboard.
const BASE = '/api';

async function req(path, opts = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const msg = data && typeof data === 'object' && data.error ? data.error : res.statusText;
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  stats: () => req('/stats'),
  meta: () => req('/meta'),
  problems: (qs) => req('/problems' + (qs ? `?${qs}` : '')),
  problem: (id) => req(`/problems/${encodeURIComponent(id)}`),
  setStatus: (id, body) =>
    req(`/problems/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteProblem: (id) => req(`/problems/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteProblems: (ids) =>
    req('/problems/delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  runs: () => req('/runs'),
  reports: () => req('/reports'),
  report: (id) => req(`/reports/${encodeURIComponent(id)}`),
  settings: () => req('/settings'),
  saveSettings: (patch) => req('/settings', { method: 'POST', body: JSON.stringify(patch) }),
  clearSecret: (key) =>
    req('/settings/clear-secret', { method: 'POST', body: JSON.stringify({ key }) }),
  test: (service) => req(`/test/${service}`, { method: 'POST' }),
  runDaily: (body) => req('/run/daily', { method: 'POST', body: JSON.stringify(body) }),
  runSource: (name, body) =>
    req(`/run/source/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(body) }),
  runWeekly: (body) => req('/run/weekly', { method: 'POST', body: JSON.stringify(body || {}) }),
  sources: () => req('/sources'),
  apifyPreview: (name) => req(`/apify/preview/${encodeURIComponent(name)}`),
  import: (body) => req('/import', { method: 'POST', body: JSON.stringify(body) }),
};
