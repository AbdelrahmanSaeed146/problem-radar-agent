// Light/dark theme, persisted in localStorage. Applied via [data-theme] on <html>.
let theme = localStorage.getItem('theme') || 'light';

export function getTheme() {
  return theme;
}

export function applyTheme() {
  document.documentElement.dataset.theme = theme;
}

export function setTheme(next) {
  theme = next === 'dark' ? 'dark' : 'light';
  localStorage.setItem('theme', theme);
  applyTheme();
}

export function toggleTheme() {
  setTheme(theme === 'dark' ? 'light' : 'dark');
  return theme;
}
