import { msg } from "./i18n";
import { useLayoutEffect, useState } from "react";
import { Button, Dialog, IconButton, Segments } from "./ui";
import { Icon } from "./icon";

const palettes = { default: msg("Графит"), teal: msg("Лагуна"), violet: msg("Ирис") };
const shapes = { default: msg("Обычные"), soft: msg("Мягкие"), square: msg("Прямые") };
type Preferences = { palette: keyof typeof palettes; shape: keyof typeof shapes };
const defaults: Preferences = { palette: "default", shape: "default" };

function read(key: string): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved && Object.hasOwn(palettes, saved.palette) && Object.hasOwn(shapes, saved.shape)) return saved;
  } catch { /* Storage can be unavailable for local files. */ }
  return defaults;
}

function apply({ palette, shape }: Preferences) {
  const root = document.documentElement;
  root.dataset.palette = palette;
  root.dataset.shape = shape;
}

export function useAppearance(project: string) {
  const key = "atlas.appearance.v1:" + project;
  const [settings, setSettings] = useState(() => read(key));
  useLayoutEffect(() => apply(settings), [settings]);

  function save(next: Preferences) {
    setSettings(next);
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { /* The React state still keeps the choice until this page closes. */ }
  }

  return { settings, save };
}

export function Appearance({ settings, save, close }: ReturnType<typeof useAppearance> & { close: () => void }) {
  const [draft, setDraft] = useState(settings);
  useLayoutEffect(() => apply(draft), [draft]);
  function cancel() {
    apply(settings);
    close();
  }
  return <Dialog title={msg("Оформление")} className="appearance" close={cancel}>
    <div className="appearance-content">
      <div className="appearance-title">
        <h2>{msg("Оформление")}</h2>
        <IconButton name="close" label={msg("Закрыть")} onClick={cancel}/>
      </div>
      <h3>{msg("Палитра")}</h3>
      <div className="palettes" role="group" aria-label={msg("Палитра")}>
        {(Object.keys(palettes) as Preferences["palette"][]).map(palette =>
          <Button key={palette} variant="outline" aria-pressed={draft.palette === palette}
            onClick={() => setDraft({ ...draft, palette })}>
            <span aria-hidden className="swatch" data-sample={palette}><i/><i/><i/></span>
            {palettes[palette]}
            {draft.palette === palette && <Icon name="check" size={18}/>}
          </Button>)}
      </div>
      <h3>{msg("Углы кнопок и карточек")}</h3>
      <Segments label={msg("Углы кнопок и карточек")}>
        {(Object.keys(shapes) as Preferences["shape"][]).map(shape =>
          <Button key={shape} aria-pressed={draft.shape === shape}
            onClick={() => setDraft({ ...draft, shape })}>{shapes[shape]}</Button>)}
      </Segments>
      <div className="appearance-actions">
        <Button variant="link" onClick={() => setDraft(defaults)}>{msg("Сбросить")}</Button>
        <Button variant="outline" onClick={cancel}>{msg("Отмена")}</Button>
        <Button variant="primary" onClick={() => { save(draft); close(); }}>{msg("Применить")}</Button>
      </div>
    </div>
  </Dialog>;
}
