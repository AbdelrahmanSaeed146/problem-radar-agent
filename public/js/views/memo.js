// Weekly Memo / Insights: generate a memo from stored data and view past memos.
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, clear, fmtDate, openDrawer, closeDrawer, toast } from '../ui.js';

async function openReport(id) {
  try {
    const r = await api.report(id);
    openDrawer(
      h('div', {}, [
        h('div', { class: 'drawer-head' }, [
          h('h2', {}, r.title || 'Weekly memo'),
          h('button', { class: 'btn ghost sm', onClick: () => closeDrawer() }, '✕'),
        ]),
        h('div', { class: 'drawer-body' }, [
          h('p', { class: 'muted' }, `${t('reports.created')} ${fmtDate(r.created_at)}`),
          h('div', { class: 'bodytext', style: 'max-height:none' }, r.body || ''),
        ]),
      ]),
    );
  } catch (err) {
    toast(err.message, 'err');
  }
}

export async function render(root) {
  const reload = () => render(root);

  const daysInput = h('input', {
    type: 'number',
    min: '1',
    placeholder: 'all',
    style: 'width:80px',
  });
  const sendChk = h('input', { type: 'checkbox' });
  const output = h('div', {});

  const genBtn = h('button', { class: 'btn primary' }, t('memo.generate'));
  genBtn.addEventListener('click', async () => {
    genBtn.disabled = true;
    clear(output).append(h('div', { class: 'result-line' }, t('memo.generating')));
    try {
      const days = Number(daysInput.value);
      const res = await api.runWeekly({
        days: Number.isFinite(days) && days > 0 ? days : undefined,
        send: sendChk.checked,
      });
      clear(output).append(
        h(
          'div',
          { class: 'result-line ok' },
          t('memo.result', {
            p: res.problemCount,
            t: res.themeCount,
            sent: res.telegramSent ? t('memo.sent') : '',
          }),
        ),
        h('div', { class: 'bodytext', style: 'max-height:none;margin-top:12px' }, res.body || ''),
      );
      toast(t('memo.done'), 'ok');
      reload();
    } catch (err) {
      clear(output).append(h('div', { class: 'result-line err' }, `✕ ${err.message}`));
      toast(err.message, 'err');
    } finally {
      genBtn.disabled = false;
    }
  });

  const genCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, t('memo.title')), h('p', {}, t('memo.desc'))]),
    ]),
    h('div', { class: 'card-body' }, [
      h('div', { class: 'row' }, [
        h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px' }, [
          t('memo.lastDays'),
          daysInput,
        ]),
        h('label', { class: 'field checkbox' }, [sendChk, t('memo.send')]),
        h('div', { class: 'spacer' }),
        genBtn,
      ]),
      output,
    ]),
  ]);

  let past = [];
  try {
    const data = await api.reports();
    past = (data.reports || []).filter((r) => r.report_type === 'weekly');
  } catch {
    /* non-fatal */
  }

  const pastCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [h('h2', {}, t('memo.past'))]),
    h('div', { class: 'card-body' }, [
      past.length === 0
        ? h('div', { class: 'muted' }, t('memo.none'))
        : h(
            'div',
            {},
            past.map((r) =>
              h(
                'div',
                {
                  class: 'row',
                  style:
                    'justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)',
                },
                [
                  h('div', {}, [
                    h('strong', {}, r.title),
                    h('div', { class: 'muted', style: 'font-size:12px' }, fmtDate(r.created_at)),
                  ]),
                  h(
                    'button',
                    { class: 'btn sm', onClick: () => openReport(r.id) },
                    t('common.view'),
                  ),
                ],
              ),
            ),
          ),
    ]),
  ]);

  clear(root).append(genCard, pastCard);
}
