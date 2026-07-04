// Job detail drawer: full match verdict, reasons/red flags, description,
// review actions (status + notes), apply link, and delete.
import { api } from '../api.js';
import { getMeta, refreshStats } from '../store.js';
import { t, tStatus } from '../i18n.js';
import { h, clear, fmtDate, scoreBadge, statusPill, isHttp, closeDrawer, toast } from '../ui.js';

function kv(label, value) {
  if (value == null || value === '') return null;
  const dd = value instanceof Node ? h('dd', {}, [value]) : h('dd', {}, String(value));
  return [h('dt', {}, label), dd];
}

export function renderDetail(initial, opts = {}) {
  const onChanged = opts.onChanged || (() => {});
  const onDeleted = opts.onDeleted || onChanged;
  const container = h('div', {});

  function paint(d) {
    const m = d.match;

    const delBtn = h(
      'button',
      {
        class: 'btn ghost sm danger',
        title: t('common.delete'),
        onClick: async () => {
          if (!window.confirm(t('jobs.deleteOne'))) return;
          try {
            await api.deleteJob(d.sourceItemId);
            toast(t('jobs.deleted', { n: 1 }), 'ok');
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
      kv(t('field.company'), d.company),
      kv(t('field.location'), d.location),
      kv(t('field.source'), d.source),
      kv(t('field.status'), statusPill(d.status)),
      m ? kv(t('field.workMode'), t(`mode.${m.workMode}`)) : kv(t('field.workMode'), d.workModeRaw),
      m ? kv(t('field.tier'), t(`tier.${m.geoTier}`)) : null,
      kv(t('field.salary'), d.salary),
      d.tags && d.tags.length
        ? [
            h('dt', {}, t('field.tags')),
            h(
              'dd',
              {},
              d.tags.map((p) => h('span', { class: 'tag' }, p)),
            ),
          ]
        : null,
      kv(t('field.language'), d.language),
      kv(t('field.created'), fmtDate(d.sourceCreatedAt)),
      kv(t('field.firstSeen'), fmtDate(d.firstSeenAt)),
      m ? kv(t('field.matcher'), `${m.aiProvider}:${m.aiModel}`) : null,
      m ? kv(t('field.matched'), fmtDate(m.matchedAt)) : null,
    ];
    for (const pair of metaPairs) if (pair) metaKv.append(...pair);

    const applyUrl = (m && m.applyUrl) || d.applyUrl || d.sourceUrl;
    const applySection = isHttp(applyUrl)
      ? h('section', {}, [
          h('h3', {}, t('detail.applyLink')),
          h('a', { class: 'btn sm primary', href: applyUrl, target: '_blank', rel: 'noopener' }, '↗ Apply'),
          h('div', { class: 'muted', style: 'margin-top:6px;font-size:12px;word-break:break-all' }, applyUrl),
        ])
      : null;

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
        m
          ? h('section', {}, [
              h('div', { class: 'row' }, [
                scoreBadge(m.finalScore),
                h('strong', {}, t('detail.finalScore')),
                h('span', { class: 'muted' }, `${t('detail.matchScore')}: ${m.matchScore}%`),
                h('span', { class: 'tag' }, t(`tier.${m.geoTier}`)),
              ]),
            ])
          : h('section', {}, [h('span', { class: 'muted' }, t('detail.notMatched'))]),
        h('section', {}, [h('h3', {}, t('detail.details')), metaKv]),
        h('section', {}, [h('h3', {}, t('detail.reviewStatus')), statusBtns]),
        m && m.reasons && m.reasons.length
          ? h('section', {}, [
              h('h3', {}, t('detail.reasons')),
              ...m.reasons.map((r) => h('div', { class: 'quote' }, r)),
            ])
          : null,
        m && m.redFlags && m.redFlags.length
          ? h('section', {}, [
              h('h3', {}, t('detail.redFlags')),
              ...m.redFlags.map((r) => h('div', { class: 'comment' }, `⚠ ${r}`)),
            ])
          : null,
        applySection,
        linkSection,
        d.description
          ? h('section', {}, [
              h('h3', {}, t('detail.originalText')),
              h('div', { class: 'bodytext' }, d.description),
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
