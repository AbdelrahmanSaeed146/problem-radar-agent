// Credentials & settings: run control, connection tests, grouped settings form
// (secrets masked), and read-only scoring. Real runs only; no mock buttons.
import { api } from '../api.js';
import { refreshStats } from '../store.js';
import { t } from '../i18n.js';
import { h, clear, toast } from '../ui.js';

const TEST_SERVICES = [
  { key: 'ai', label: 'Test AI' },
  { key: 'telegram', label: 'Test Telegram' },
  { key: 'apify', label: 'Test Apify' },
];

function resultLine(r) {
  const cls = r.ok ? 'ok' : r.stub ? 'stub' : 'err';
  const text = r.ok ? r.detail || 'OK' : r.reason || 'Failed';
  return h('div', { class: `result-line ${cls}` }, `${r.ok ? '✓' : r.stub ? '○' : '✕'} ${text}`);
}

function svcPill(s) {
  if (!s) return h('span', { class: 'pill off' }, '—');
  if (!s.enabled) return h('span', { class: 'pill off' }, t('svc.disabled'));
  return s.configured
    ? h('span', { class: 'pill ok' }, t('svc.ready'))
    : h('span', { class: 'pill warn' }, t('svc.noCreds'));
}

function svcCard(name, s) {
  return h('div', { class: 'svc' }, [h('div', { class: 'name' }, name), svcPill(s)]);
}

function renderField(field, reload) {
  const help = field.help ? h('span', { class: 'help' }, field.help) : null;

  if (field.type === 'boolean') {
    const input = h('input', { type: 'checkbox', checked: field.value === 'true' });
    return {
      node: h('label', { class: 'field checkbox' }, [input, field.label]),
      read: () => ({ key: field.key, value: input.checked }),
    };
  }

  if (field.type === 'select') {
    const input = h(
      'select',
      {},
      (field.options || []).map((o) => h('option', { value: o, selected: o === field.value }, o)),
    );
    return {
      node: h('label', { class: 'field' }, [field.label, input, help]),
      read: () => ({ key: field.key, value: input.value }),
    };
  }

  if (field.secret) {
    const input = h('input', {
      type: 'text',
      autocomplete: 'off',
      placeholder: field.isSet ? t('settings.leaveBlank') : t('settings.notSetPh'),
    });
    const clearBtn = field.isSet
      ? h(
          'button',
          {
            class: 'btn sm danger',
            type: 'button',
            onClick: async () => {
              try {
                await api.clearSecret(field.key);
                toast(t('settings.cleared', { name: field.label }), 'ok');
                reload();
              } catch (err) {
                toast(err.message, 'err');
              }
            },
          },
          t('settings.clear'),
        )
      : null;
    const state = h('div', { class: 'secret-state' }, [
      field.isSet
        ? h('span', { class: 'pill ok' }, t('settings.set'))
        : h('span', { class: 'pill off' }, t('settings.notSet')),
      field.isSet ? h('code', { class: 'inline' }, field.masked) : null,
      clearBtn,
    ]);
    return {
      node: h('label', { class: 'field' }, [field.label, input, help, state]),
      read: () =>
        input.value.trim() === '' ? { skip: true } : { key: field.key, value: input.value },
    };
  }

  const input = h('input', {
    type: field.type === 'number' ? 'number' : 'text',
    value: field.value ?? '',
  });
  return {
    node: h('label', { class: 'field' }, [field.label, input, help]),
    read: () => ({ key: field.key, value: input.value }),
  };
}

export async function render(root) {
  const data = await api.settings();
  const reload = () => render(root);

  // ---- Run control (real) ----
  const hoursInput = h('input', { type: 'number', min: '1', value: '48', style: 'width:90px' });
  const runResult = h('div', {});
  const runBtn = h('button', { class: 'btn primary' }, t('settings.runScan'));
  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    clear(runResult).append(h('div', { class: 'result-line' }, t('settings.testing')));
    try {
      const res = await api.runDaily({ mode: 'auto', hours: Number(hoursInput.value) || 48 });
      const s = res.summary;
      clear(runResult).append(
        h(
          'div',
          { class: 'result-line ok' },
          `✓ ${t('sources.dailyResult', { mode: res.mode, c: s.collected, k: s.kept, i: s.inserted, cl: s.matched, r: s.reported })}`,
        ),
        s.matched > 0
          ? h('div', { class: 'row', style: 'margin-top:8px' }, [
              h('a', { class: 'btn sm primary', href: '#/jobs' }, t('common.viewInJobs')),
            ])
          : null,
      );
      refreshStats();
    } catch (err) {
      clear(runResult).append(h('div', { class: 'result-line err' }, `✕ ${err.message}`));
      toast(err.message, 'err');
    } finally {
      runBtn.disabled = false;
    }
  });

  const runCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [
        h('h2', {}, t('settings.runControls')),
        h('p', {}, t('settings.runControlsDesc')),
      ]),
    ]),
    h('div', { class: 'card-body' }, [
      h('div', { class: 'row' }, [
        h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px' }, [
          t('sources.lookback'),
          hoursInput,
        ]),
        runBtn,
      ]),
      runResult,
    ]),
  ]);

  // ---- Connections + tests ----
  const svc = data.services || {};
  const svcGrid = h('div', { class: 'svc-grid' }, [
    svcCard('AI matcher', svc.ai),
    svcCard('RSS/JSON feeds', svc.rss),
    svcCard('Greenhouse', svc.greenhouse),
    svcCard('Lever', svc.lever),
    svcCard('Telegram', svc.telegram),
    svcCard('Apify', svc.apify),
    svcCard('Manual import', svc.manualImport),
  ]);
  const testResults = h('div', {
    style: 'display:flex;flex-direction:column;gap:8px;margin-top:12px',
  });
  const testBtns = h(
    'div',
    { class: 'row' },
    TEST_SERVICES.map((tt) =>
      h(
        'button',
        {
          class: 'btn sm',
          onClick: async (e) => {
            e.target.disabled = true;
            try {
              const r = await api.test(tt.key);
              const existing = testResults.querySelector(`[data-svc="${tt.key}"]`);
              const line = h('div', { dataset: { svc: tt.key } }, [
                h('strong', {}, `${tt.key}: `),
                resultLine(r),
              ]);
              if (existing) existing.replaceWith(line);
              else testResults.append(line);
            } catch (err) {
              toast(err.message, 'err');
            } finally {
              e.target.disabled = false;
            }
          },
        },
        tt.label,
      ),
    ),
  );
  const testCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [
        h('h2', {}, t('settings.connections')),
        h('p', {}, t('settings.connectionsDesc')),
      ]),
    ]),
    h('div', { class: 'card-body' }, [svcGrid, testBtns, testResults]),
  ]);

  // ---- Settings form ----
  const readers = [];
  const groupCards = (data.groups || []).map((g) => {
    const grid = h('div', { class: 'settings-grid' });
    for (const f of g.fields) {
      const r = renderField(f, reload);
      readers.push(r.read);
      grid.append(r.node);
    }
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-head' }, [h('h2', {}, g.label)]),
      h('div', { class: 'card-body' }, [grid]),
    ]);
  });

  const saveBtn = h(
    'button',
    {
      class: 'btn primary',
      onClick: async () => {
        const patch = {};
        for (const read of readers) {
          const r = read();
          if (r && !r.skip) patch[r.key] = r.value;
        }
        try {
          await api.saveSettings(patch);
          toast(t('settings.saved'), 'ok');
          reload();
        } catch (err) {
          toast(err.message, 'err');
        }
      },
    },
    t('settings.saveSettings'),
  );

  const saveCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-body' }, [
      h('div', { class: 'row' }, [saveBtn, h('span', { class: 'muted' }, t('settings.saveNote'))]),
    ]),
  ]);

  // ---- Scoring (read-only) ----
  const sc = data.scoring || {};
  const scoringCard = h('div', { class: 'card' }, [
    h('div', { class: 'card-head' }, [
      h('div', {}, [h('h2', {}, t('settings.scoring')), h('p', {}, t('settings.scoringDesc'))]),
    ]),
    h('div', { class: 'card-body' }, [
      h('dl', { class: 'kv' }, [
        h('dt', {}, t('settings.minMatch')),
        h('dd', {}, String(sc.minMatchScoreForReport ?? '—')),
        h('dt', {}, t('settings.maxDaily')),
        h('dd', {}, String(sc.maxDailyFindings ?? '—')),
        h('dt', {}, t('settings.tierWeights')),
        h('dd', {}, [
          h(
            'code',
            { class: 'inline' },
            JSON.stringify({
              tier1: sc.tiers?.tier1?.weight,
              tier2: sc.tiers?.tier2?.weight,
              tier3: sc.tiers?.tier3?.weight,
            }),
          ),
        ]),
        h('dt', {}, t('settings.boost')),
        h('dd', {}, [h('code', { class: 'inline' }, (sc.boostKeywords || []).join(', '))]),
      ]),
    ]),
  ]);

  clear(root).append(runCard, testCard, ...groupCards, saveCard, scoringCard);
}
