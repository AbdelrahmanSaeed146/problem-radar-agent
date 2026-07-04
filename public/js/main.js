// App shell + hash router + boot.
import { api } from './api.js';
import { h, clear, toast } from './ui.js';
import { setMeta, setStatsRefresher } from './store.js';
import { applyTheme, toggleTheme, getTheme } from './theme.js';
import { applyDir, toggleLang, t } from './i18n.js';
import * as jobs from './views/jobs.js';
import * as profile from './views/profile.js';
import * as sources from './views/sources.js';
import * as runs from './views/runs.js';
import * as reports from './views/reports.js';
import * as memo from './views/memo.js';
import * as importView from './views/import.js';
import * as settings from './views/settings.js';

const NAV = [
  { path: 'jobs', icon: '🎯', view: jobs },
  { path: 'profile', icon: '👤', view: profile },
  { path: 'sources', icon: '🛰️', view: sources },
  { path: 'import', icon: '📥', view: importView },
  { path: 'memo', icon: '🧠', view: memo },
  { path: 'runs', icon: '🔄', view: runs },
  { path: 'reports', icon: '📄', view: reports },
  { path: 'settings', icon: '⚙️', view: settings },
];

const refs = {};

function buildShell() {
  const navLinks = NAV.map((n) =>
    h('a', { href: `#/${n.path}`, dataset: { path: n.path } }, [
      h('span', { class: 'ico' }, n.icon),
      t(`nav.${n.path}`),
    ]),
  );

  refs.crumb = h('div', { class: 'crumb' });
  refs.stats = h('div', { class: 'stats' });
  refs.view = h('main', { id: 'view' }, [h('div', { class: 'loading' }, t('common.loading'))]);

  const themeBtn = h(
    'button',
    { class: 'btn sm ghost', title: t('theme.toggle') },
    getTheme() === 'dark' ? '☀️' : '🌙',
  );
  themeBtn.addEventListener('click', () => {
    const next = toggleTheme();
    themeBtn.textContent = next === 'dark' ? '☀️' : '🌙';
  });

  const langBtn = h(
    'button',
    { class: 'btn sm ghost', title: 'Language / اللغة' },
    t('lang.toggle'),
  );
  langBtn.addEventListener('click', () => {
    toggleLang();
    rerenderAll();
  });

  const toggles = h('div', { class: 'toggles' }, [themeBtn, langBtn]);

  const layout = h('div', { class: 'layout' }, [
    h('aside', { class: 'sidebar' }, [
      h('div', { class: 'brand' }, [t('brand.name'), h('small', {}, t('brand.tag'))]),
      h('nav', { class: 'nav' }, navLinks),
      h('div', { class: 'sidebar-foot' }, t('sidebar.foot')),
    ]),
    h('div', { class: 'content' }, [
      h('header', { class: 'topbar' }, [
        refs.crumb,
        h('div', { class: 'row' }, [refs.stats, toggles]),
      ]),
      refs.view,
    ]),
  ]);

  clear(document.getElementById('app')).append(layout);
}

function stat(value, label) {
  return h('div', { class: 'stat' }, [h('b', {}, value), h('span', {}, label)]);
}

async function refreshStats() {
  try {
    const s = await api.stats();
    clear(refs.stats).append(
      stat(s.strongMatches, t('stats.strong')),
      stat(s.sourceItems, t('stats.items')),
      stat(s.matches, t('stats.matched')),
      stat(s.runs, t('stats.runs')),
    );
  } catch {
    /* non-fatal */
  }
}

function setActive(path) {
  for (const a of document.querySelectorAll('.nav a')) {
    a.classList.toggle('active', a.dataset.path === path);
  }
}

function currentPath() {
  const hash = location.hash.replace(/^#\/?/, '');
  return hash.split('/')[0] || 'jobs';
}

async function route() {
  const path = currentPath();
  const entry = NAV.find((n) => n.path === path) || NAV[0];
  setActive(entry.path);
  refs.crumb.textContent = t(`title.${entry.path}`);
  clear(refs.view).append(h('div', { class: 'loading' }, t('common.loading')));
  try {
    await entry.view.render(refs.view);
  } catch (err) {
    clear(refs.view).append(
      h('div', { class: 'card' }, [
        h('div', { class: 'card-body' }, [
          h('p', {}, t('common.somethingWrong')),
          h('p', { class: 'muted' }, String(err.message || err)),
        ]),
      ]),
    );
    toast(String(err.message || err), 'err');
  }
}

async function rerenderAll() {
  buildShell();
  await refreshStats();
  await route();
}

async function boot() {
  applyTheme();
  applyDir();
  buildShell();
  setStatsRefresher(refreshStats);
  try {
    setMeta(await api.meta());
  } catch (err) {
    toast(t('common.serverUnreachable', { msg: err.message }), 'err');
  }
  await refreshStats();
  window.addEventListener('hashchange', route);
  if (!location.hash) location.hash = '#/jobs';
  await route();
}

boot();
