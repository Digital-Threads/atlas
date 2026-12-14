import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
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
