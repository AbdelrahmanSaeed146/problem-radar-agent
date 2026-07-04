// Profile & CV page: upload CV (PDF/DOCX/TXT/MD → extracted text) + preferences
// (target roles, seniority, work modes, locations ladder).
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, clear, fmtDate, toast } from '../ui.js';

function csvToList(s) {
  return String(s || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export async function render(root) {
  const data = await api.profile();
  const reload = () => render(root);

  // ---- CV card ----
  const cvState = h(
    'div',
    { class: data.cv ? 'result-line ok' : 'result-line stub' },
    data.cv
      ? `✓ ${t('profile.cvCurrent', { name: data.cv.fileName, chars: data.cv.chars, when: fmtDate(data.cv.updatedAt) })}`
      : `○ ${t('profile.cvNone')}`,
  );
  const fileInput = h('input', { type: 'file', accept: '.pdf,.docx,.txt,.md' });
  const uploadBtn = h('button', { class: 'btn primary' }, t('profile.upload'));
  uploadBtn.addEventListener('click', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      toast(t('import.pasteFirst'), 'err');
      return;
    }
    uploadBtn.disabled = true;
    uploadBtn.textContent = t('profile.uploading');
    try {
      const b64 = await fileToBase64(file);
      const res = await api.uploadCv(file.name, b64);
      toast(t('profile.uploaded', { chars: res.cv.chars }), 'ok');
      reload();
    } catch (err) {
      toast(err.message, 'err');
      uploadBtn.disabled = false;
      uploadBtn.textContent = t('profile.upload');
    }
  });
  const removeBtn = data.cv
    ? h(
        'button',
        {
          class: 'btn sm danger',
          onClick: async () => {
            try {
              await api.deleteCv();
              toast(t('profile.removed'), 'ok');
              reload();
            } catch (err) {
              toast(err.message, 'err');
            }
          },
        },
        t('profile.remove'),
      )
    : null;

  const cvCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, t('profile.cvTitle')), h('p', {}, t('profile.cvDesc'))]),
    ]),
    h('div', { class: 'card-body' }, [
      cvState,
      h('div', { class: 'row', style: 'margin-top:12px;gap:8px' }, [
        fileInput,
        uploadBtn,
        removeBtn,
      ]),
    ]),
  ]);

  // ---- Preferences card ----
  const prefs = data.preferences || {};
  const rolesInput = h('input', {
    type: 'text',
    value: (prefs.targetRoles || []).join(', '),
    placeholder: t('profile.targetRolesPh'),
  });

  const seniorityBoxes = (data.seniorityLevels || []).map((lvl) => {
    const cb = h('input', {
      type: 'checkbox',
      checked: (prefs.seniority || []).includes(lvl),
    });
    return { lvl, cb, node: h('label', { class: 'field checkbox' }, [cb, lvl]) };
  });

  const modeBoxes = (data.workModes || []).map((mode) => {
    const cb = h('input', {
      type: 'checkbox',
      checked: (prefs.workModes || []).includes(mode),
    });
    return { mode, cb, node: h('label', { class: 'field checkbox' }, [cb, t(`mode.${mode}`)]) };
  });

  const loc = prefs.locations || { tier1: [], tier2: [], tier3: [] };
  const tier1Input = h('input', { type: 'text', value: (loc.tier1 || []).join(', ') });
  const tier2Input = h('input', { type: 'text', value: (loc.tier2 || []).join(', ') });
  const tier3Input = h('input', { type: 'text', value: (loc.tier3 || []).join(', ') });

  const saveBtn = h('button', { class: 'btn primary' }, t('profile.savePrefs'));
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      await api.savePreferences({
        targetRoles: csvToList(rolesInput.value),
        seniority: seniorityBoxes.filter((b) => b.cb.checked).map((b) => b.lvl),
        workModes: modeBoxes.filter((b) => b.cb.checked).map((b) => b.mode),
        locations: {
          tier1: csvToList(tier1Input.value),
          tier2: csvToList(tier2Input.value),
          tier3: csvToList(tier3Input.value),
        },
      });
      toast(t('profile.prefsSaved'), 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      saveBtn.disabled = false;
    }
  });

  const prefsCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, t('profile.prefsTitle')), h('p', {}, t('profile.prefsDesc'))]),
    ]),
    h('div', { class: 'card-body' }, [
      h('label', { class: 'field' }, [t('profile.targetRoles'), rolesInput]),
      h('div', { class: 'filters', style: 'margin-top:10px' }, [
        h('div', { class: 'field' }, [
          t('profile.seniority'),
          h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, seniorityBoxes.map((b) => b.node)),
        ]),
        h('div', { class: 'field' }, [
          t('profile.workModes'),
          h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, modeBoxes.map((b) => b.node)),
        ]),
      ]),
      h('div', { class: 'filters', style: 'margin-top:10px' }, [
        h('label', { class: 'field' }, [t('profile.tier1'), tier1Input]),
        h('label', { class: 'field' }, [t('profile.tier2'), tier2Input]),
        h('label', { class: 'field' }, [t('profile.tier3'), tier3Input]),
      ]),
      h('div', { class: 'row', style: 'margin-top:14px' }, [saveBtn]),
    ]),
  ]);

  clear(root).append(cvCard, prefsCard);
}
