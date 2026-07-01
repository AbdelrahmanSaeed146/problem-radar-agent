// Problems list: filters + table with row selection, bulk delete, and detail drawer.
import { api } from '../api.js';
import { getMeta } from '../store.js';
import { refreshStats } from '../store.js';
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
  productType: '',
  minScore: '',
  isProblem: '',
  hasEvidence: false,
  classifiedOnly: false,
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
  if (filters.productType) p.set('productType', filters.productType);
  if (filters.minScore !== '') p.set('minScore', filters.minScore);
  if (filters.isProblem !== '') p.set('isProblem', filters.isProblem);
  if (filters.hasEvidence) p.set('hasEvidence', 'true');
  if (filters.classifiedOnly) p.set('classifiedOnly', 'true');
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
    clear(resultsBox).append(h('div', { class: 'loading' }, t('problems.loadingList')));
    try {
      const data = await api.problems(buildQuery());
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
    { value: '', label: t('problems.allSources') },
    ...meta.sources.map((s) => ({ value: s, label: s })),
  ];
  const statusOpts = [
    { value: '', label: t('problems.allStatuses') },
    ...(meta.findingStatuses || []).map((s) => ({ value: s, label: t(`status.${s}`) })),
  ];
  const ptOpts = [
    { value: '', label: t('problems.allProducts') },
    ...(meta.productTypes || []).map((s) => ({ value: s, label: s.replace(/_/g, ' ') })),
  ];
  const sortOpts = (meta.sortKeys || ['final_score', 'first_seen', 'pain', 'money', 'created']).map(
    (k) => ({ value: k, label: t(`sort.${k}`) }),
  );
  const isProblemOpts = [
    { value: '', label: t('problems.both') },
    { value: 'true', label: t('problems.problemsOnly') },
    { value: 'false', label: t('problems.rejectedOnly') },
  ];

  const keywordInput = h('input', {
    type: 'search',
    placeholder: t('problems.search'),
    value: filters.keyword,
    onInput: (e) => {
      clearTimeout(debounce);
      const v = e.target.value;
      debounce = setTimeout(() => change('keyword', v), 350);
    },
  });

  const filterBar = h('div', { class: 'filters' }, [
    h('label', { class: 'field wide' }, [t('problems.keyword'), keywordInput]),
    field(
      t('problems.source'),
      selectEl(filters.source, sourceOpts, (v) => change('source', v)),
    ),
    field(
      t('problems.status'),
      selectEl(filters.status, statusOpts, (v) => change('status', v)),
    ),
    field(
      t('problems.product'),
      selectEl(filters.productType, ptOpts, (v) => change('productType', v)),
    ),
    field(
      t('problems.show'),
      selectEl(filters.isProblem, isProblemOpts, (v) => change('isProblem', v)),
    ),
    field(
      t('problems.minScore'),
      h('input', {
        type: 'number',
        min: '0',
        max: '10',
        step: '0.5',
        value: filters.minScore,
        onChange: (e) => change('minScore', e.target.value),
      }),
    ),
    field(
      t('problems.from'),
      h('input', {
        type: 'date',
        value: filters.from,
        onChange: (e) => change('from', e.target.value),
      }),
    ),
    field(
      t('problems.to'),
      h('input', {
        type: 'date',
        value: filters.to,
        onChange: (e) => change('to', e.target.value),
      }),
    ),
    field(
      t('problems.sortBy'),
      selectEl(filters.sort, sortOpts, (v) => change('sort', v)),
    ),
    h('label', { class: 'field checkbox' }, [
      h('input', {
        type: 'checkbox',
        checked: filters.hasEvidence,
        onChange: (e) => change('hasEvidence', e.target.checked),
      }),
      t('problems.hasEvidence'),
    ]),
    h('label', { class: 'field checkbox' }, [
      h('input', {
        type: 'checkbox',
        checked: filters.classifiedOnly,
        onChange: (e) => change('classifiedOnly', e.target.checked),
      }),
      t('problems.classifiedOnly'),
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
  if (!window.confirm(t('problems.deleteConfirm', { n: ids.length }))) return;
  try {
    const res = await api.deleteProblems(ids);
    selected.clear();
    toast(t('problems.deleted', { n: res.deleted }), 'ok');
    refreshStats();
    await reload();
  } catch (err) {
    toast(err.message, 'err');
  }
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
    h('span', { class: 'muted' }, t('problems.selected', { n: selected.size })),
    h('div', { class: 'spacer' }),
    delBtn,
  );

  if (!items.length) {
    clear(box).append(
      bulkbar,
      h('div', { class: 'card' }, [h('div', { class: 'empty' }, t('problems.empty'))]),
    );
    return;
  }

  const rows = items.map((it) => {
    const c = it.classification;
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
      h('td', {}, [scoreBadge(c ? c.finalScore : null)]),
      h('td', {}, [
        h('div', { class: 'cell-title' }, it.title || '(untitled)'),
        c && c.problemSummary
          ? h('div', { class: 'cell-sub' }, truncate(c.problemSummary, 140))
          : null,
      ]),
      h('td', { class: 'nowrap' }, [
        h('div', {}, it.source),
        it.subreddit ? h('div', { class: 'cell-sub' }, `r/${it.subreddit}`) : null,
      ]),
      h('td', {}, [statusPill(it.status)]),
      h(
        'td',
        {},
        c && c.productType && c.productType.length
          ? c.productType.map((p) => h('span', { class: 'tag' }, p))
          : h('span', { class: 'muted' }, '—'),
      ),
      h('td', { class: 'nowrap muted' }, fmtDay(it.sourceCreatedAt || it.firstSeenAt)),
      h(
        'td',
        {},
        c && c.evidenceQuote
          ? h('div', { class: 'evidence-prev' }, `“${truncate(c.evidenceQuote, 90)}”`)
          : h('span', { class: 'muted' }, '—'),
      ),
      h(
        'td',
        {},
        isHttp(it.sourceUrl)
          ? h(
              'a',
              {
                href: it.sourceUrl,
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
          h('th', {}, t('problems.colScore')),
          h('th', {}, t('problems.colProblem')),
          h('th', {}, t('problems.colSource')),
          h('th', {}, t('problems.colStatus')),
          h('th', {}, t('problems.colProduct')),
          h('th', {}, t('problems.colCreated')),
          h('th', {}, t('problems.colEvidence')),
          h('th', {}, ''),
        ]),
      ]),
      h('tbody', {}, rows),
    ]),
  ]);

  const from = offset + 1;
  const to = offset + items.length;
  const pager = h('div', { class: 'pager' }, [
    h('span', {}, t('problems.range', { from, to, total })),
    h(
      'button',
      { class: 'btn sm', disabled: offset === 0, onClick: () => changeOffset(-PAGE, reload) },
      t('problems.prev'),
    ),
    h(
      'button',
      { class: 'btn sm', disabled: to >= total, onClick: () => changeOffset(PAGE, reload) },
      t('problems.next'),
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
    const detail = await api.problem(id);
    openDrawer(renderDetail(detail, { onChanged: reload, onDeleted: reload }));
  } catch (err) {
    toast(err.message, 'err');
  }
}
