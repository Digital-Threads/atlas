import { english } from "./messages";

type Language = "ru" | "en";
const preference = "atlas.language.v1";

function language(): Language {
  if (typeof window === "undefined") return "ru";
  const requested = new URLSearchParams(location.search).get("lang");
  if (requested === "en" || requested === "ru") return requested;
  try {
    const saved = localStorage.getItem(preference);
    if (saved === "en" || saved === "ru") return saved;
  } catch { /* A local report can run without browser storage. */ }
  return /^ru(?:-|$)/i.test(navigator.language) ? "ru" : "en";
}

export const locale = language();
export function msg(key: keyof typeof english): string {
  return locale === "en" ? english[key] : key;
}

if (typeof document !== "undefined") {
  document.documentElement.lang = locale;
  document.title = "Atlas · " + (document.body?.dataset.view === "system" ? msg("Обзор системы") : msg("Путь запроса"));
}

// Keep the snapshot, selected object and history entry. Some browsers isolate
// storage per local file or reject it entirely, so retain explicit URL choices.
export function switchLanguage() {
  const next = locale === "ru" ? "en" : "ru";
  const url = new URL(location.href);
  try {
    localStorage.setItem(preference, next);
    if (!url.searchParams.has("lang") && localStorage.getItem(preference) === next) {
      location.reload();
      return;
    }
  } catch { /* Use a URL override. */ }
  url.searchParams.set("lang", next);
  location.replace(url.href);
}
