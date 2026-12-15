import { msg, locale } from "./i18n";
import { useSyncExternalStore, useLayoutEffect, useRef, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Icon } from "./icon";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "plain" | "primary" | "outline" | "link";
};

export function Button({ variant = "plain", className = "", ...props }: ButtonProps) {
  return <button type="button" className={("btn btn-" + variant + " " + className).trim()} {...props}/>;
}

export function IconButton({ name, label, ...props }: Omit<ButtonProps, "name" | "children"> & {
  name: ComponentProps<typeof Icon>["name"]; label: string;
}) {
  return <Button title={label} aria-label={label} {...props}><Icon name={name}/></Button>;
}

// The full accessible name stays the same as the search control gets narrower.
const compactSearch = matchMedia(locale==="ru" ? "(max-width:430px)" :
  "(max-width:389px), (max-width:430px) and (any-pointer:coarse)");
function listenSearchWidth(notify:()=>void) {
  compactSearch.addEventListener("change",notify);
  return ()=>compactSearch.removeEventListener("change",notify);
}
export function useCompactSearch() {
  return useSyncExternalStore(listenSearchWidth,()=>compactSearch.matches);
}

export function SearchShortcut() {
  return <kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>;
}

type SearchProps = Pick<ComponentProps<"input">, "onKeyDown" | "placeholder"> & {
  input: RefObject<HTMLInputElement | null>; label: string; value: string;
  change: (value: string) => void; shortcut?: boolean;
};

export function SearchField({input, label, value, change, shortcut, ...props}: SearchProps) {
  return <div className="search-box" onClick={e => {
    if (!(e.target as Element).closest("button")) input.current?.focus();
  }}>
    <Icon name="search" size={19}/>
    <input {...props} ref={input} type="search" data-initial-focus aria-label={label}
      autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search"
      value={value} onChange={e => change(e.target.value)}/>
    {value ? <IconButton className="clear-query" name="close" label={msg("Стереть запрос")}
      onClick={() => {change(""); input.current?.focus();}}/> : shortcut && <SearchShortcut/>}
  </div>;
}

export function Segments({ label, children }: { label: string; children: ReactNode }) {
  return <div className="switch" role="group" aria-label={label}>{children}</div>;
}

export function Select({ label, ...props }: Omit<ComponentProps<"select">, "className"> & { label: string }) {
  return <select aria-label={label} className="select" {...props}/>;
}

export function Badge({ inferred, children }: { inferred?: boolean; children: ReactNode }) {
  return <div className={inferred ? "badge inferred" : "badge"}>{children}</div>;
}

export function Dialog({ title, close, children, className }: {
  title: string; close: () => void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Close while the dialog is still attached so native focus restoration works.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={className} onClose={close} aria-label={title} onKeyDown={e => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div>{children}</div>
  </dialog>;
}
