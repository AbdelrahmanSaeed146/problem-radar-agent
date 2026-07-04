// DOM + formatting helpers. No framework.
import { tStatus } from './i18n.js';

/** Hyperscript: h('div', {class:'x', onClick:fn}, [children]). Safe by default. */
export function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function')
      el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v);
  }
  const kids = Array.isArray(children) ? children : [children];
  for (const c of kids) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function fmtDay(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function scoreClass(n) {
  if (n == null || Number.isNaN(n)) return 'none';
  if (n >= 70) return 'high';
  if (n >= 45) return 'mid';
  return 'low';
}

export function scoreBadge(n) {
  const has = typeof n === 'number' && !Number.isNaN(n);
  return h('span', { class: `score ${scoreClass(has ? n : null)}` }, has ? `${Math.round(n)}%` : '—');
}

export function statusPill(status) {
  return h('span', { class: `pill ${status || 'new'}` }, tStatus(status || 'new'));
}

export function truncate(s, n = 120) {
  if (!s) return '';
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export function isHttp(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

export function loading(text = 'Loading…') {
  return h('div', { class: 'loading' }, text);
}

export function toast(message, kind = '') {
  const box = document.getElementById('toasts');
  const t = h('div', { class: `toast ${kind}` }, message);
  box.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 250);
  }, 3200);
}

// ---- Drawer (right side panel) -------------------------------------------
let drawerEl = null;

export function openDrawer(contentNode) {
  closeDrawer();
  const panel = h('div', { class: 'drawer', onClick: (e) => e.stopPropagation() }, [contentNode]);
  drawerEl = h('div', { class: 'drawer-overlay', onClick: () => closeDrawer() }, [panel]);
  document.body.append(drawerEl);
  requestAnimationFrame(() => drawerEl.classList.add('open'));
  document.addEventListener('keydown', escClose);
}

function escClose(e) {
  if (e.key === 'Escape') closeDrawer();
}

export function closeDrawer() {
  if (!drawerEl) return;
  const el = drawerEl;
  drawerEl = null;
  document.removeEventListener('keydown', escClose);
  el.classList.remove('open');
  setTimeout(() => el.remove(), 200);
}
