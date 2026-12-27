// Light or dark, for the application and the 3D desk. The choice is stored in this browser; without one the
// page follows the system. `data-theme` on <html> drives src/theme.css. The inline script in app/index.html and
// desk/index.html sets it before the first paint: keep the key and the rule in step.

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'hwb-theme';

const systemDark = (): MediaQueryList | null =>
  typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

export const themeOf = (stored: string | null, dark: boolean): Theme =>
  stored === 'light' || stored === 'dark' ? stored : dark ? 'dark' : 'light';

const stored = (): string | null => {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
};

const apply = (): void => {
  document.documentElement.dataset.theme = themeOf(stored(), systemDark()?.matches ?? false);
};

export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export const setTheme = (theme: Theme): void => {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage is blocked: the choice lasts until the page is reloaded.
  }
  document.documentElement.dataset.theme = theme;
};

/** Apply the theme, and follow the system and the other pages of the app (the desk in its frame, other tabs). */
export const startTheme = (): void => {
  apply();
  systemDark()?.addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_KEY) apply();
  });
};
