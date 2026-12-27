// Light and dark mode: the page follows the browser until the button is pressed, and this browser remembers the choice. The colors are in flasher.css.
// Runs before the page is drawn, so that it does not blink. Copyright (C) 2026 Lauren Linkous. SPDX-License-Identifier: GPL-3.0-only
(() => {
  const KEY = 'firmware-page-mode', root = document.documentElement, system = matchMedia('(prefers-color-scheme: dark)');
  const browser = () => system.matches ? 'dark' : 'light', now = () => root.dataset.mode || browser(), other = () => now() === 'dark' ? 'light' : 'dark';
  try { const saved = localStorage.getItem(KEY); if (saved === 'light' || saved === 'dark') root.dataset.mode = saved; } catch { /* storage is off: follow the browser */ }
  addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('mode'), label = () => { button.textContent = other() === 'light' ? 'Light mode' : 'Dark mode'; };
    button.onclick = () => {
      const next = other(), follow = next === browser();
      if (follow) delete root.dataset.mode; else root.dataset.mode = next;
      try { if (follow) localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch { /* not remembered */ }
      label();
    };
    system.addEventListener('change', label); label(); button.hidden = false;
  });
})();
