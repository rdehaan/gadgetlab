/**
 * The colour theme: light, dark, or auto (follow the system setting).
 *
 * The choice is a per-browser convenience, kept in localStorage; it is never part of a project.
 * The resolved theme is written to `<html data-theme>`, which the style sheets key their colour
 * tokens on. `index.html` applies the stored choice before the first paint, with the same key
 * and the same rule, so the page does not flash in the wrong theme.
 */
import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'auto' | 'light' | 'dark';
export const THEME_CHOICES: readonly ThemeChoice[] = ['auto', 'light', 'dark'];
export const THEME_KEY = 'gadgetlab.theme';

const query = (): MediaQueryList | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

let choice: ThemeChoice = readChoice();
const listeners = new Set<() => void>();

/** The theme actually shown: the choice, or the system's setting under auto. */
export function resolvedTheme(c: ThemeChoice = choice): 'light' | 'dark' {
  if (c !== 'auto') return c;
  return query()?.matches ? 'dark' : 'light';
}

function apply(): void {
  const root = document.documentElement;
  const t = resolvedTheme();
  root.dataset.theme = t;
  root.style.colorScheme = t;
  for (const l of listeners) l();
}

export function themeChoice(): ThemeChoice {
  return choice;
}

export function setThemeChoice(c: ThemeChoice): void {
  choice = c;
  try {
    if (c === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, c);
  } catch {
    // storage may be unavailable (private window); the choice then lasts for this page only
  }
  apply();
}

/** The next choice in the order auto, light, dark: what the toolbar button switches to. */
export function nextThemeChoice(c: ThemeChoice = choice): ThemeChoice {
  return THEME_CHOICES[(THEME_CHOICES.indexOf(c) + 1) % THEME_CHOICES.length]!;
}

/** Apply the stored choice and follow changes of the system setting while on auto. */
export function initTheme(): void {
  apply();
  query()?.addEventListener('change', () => {
    if (choice === 'auto') apply();
  });
  // another tab changed the choice
  window.addEventListener('storage', (e) => {
    if (e.key !== THEME_KEY && e.key !== null) return;
    choice = readChoice();
    apply();
  });
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The current choice and the theme shown, for components. */
export function useTheme(): { choice: ThemeChoice; shown: 'light' | 'dark' } {
  const c = useSyncExternalStore(subscribe, themeChoice);
  const shown = useSyncExternalStore(subscribe, () => resolvedTheme());
  return { choice: c, shown };
}
