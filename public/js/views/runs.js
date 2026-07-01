// Run history table.
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, clear, fmtDate } from '../ui.js';

function statusPill(status) {
  const map = { success: 'ok', running: 'warn', error: 'dead' };
  return h('span', { class: `pill ${map[status] || 'off'}` }, status || '—');
}

export async function render(root) {
  const data = await api.runs();
  const runs = data.runs || [];

  if (!runs.length) {
    clear(root).append(
      h('div', { class: 'card' }, [h('div', { class: 'empty' }, t('runs.empty'))]),
    );
    return;
  }

  const rows = runs.map((r) =>
    h('tr', {}, [
      h('td', { class: 'nowrap' }, fmtDate(r.started_at)),
      h('td', {}, r.run_type),
      h('td', {}, [statusPill(r.status)]),
      h('td', {}, String(r.collected_count ?? 0)),
      h('td', {}, String(r.filtered_count ?? 0)),
      h('td', {}, String(r.classified_count ?? 0)),
      h('td', {}, String(r.reported_count ?? 0)),
      h('td', { class: 'nowrap' }, r.finished_at ? fmtDate(r.finished_at) : '—'),
      h('td', { class: 'muted' }, r.error_message || ''),
    ]),
  );

  const table = h('div', { class: 'table-wrap' }, [
    h('table', {}, [
      h('thead', {}, [
        h('tr', {}, [
          h('th', {}, t('runs.started')),
          h('th', {}, t('runs.type')),
          h('th', {}, t('runs.status')),
          h('th', {}, t('runs.collected')),
          h('th', {}, t('runs.filtered')),
          h('th', {}, t('runs.classified')),
          h('th', {}, t('runs.reported')),
          h('th', {}, t('runs.finished')),
          h('th', {}, t('runs.error')),
        ]),
      ]),
      h('tbody', {}, rows),
    ]),
  ]);

  clear(root).append(table);
}
