// Manual import: paste a job posting → parse → match → rank → appears in Jobs.
import { api } from '../api.js';
import { getMeta, refreshStats } from '../store.js';
import { t } from '../i18n.js';
import { h, clear, toast } from '../ui.js';

export async function render(root) {
  const meta = getMeta();
  const types = meta.manualSourceTypes || [{ value: 'other', label: 'Other' }];

  const typeSel = h(
    'select',
    {},
    types.map((ty) => h('option', { value: ty.value }, ty.label)),
  );
  const urlInput = h('input', { type: 'text', placeholder: t('import.urlPh') });
  const companyInput = h('input', { type: 'text', placeholder: t('import.companyPh') });
  const textArea = h('textarea', { placeholder: t('import.rawPh'), style: 'min-height:200px' });
  const splitChk = h('input', { type: 'checkbox', checked: true });
  const resultBox = h('div', {});

  const importBtn = h('button', { class: 'btn primary' }, t('import.button'));
  importBtn.addEventListener('click', async () => {
    const rawText = textArea.value.trim();
    if (!rawText) {
      toast(t('import.pasteFirst'), 'err');
      return;
    }
    importBtn.disabled = true;
    clear(resultBox).append(h('div', { class: 'result-line' }, t('import.importing')));
    try {
      const res = await api.import({
        sourceType: typeSel.value,
        url: urlInput.value.trim(),
        company: companyInput.value.trim(),
        rawText,
        splitEntries: splitChk.checked,
      });
      clear(resultBox).append(
        h(
          'div',
          { class: 'result-line ok' },
          `✓ ${t('import.result', { p: res.parsed, i: res.inserted, s: res.skippedDuplicates, c: res.matched, r: res.reportable })}`,
        ),
        h('div', { class: 'row', style: 'margin-top:10px' }, [
          h('a', { class: 'btn sm primary', href: '#/jobs' }, t('common.viewInJobs')),
        ]),
      );
      textArea.value = '';
      toast(t('import.done'), 'ok');
      refreshStats();
    } catch (err) {
      clear(resultBox).append(h('div', { class: 'result-line err' }, `✕ ${err.message}`));
      toast(err.message, 'err');
    } finally {
      importBtn.disabled = false;
    }
  });

  const card = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, t('import.title')), h('p', {}, t('import.desc'))]),
    ]),
    h('div', { class: 'card-body' }, [
      h('div', { class: 'filters' }, [
        h('label', { class: 'field' }, [t('import.sourceType'), typeSel]),
        h('label', { class: 'field' }, [t('import.sourceUrl'), urlInput]),
        h('label', { class: 'field' }, [t('import.company'), companyInput]),
      ]),
      h('label', { class: 'field', style: 'margin-top:6px' }, [t('import.rawText'), textArea]),
      h('div', { class: 'row', style: 'margin-top:12px' }, [
        h('label', { class: 'field checkbox' }, [splitChk, t('import.split')]),
        h('div', { class: 'spacer' }),
        importBtn,
      ]),
      resultBox,
    ]),
  ]);

  clear(root).append(card);
}
