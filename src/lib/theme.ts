// Theme preference synced with SiDANDI Main (`sidandi_theme` in localStorage + data-theme on <html>).

export type FieldTheme = 'dark' | 'light';

const THEME_STORAGE_KEY = 'sidandi_theme';

export function readSavedTheme(): FieldTheme {
  try {
    if (typeof document !== 'undefined') {
      const attr = document.documentElement.dataset['theme'];
      if (attr === 'light' || attr === 'dark') {
        return attr;
      }
    }
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') {
        return saved;
      }
    }
  } catch {
    // Fallback to Clean Light Enterprise theme when storage is restricted
  }
  return 'light';
}

export function applyFieldTheme(theme: FieldTheme): void {
  try {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset['theme'] = theme;
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', theme === 'dark' ? '#0B0F17' : '#F4F6FA');
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage write failure in restricted contexts
  }
}

export function initFieldTheme(): FieldTheme {
  const theme = readSavedTheme();
  applyFieldTheme(theme);
  return theme;
}
