// Jobs list: filters + table with row selection, bulk delete, and detail drawer.
import { api } from '../api.js';
import { getMeta, refreshStats } from '../store.js';
import { t } from '../i18n.js';
import {
  h,
  clear,
  fmtDay,
  scoreBadge,
  statusPill,
  truncate,
  isHttp,
  openDrawer,
  toast,
} from '../ui.js';
import { renderDetail } from './detail.js';

const PAGE = 50;

const filters = {
  keyword: '',
  source: '',
  status: '',
  workMode: '',
  tier: '',
  minScore: '',
  matchedOnly: false,
  from: '',
  to: '',
  sort: 'final_score',
  offset: 0,
};

const selected = new Set();
let lastData = null;

function buildQuery() {
  const p = new URLSearchParams();
  if (filters.keyword) p.set('keyword', filters.keyword);
  if (filters.source) p.set('source', filters.source);
  if (filters.status) p.set('status', filters.status);
  if (filters.workMode) p.set('workMode', filters.workMode);
  if (filters.tier !== '') p.set('tier', filters.tier);
  if (filters.minScore !== '') p.set('minScore', filters.minScore);
  if (filters.matchedOnly) p.set('matchedOnly', 'true');
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  p.set('sort', filters.sort);
  p.set('limit', String(PAGE));
  p.set('offset', String(filters.offset));
  return p.toString();
}

function field(label, control) {
  return h('label', { class: 'field' }, [label, control]);
}

function selectEl(value, options, onChange) {
  return h(
    'select',
    { onChange: (e) => onChange(e.target.value) },
    options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)),
  );
}

export async function render(root) {
  const meta = getMeta();
  const resultsBox = h('div', {});
  let debounce;

  const reload = async () => {
    clear(resultsBox).append(h('div', { class: 'loading' }, t('jobs.loadingList')));
    try {
      const data = await api.jobs(buildQuery());
      renderResults(resultsBox, data, reload);
    } catch (err) {
      clear(resultsBox).append(h('div', { class: 'empty' }, err.message));
    }
  };
  const change = (key, val) => {
    filters[key] = val;
    filters.offset = 0;
    reload();
  };

  const sourceOpts = [
    { value: '', label: t('jobs.allSources') },
    ...meta.sources.map((s) => ({ value: s, label: s })),
  ];
  const statusOpts = [
    { value: '', label: t('jobs.allStatuses') },
    ...(meta.findingStatuses || []).map((s) => ({ value: s, label: t(`status.${s}`) })),
  ];
  const modeOpts = [
    { value: '', label: t('jobs.allModes') },
    ...(meta.workModes || []).map((m) => ({ value: m, label: t(`mode.${m}`) })),
  ];
  const tierOpts = [
    { value: '', label: t('jobs.allTiers') },
    { value: '1', label: t('tier.1') },
    { value: '2', label: t('tier.2') },
    { value: '3', label: t('tier.3') },
  ];
  const sortOpts = (meta.sortKeys || ['final_score', 'match_score', 'first_seen', 'created']).map(
    (k) => ({ value: k, label: t(`sort.${k}`) }),
  );

  const keywordInput = h('input', {
    type: 'search',
    placeholder: t('jobs.search'),
    value: filters.keyword,
    onInput: (e) => {
      clearTimeout(debounce);
      const v = e.target.value;
      debounce = setTimeout(() => change('keyword', v), 350);
    },
  });

  const filterBar = h('div', { class: 'filters' }, [
    h('label', { class: 'field wide' }, [t('jobs.keyword'), keywordInput]),
    field(
      t('jobs.source'),
      selectEl(filters.source, sourceOpts, (v) => change('source', v)),
    ),
    field(
      t('jobs.status'),
      selectEl(filters.status, statusOpts, (v) => change('status', v)),
    ),
    field(
      t('jobs.workMode'),
      selectEl(filters.workMode, modeOpts, (v) => change('workMode', v)),
    ),
    field(
      t('jobs.tier'),
      selectEl(filters.tier, tierOpts, (v) => change('tier', v)),
    ),
    field(
      t('jobs.minScore'),
      h('input', {
        type: 'number',
        min: '0',
        max: '100',
        step: '5',
        value: filters.minScore,
        onChange: (e) => change('minScore', e.target.value),
      }),
    ),
    field(
      t('jobs.from'),
      h('input', {
        type: 'date',
        value: filters.from,
        onChange: (e) => change('from', e.target.value),
      }),
    ),
    field(
      t('jobs.to'),
      h('input', {
        type: 'date',
        value: filters.to,
        onChange: (e) => change('to', e.target.value),
      }),
    ),
    field(
      t('jobs.sortBy'),
      selectEl(filters.sort, sortOpts, (v) => change('sort', v)),
    ),
    h('label', { class: 'field checkbox' }, [
      h('input', {
        type: 'checkbox',
        checked: filters.matchedOnly,
        onChange: (e) => change('matchedOnly', e.target.checked),
      }),
      t('jobs.matchedOnly'),
    ]),
  ]);

  clear(root).append(filterBar, resultsBox);
  await reload();
}

function repaint(box, reload) {
  if (lastData) renderResults(box, lastData, reload);
}

async function deleteSelected(box, reload) {
  const ids = [...selected];
  if (ids.length === 0) return;
  if (!window.confirm(t('jobs.deleteConfirm', { n: ids.length }))) return;
  try {
    const res = await api.deleteJobs(ids);
    selected.clear();
    toast(t('jobs.deleted', { n: res.deleted }), 'ok');
    refreshStats();
    await reload();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function tierPill(tier) {
  if (!tier) return h('span', { class: 'muted' }, '—');
  return h('span', { class: 'tag' }, t(`tier.${tier}`));
}

function renderResults(box, data, reload) {
  lastData = data;
  const { items, total, offset } = data;

  const bulkbar = h('div', { class: 'bulkbar' });
  const selectAll = h('input', {
    type: 'checkbox',
    checked: items.length > 0 && items.every((it) => selected.has(it.sourceItemId)),
    onChange: (e) => {
      if (e.target.checked) items.forEach((it) => selected.add(it.sourceItemId));
      else items.forEach((it) => selected.delete(it.sourceItemId));
      repaint(box, reload);
    },
  });
  const delBtn = h(
    'button',
    {
      class: 'btn sm danger',
      disabled: selected.size === 0,
      onClick: () => deleteSelected(box, reload),
    },
    `${t('common.deleteSelected')}`,
  );
  bulkbar.append(
    h('label', { class: 'row', style: 'gap:6px' }, [selectAll, t('common.selectAll')]),
    h('span', { class: 'muted' }, t('jobs.selected', { n: selected.size })),
    h('div', { class: 'spacer' }),
    delBtn,
  );

  if (!items.length) {
    clear(box).append(
      bulkbar,
      h('div', { class: 'card' }, [h('div', { class: 'empty' }, t('jobs.empty'))]),
    );
    return;
  }

  const rows = items.map((it) => {
    const m = it.match;
    const cb = h('input', {
      type: 'checkbox',
      checked: selected.has(it.sourceItemId),
      onClick: (e) => e.stopPropagation(),
      onChange: (e) => {
        if (e.target.checked) selected.add(it.sourceItemId);
        else selected.delete(it.sourceItemId);
        repaint(box, reload);
      },
    });
    return h('tr', { class: 'clickable', onClick: () => openItem(it.sourceItemId, reload) }, [
      h('td', { class: 'check' }, [cb]),
      h('td', {}, [scoreBadge(m ? m.finalScore : null)]),
      h('td', {}, [
        h('div', { class: 'cell-title' }, it.title || '(untitled)'),
        m && m.reasons && m.reasons.length
          ? h('div', { class: 'cell-sub' }, truncate(m.reasons[0], 140))
          : null,
      ]),
      h('td', {}, [
        h('div', {}, it.company || '—'),
        it.location ? h('div', { class: 'cell-sub' }, truncate(it.location, 60)) : null,
      ]),
      h('td', { class: 'nowrap' }, it.source),
      h('td', {}, [statusPill(it.status)]),
      h('td', { class: 'nowrap' }, m ? t(`mode.${m.workMode}`) : it.workModeRaw || '—'),
      h('td', {}, [tierPill(m ? m.geoTier : null)]),
      h('td', { class: 'nowrap muted' }, fmtDay(it.sourceCreatedAt || it.firstSeenAt)),
      h(
        'td',
        {},
        isHttp(it.applyUrl || it.sourceUrl)
          ? h(
              'a',
              {
                href: it.applyUrl || it.sourceUrl,
                target: '_blank',
                rel: 'noopener',
                onClick: (e) => e.stopPropagation(),
              },
              '↗',
            )
          : '',
      ),
    ]);
  });

  const table = h('div', { class: 'table-wrap' }, [
    h('table', {}, [
      h('thead', {}, [
        h('tr', {}, [
          h('th', { class: 'check' }, ''),
          h('th', {}, t('jobs.colScore')),
          h('th', {}, t('jobs.colJob')),
          h('th', {}, t('jobs.colCompany')),
          h('th', {}, t('jobs.colSource')),
          h('th', {}, t('jobs.colStatus')),
          h('th', {}, t('jobs.colMode')),
          h('th', {}, t('jobs.colTier')),
          h('th', {}, t('jobs.colCreated')),
          h('th', {}, ''),
        ]),
      ]),
      h('tbody', {}, rows),
    ]),
  ]);

  const from = offset + 1;
  const to = offset + items.length;
  const pager = h('div', { class: 'pager' }, [
    h('span', {}, t('jobs.range', { from, to, total })),
    h(
      'button',
      { class: 'btn sm', disabled: offset === 0, onClick: () => changeOffset(-PAGE, reload) },
      t('jobs.prev'),
    ),
    h(
      'button',
      { class: 'btn sm', disabled: to >= total, onClick: () => changeOffset(PAGE, reload) },
      t('jobs.next'),
    ),
  ]);

  clear(box).append(bulkbar, table, pager);
}

function changeOffset(delta, reload) {
  filters.offset = Math.max(0, (filters.offset || 0) + delta);
  reload();
}

async function openItem(id, reload) {
  try {
    const detail = await api.job(id);
    openDrawer(renderDetail(detail, { onChanged: reload, onDeleted: reload }));
  } catch (err) {
    toast(err.message, 'err');
  }
}
