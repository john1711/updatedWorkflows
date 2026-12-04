/** The one default, shared by every v2 app on this origin. */
export const DEFAULT_THEME = 'light';

/**
 * next-themes only persists on an explicit user choice, so a fresh browser has
 * no `theme` key and each app on this origin falls back to its own default —
 * whichever app is opened first silently decides for the rest. Stamp the shared
 * key before render instead. Never overwrites an existing choice.
 */
export function seedTheme() {
  try {
    if (!localStorage.getItem('theme')) localStorage.setItem('theme', DEFAULT_THEME);
  } catch {
    /* best-effort localStorage write, ignore failures */
  }
}
