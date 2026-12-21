export type ThemePreference = "dark" | "light" | "liquid-glass";

const THEME_KEY = "theme";

export function getSavedThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "liquid-glass") return saved;
  } catch (error) {
    console.warn("Unable to load the saved theme preference.", error);
  }
  return "dark";
}

export function applyThemePreference(theme: ThemePreference) {
  const root = document.documentElement;
  root.classList.toggle("light-theme", theme === "light");
  root.classList.toggle("liquid-glass-theme", theme === "liquid-glass");
}

export function saveThemePreference(theme: ThemePreference) {
  window.localStorage.setItem(THEME_KEY, theme);
  applyThemePreference(theme);
}
