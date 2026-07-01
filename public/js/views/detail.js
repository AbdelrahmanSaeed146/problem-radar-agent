// Problem detail drawer: full classification, score breakdown, evidence, body,
// review actions (status + notes), and delete.
import { api } from '../api.js';
import { getMeta, refreshStats } from '../store.js';
import { t, tStatus } from '../i18n.js';
import { h, clear, fmtDate, scoreBadge, statusPill, isHttp, closeDrawer, toast } from '../ui.js';

const SUB_SCORES = [
  ['painScore', 'score.pain'],
  ['moneySignalScore', 'score.money'],
  ['urgencyScore', 'score.urgency'],
  ['frequencySignalScore', 'score.frequency'],
  ['soloFeasibilityScore', 'score.solo'],
  ['egyptFitScore', 'score.egypt'],
];

function kv(label, value) {
  if (value == null || value === '') return null;
  const dd = value instanceof Node ? h('dd', {}, [value]) : h('dd', {}, String(value));
  return [h('dt', {}, label), dd];
}

function bars(c) {
  const rows = SUB_SCORES.map(([key, label]) =>
    h('div', { class: 'bar-row' }, [
      h('span', {}, t(label)),
      h('div', { class: 'bar-track' }, [
        h('div', {
          class: 'bar-fill',
          style: `width:${Math.max(0, Math.min(100, Number(c[key] ?? 0) * 10))}%`,
        }),
      ]),
      h('span', { class: 'bar-val' }, String(Number(c[key] ?? 0))),
    ]),
  );
  return h('div', { class: 'bars' }, rows);
}

export function renderDetail(initial, opts = {}) {
  const onChanged = opts.onChanged || (() => {});
  const onDeleted = opts.onDeleted || onChanged;
  const container = h('div', {});

  function paint(d) {
    const c = d.classification;

    const delBtn = h(
      'button',
      {
        class: 'btn ghost sm danger',
        title: t('common.delete'),
        onClick: async () => {
          if (!window.confirm(t('problems.deleteOne'))) return;
          try {
            await api.deleteProblem(d.sourceItemId);
            toast(t('problems.deleted', { n: 1 }), 'ok');
            closeDrawer();
            refreshStats();
            onDeleted();
          } catch (err) {
            toast(err.message, 'err');
          }
        },
      },
      '🗑',
    );

    const head = h('div', { class: 'drawer-head' }, [
      h('h2', {}, d.title || '(untitled)'),
      h('div', { class: 'row', style: 'gap:4px' }, [
        delBtn,
        h('button', { class: 'btn ghost sm', onClick: () => closeDrawer() }, '✕'),
      ]),
    ]);

    const metaKv = h('dl', { class: 'kv' });
    const metaPairs = [
      kv(t('field.source'), d.source + (d.subreddit ? ` · r/${d.subreddit}` : '')),
      kv(t('field.status'), statusPill(d.status)),
      kv(t('field.language'), d.language),
      kv(t('field.created'), fmtDate(d.sourceCreatedAt)),
      kv(t('field.firstSeen'), fmtDate(d.firstSeenAt)),
      d.engagement
        ? kv(
            t('field.engagement'),
            [
              d.engagement.score != null ? `score ${d.engagement.score}` : null,
              d.engagement.numComments != null ? `${d.engagement.numComments} comments` : null,
              d.engagement.upvoteRatio != null
                ? `${Math.round(d.engagement.upvoteRatio * 100)}% up`
                : null,
            ]
              .filter(Boolean)
              .join(' · ') || null,
          )
        : null,
      c ? kv(t('field.classifier'), `${c.aiProvider}:${c.aiModel}`) : null,
      c ? kv(t('field.classified'), fmtDate(c.classifiedAt)) : null,
    ];
    for (const pair of metaPairs) if (pair) metaKv.append(...pair);

    const linkSection = isHttp(d.sourceUrl)
      ? h('section', {}, [
          h('h3', {}, t('detail.sourceLink')),
          h('a', { href: d.sourceUrl, target: '_blank', rel: 'noopener' }, d.sourceUrl),
        ])
      : h('section', {}, [
          h('h3', {}, t('detail.sourceRef')),
          h('span', { class: 'muted' }, d.sourceUrl),
        ]);

    const statuses = getMeta().findingStatuses || [];
    const statusBtns = h(
      'div',
      { class: 'status-actions' },
      statuses.map((s) =>
        h(
          'button',
          {
            class: `btn sm ${s === d.status ? 'active' : ''}`,
            onClick: async () => {
              try {
                const updated = await api.setStatus(d.sourceItemId, { status: s });
                toast(t('detail.marked', { s: tStatus(s) }), 'ok');
                onChanged();
                paint(updated);
              } catch (err) {
                toast(err.message, 'err');
              }
            },
          },
          tStatus(s),
        ),
      ),
    );

    const notesArea = h('textarea', { placeholder: t('detail.notesPlaceholder') }, d.notes || '');
    const notesSave = h(
      'button',
      {
        class: 'btn sm primary',
        onClick: async () => {
          try {
            const updated = await api.setStatus(d.sourceItemId, { notes: notesArea.value });
            toast(t('detail.notesSaved'), 'ok');
            onChanged();
            paint(updated);
          } catch (err) {
            toast(err.message, 'err');
          }
        },
      },
      t('common.saveNotes'),
    );

    const sections = [
      head,
      h('div', { class: 'drawer-body' }, [
        c
          ? h('section', {}, [
              h('div', { class: 'row' }, [
                scoreBadge(c.finalScore),
                h('strong', {}, t('detail.finalScore')),
                c.isProblem
                  ? h('span', { class: 'pill ok' }, t('detail.problem'))
                  : h('span', { class: 'pill rejected' }, t('detail.notProblem')),
              ]),
            ])
          : h('section', {}, [h('span', { class: 'muted' }, t('detail.notClassified'))]),
        h('section', {}, [h('h3', {}, t('detail.details')), metaKv]),
        h('section', {}, [h('h3', {}, t('detail.reviewStatus')), statusBtns]),
        c ? h('section', {}, [h('h3', {}, t('detail.scoreBreakdown')), bars(c)]) : null,
        c && c.evidenceQuote
          ? h('section', {}, [
              h('h3', {}, t('detail.evidence')),
              h('div', { class: 'quote' }, c.evidenceQuote),
            ])
          : null,
        c ? classificationSection(c) : null,
        linkSection,
        d.body
          ? h('section', {}, [
              h('h3', {}, t('detail.originalText')),
              h('div', { class: 'bodytext' }, d.body),
            ])
          : null,
        d.commentsSample && d.commentsSample.length
          ? h('section', {}, [
              h('h3', {}, t('detail.comments', { n: d.commentsSample.length })),
              ...d.commentsSample.map((cm) => h('div', { class: 'comment' }, cm)),
            ])
          : null,
        h('section', {}, [
          h('h3', {}, t('common.notes')),
          notesArea,
          h('div', { class: 'row', style: 'margin-top:8px' }, [notesSave]),
        ]),
      ]),
    ];

    clear(container).append(...sections.filter(Boolean));
  }

  paint(initial);
  return container;
}

function classificationSection(c) {
  const dl = h('dl', { class: 'kv' });
  const pairs = [
    kv(t('field.targetUser'), c.targetUser),
    kv(t('field.currentBadSolution'), c.currentBadSolution),
    kv(t('field.possibleOffer'), c.possibleOffer),
    c.productType && c.productType.length
      ? [
          h('dt', {}, t('field.productType')),
          h(
            'dd',
            {},
            c.productType.map((p) => h('span', { class: 'tag' }, p)),
          ),
        ]
      : null,
    kv(t('field.manualMvp'), c.manualMvp),
    kv(t('field.nextAction'), c.nextAction),
    kv(t('field.rejectReason'), c.rejectReason),
    c.themeKey && c.themeKey !== 'unthemed'
      ? kv(t('field.theme'), c.themeKey.replace(/-/g, ' / '))
      : null,
  ];
  for (const p of pairs) if (p) dl.append(...p);
  if (!dl.children.length) return null;
  return h('section', {}, [h('h3', {}, t('detail.classification')), dl]);
}
