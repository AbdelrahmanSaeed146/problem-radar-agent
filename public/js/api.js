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
  jobs: (qs) => req('/jobs' + (qs ? `?${qs}` : '')),
  job: (id) => req(`/jobs/${encodeURIComponent(id)}`),
  setStatus: (id, body) =>
    req(`/jobs/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteJob: (id) => req(`/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteJobs: (ids) => req('/jobs/delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  profile: () => req('/profile'),
  savePreferences: (prefs) =>
    req('/profile/preferences', { method: 'POST', body: JSON.stringify(prefs) }),
  uploadCv: (fileName, dataBase64) =>
    req('/profile/cv', { method: 'POST', body: JSON.stringify({ fileName, dataBase64 }) }),
  deleteCv: () => req('/profile/cv', { method: 'DELETE' }),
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
