import { locale, switchLanguage } from "./i18n";
import { Button } from "./ui";

export function LanguageButton() {
  const label = locale === "ru" ? "Switch to English" : "Переключить на русский";
  return <Button className="appearance-trigger language-button" title={label} aria-label={label}
    lang={locale === "ru" ? "en" : "ru"} onClick={switchLanguage}>{locale === "ru" ? "EN" : "RU"}</Button>;
}
