/* Last-resort boundary: a render crash must never blank the whole
 * app (empty screen, URL unchanged). Two scopes:
 *  - pane (default): one pane crashed; Back / Try again in place,
 *    resetKey change (new note/mode) retries render.
 *  - shell: wraps <App/> in main.tsx, so a crash anywhere —
 *    including App's own hooks — lands on a full-page Reload /
 *    Go to Notes instead of an empty root. Reload re-runs the
 *    current deep link; Go to Notes fresh-loads /notes for when
 *    the current route itself is what crashes. */
import { Component, type ReactNode } from "react";
import { Button } from "./primitives";

interface Props {
  children: ReactNode;
  variant?: "pane" | "shell";
  /** When this changes, a crashed boundary retries rendering. */
  resetKey?: string;
  onBack?: () => void;
  backLabel?: string;
  /** Shell variant actions; default to real navigation. */
  onReload?: () => void;
  onGoNotes?: () => void;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey)
      this.setState({ error: null });
  }

  override render() {
    if (!this.state.error) return this.props.children;
    if (this.props.variant === "shell") {
      return (
        <div className="shell-error" role="alert">
          <h1 className="shell-error-title">Something went wrong.</h1>
          <p className="state-msg mono">{this.state.error.message}</p>
          <p className="shell-error-actions">
            <Button
              variant="primary"
              type="button"
              onClick={
                this.props.onReload ?? (() => window.location.reload())
              }
            >
              Reload
            </Button>
            <Button
              variant="quiet"
              type="button"
              onClick={
                this.props.onGoNotes ??
                (() => window.location.assign("/notes"))
              }
            >
              Go to Notes
            </Button>
          </p>
        </div>
      );
    }
    return (
      <div className="detail-pane" role="alert">
        <p className="state-msg">Something went wrong showing this.</p>
        <p className="state-msg mono">{this.state.error.message}</p>
        <p className="state-msg">
          {this.props.onBack && (
            <Button variant="text" type="button" onClick={this.props.onBack}>
              {this.props.backLabel ?? "Back"}
            </Button>
          )}{" "}
          <Button
            variant="text"
            type="button"
            onClick={() => this.setState({ error: null })}
          >
            Try again
          </Button>
        </p>
      </div>
    );
  }
}
