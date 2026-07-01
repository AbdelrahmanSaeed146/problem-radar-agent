// Reports list; click a row to view the full report body in the drawer.
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, clear, fmtDate, openDrawer, closeDrawer, toast } from '../ui.js';

function sentPill(sent) {
  return sent
    ? h('span', { class: 'pill ok' }, t('reports.sentPill'))
    : h('span', { class: 'pill off' }, t('reports.unsentPill'));
}

async function openReport(id) {
  try {
    const r = await api.report(id);
    openDrawer(
      h('div', {}, [
        h('div', { class: 'drawer-head' }, [
          h('h2', {}, r.title || 'Report'),
          h('button', { class: 'btn ghost sm', onClick: () => closeDrawer() }, '✕'),
        ]),
        h('div', { class: 'drawer-body' }, [
          h('section', {}, [
            h('div', { class: 'row' }, [
              h('span', { class: 'pill off' }, r.report_type),
              sentPill(r.sent_to_telegram),
            ]),
            h('p', { class: 'muted', style: 'margin-top:8px' }, [
              `${t('reports.created')} ${fmtDate(r.created_at)}`,
              r.sent_at ? ` · ${t('reports.sent')} ${fmtDate(r.sent_at)}` : '',
            ]),
          ]),
          h('section', {}, [
            h('h3', {}, t('reports.body')),
            h('div', { class: 'bodytext', style: 'max-height:none' }, r.body || ''),
          ]),
        ]),
      ]),
    );
  } catch (err) {
    toast(err.message, 'err');
  }
}

export async function render(root) {
  const data = await api.reports();
  const reports = data.reports || [];

  if (!reports.length) {
    clear(root).append(
      h('div', { class: 'card' }, [h('div', { class: 'empty' }, t('reports.empty'))]),
    );
    return;
  }

  const rows = reports.map((r) =>
    h('tr', { class: 'clickable', onClick: () => openReport(r.id) }, [
      h('td', { class: 'cell-title' }, r.title || '(untitled)'),
      h('td', {}, r.report_type),
      h('td', {}, [sentPill(r.sent_to_telegram)]),
      h('td', { class: 'nowrap muted' }, fmtDate(r.created_at)),
      h('td', { class: 'nowrap muted' }, r.sent_at ? fmtDate(r.sent_at) : '—'),
    ]),
  );

  const table = h('div', { class: 'table-wrap' }, [
    h('table', {}, [
      h('thead', {}, [
        h('tr', {}, [
          h('th', {}, t('reports.title')),
          h('th', {}, t('reports.type')),
          h('th', {}, t('reports.telegram')),
          h('th', {}, t('reports.created')),
          h('th', {}, t('reports.sent')),
        ]),
      ]),
      h('tbody', {}, rows),
    ]),
  ]);

  clear(root).append(table);
}
