import { Component, Suspense, type ReactNode } from "react";
import { tr } from "../../lib/i18n.ts";

/**
 * Wraps a part of the UI that loads on demand. If its code cannot be fetched (connection lost, or the server was
 * updated meanwhile and the old file is gone), only that part shows a message with a reload button instead of the
 * whole interface going blank.
 */
export class LoadBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) {
      return (
        <div className="grid place-items-center gap-2 p-4 text-center text-xs text-muted" role="alert" data-testid="load-failed">
          {tr("This part could not be loaded. Check the connection and reload.")}
          <button type="button" onClick={() => location.reload()} className="rounded-lg border border-line px-3 py-1.5 text-fg hover:bg-white/5">{tr("Reload")}</button>
        </div>
      );
    }
    return <Suspense fallback={this.props.fallback ?? null}>{this.props.children}</Suspense>;
  }
}
