import { msg } from "./i18n";
import { Component, type ReactNode } from "react";
import { Button } from "./ui";
import { Icon } from "./icon";

type Props = {
  children: ReactNode;
  label: string;
  onRead: () => void;
  className?: string;
};

// Only the drawing surface is replaceable. Selection, links and source code
// belong to the parent so a failed drawing cannot discard navigation state.
export class Graphic extends Component<Props,{failed:boolean}> {
  state = {failed:false};

  static getDerivedStateFromError() {
    return {failed:true};
  }

  render() {
    const supported = typeof ResizeObserver === "function" && typeof SVGElement === "function";
    if (supported && !this.state.failed) return this.props.children;
    return <div className={"graphic-fallback " + (this.props.className ?? "")}>
      <div>
        <strong role="status"><Icon name="map"/>{msg("Схема недоступна")}</strong>
        <p>{msg("Выбор сохранён. Продолжите в текстовом режиме.")}</p>
        <div>
          <Button variant="primary" onClick={this.props.onRead}>{this.props.label}</Button>
          {supported && <Button variant="outline" onClick={()=>this.setState({failed:false})}>{msg("Повторить")}</Button>}
        </div>
      </div>
    </div>;
  }
}

export function focusPanel(panel:HTMLElement|null) {
  if (!panel) return;
  panel.scrollIntoView({block:"nearest"});
  panel.focus({preventScroll:true});
}
