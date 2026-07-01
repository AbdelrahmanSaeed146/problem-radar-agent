// Sources page: per-source status, credentials, last run, and (real) run controls.
import { api } from '../api.js';
import { refreshStats } from '../store.js';
import { t } from '../i18n.js';
import { h, clear, fmtDate, openDrawer, closeDrawer, toast } from '../ui.js';

function statusPill(s) {
  if (!s.runnable && s.kind !== 'telegram') {
    return s.enabled
      ? h('span', { class: 'pill ok' }, t('sources.enabled'))
      : h('span', { class: 'pill off' }, t('sources.disabled'));
  }
  if (s.ready) return h('span', { class: 'pill ok' }, t('sources.ready'));
  if (s.enabled && !s.configured) return h('span', { class: 'pill warn' }, t('sources.needsCreds'));
  return h('span', { class: 'pill off' }, t('sources.disabled'));
}

function lastRunLine(s) {
  const lr = s.lastRun;
  if (!lr) return h('div', { class: 'muted', style: 'font-size:12px' }, t('sources.noRuns'));
  const bits = `${lr.status} · collected ${lr.collected} · kept ${lr.kept} · classified ${lr.classified}`;
  return h('div', { style: 'font-size:12px;margin-top:6px' }, [
    h('span', { class: `pill ${lr.status === 'success' ? 'ok' : 'dead'}` }, lr.mode),
    ' ',
    h('span', { class: 'muted' }, `${fmtDate(lr.startedAt)} — ${bits}`),
    lr.error ? h('div', { style: 'margin-top:4px;color:var(--red)' }, lr.error) : null,
    lr.metadata && lr.metadata.runId
      ? h(
          'div',
          { class: 'muted', style: 'margin-top:4px' },
          `apify run ${lr.metadata.runId} · ${lr.metadata.itemCount ?? 0} items`,
        )
      : null,
  ]);
}

function showResult(box, summary, mode) {
  const p = (summary.perSource || [])[0] || {};
  const ok = p.status !== 'error';
  const line = t('sources.result', {
    mode,
    c: p.collected ?? summary.collected ?? 0,
    k: p.kept ?? summary.kept ?? 0,
    cl: p.classified ?? summary.classified ?? 0,
  });
  clear(box).append(
    h(
      'div',
      { class: `result-line ${ok ? 'ok' : 'err'}` },
      `${ok ? '✓' : '✕'} ${p.error ? p.error : line}`,
    ),
    ok && (p.classified > 0 || summary.classified > 0)
      ? h('div', { class: 'row', style: 'margin-top:8px' }, [
          h('a', { class: 'btn sm primary', href: '#/problems' }, t('common.viewInProblems')),
        ])
      : ok
        ? h('div', { class: 'muted', style: 'margin-top:6px;font-size:12px' }, t('sources.noNew'))
        : null,
  );
}

async function doRun(s, buttons, box) {
  if (s.isPaid && !window.confirm(t('sources.apifyPaidConfirm'))) return;
  buttons.forEach((b) => (b.disabled = true));
  const slow = s.kind === 'apify';
  clear(box).append(
    h('div', { class: 'result-line' }, slow ? t('sources.runningApify') : t('sources.running')),
  );
  try {
    const res = await api.runSource(s.key, { mode: 'auto' });
    showResult(box, res.summary, res.mode);
    refreshStats();
  } catch (err) {
    clear(box).append(h('div', { class: 'result-line err' }, `✕ ${err.message}`));
    toast(err.message, 'err');
  } finally {
    buttons.forEach((b) => (b.disabled = !s.ready));
  }
}

async function previewApify(name) {
  try {
    const p = await api.apifyPreview(name);
    openDrawer(
      h('div', {}, [
        h('div', { class: 'drawer-head' }, [
          h('h2', {}, t('sources.previewTitle', { name })),
          h('button', { class: 'btn ghost sm', onClick: () => closeDrawer() }, '✕'),
        ]),
        h('div', { class: 'drawer-body' }, [
          h('section', {}, [
            h('div', { class: 'row' }, [
              p.ready
                ? h('span', { class: 'pill ok' }, t('sources.ready'))
                : h('span', { class: 'pill warn' }, t('sources.notReady')),
              h('span', { class: 'muted' }, t('sources.actor', { id: p.actorId })),
            ]),
            p.reason ? h('p', { class: 'muted', style: 'margin-top:8px' }, p.reason) : null,
          ]),
          h('section', {}, [
            h('h3', {}, t('sources.dryRun')),
            h('div', { class: 'bodytext' }, JSON.stringify(p.input, null, 2)),
          ]),
        ]),
      ]),
    );
  } catch (err) {
    toast(err.message, 'err');
  }
}

function sourceCard(s) {
  const badges = h('div', { class: 'row', style: 'gap:6px' }, [
    statusPill(s),
    s.isPaid
      ? h('span', { class: 'pill warn' }, t('sources.paid'))
      : h('span', { class: 'pill off' }, s.costClass),
  ]);

  const resultBox = h('div', { style: 'margin-top:10px' });
  const actions = h('div', { class: 'row', style: 'margin-top:10px;gap:6px' });
  const buttons = [];

  if (s.runnable) {
    const runBtn = h(
      'button',
      { class: 'btn sm primary', disabled: !s.ready, title: s.ready ? '' : s.reason || '' },
      t('sources.run'),
    );
    runBtn.addEventListener('click', () => doRun(s, buttons, resultBox));
    buttons.push(runBtn);
    actions.append(runBtn);
    if (s.kind === 'apify') {
      actions.append(
        h(
          'button',
          { class: 'btn sm ghost', onClick: () => previewApify(s.key) },
          t('sources.preview'),
        ),
      );
    }
  } else if (s.kind === 'manual' || s.kind === 'google_alerts') {
    actions.append(h('a', { class: 'btn sm', href: '#/import' }, t('sources.goImport')));
  } else if (s.kind === 'telegram') {
    actions.append(h('a', { class: 'btn sm', href: '#/settings' }, t('sources.configure')));
  }

  return h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, s.label), s.hint ? h('p', {}, s.hint) : null]),
      badges,
    ]),
    h('div', { class: 'card-body' }, [
      s.reason ? h('div', { class: 'result-line stub' }, `○ ${s.reason}`) : null,
      lastRunLine(s),
      actions,
      resultBox,
    ]),
  ]);
}

export async function render(root) {
  const reload = () => render(root);
  const data = await api.sources();

  const refreshBtn = h(
    'button',
    { class: 'btn sm ghost', onClick: () => reload() },
    t('common.refresh'),
  );

  const hoursInput = h('input', { type: 'number', min: '1', value: '48', style: 'width:80px' });
  const dailyResult = h('div', { style: 'margin-top:6px' });
  const dailyBtn = h('button', { class: 'btn primary' }, t('sources.runDaily'));
  dailyBtn.addEventListener('click', async () => {
    dailyBtn.disabled = true;
    clear(dailyResult).append(h('div', { class: 'result-line' }, t('sources.running')));
    try {
      const res = await api.runDaily({ mode: 'auto', hours: Number(hoursInput.value) || 48 });
      const su = res.summary;
      clear(dailyResult).append(
        h(
          'div',
          { class: 'result-line ok' },
          `✓ ${t('sources.dailyResult', { mode: res.mode, c: su.collected, k: su.kept, i: su.inserted, cl: su.classified, r: su.reported })}`,
        ),
        su.classified > 0
          ? h('div', { class: 'row', style: 'margin-top:8px' }, [
              h('a', { class: 'btn sm primary', href: '#/problems' }, t('common.viewInProblems')),
            ])
          : h(
              'div',
              { class: 'muted', style: 'margin-top:6px;font-size:12px' },
              su.collected === 0 ? t('sources.dailyZero') : t('sources.belowThreshold'),
            ),
      );
      refreshStats();
    } catch (err) {
      clear(dailyResult).append(h('div', { class: 'result-line err' }, `✕ ${err.message}`));
      toast(err.message, 'err');
    } finally {
      dailyBtn.disabled = false;
    }
  });

  const dailyCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, t('sources.dailyTitle')), h('p', {}, t('sources.dailyDesc'))]),
      refreshBtn,
    ]),
    h('div', { class: 'card-body' }, [
      h('div', { class: 'row' }, [
        h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px' }, [
          t('sources.lookback'),
          hoursInput,
        ]),
        dailyBtn,
      ]),
      dailyResult,
    ]),
  ]);

  clear(root).append(dailyCard, ...(data.sources || []).map((s) => sourceCard(s)));
}
