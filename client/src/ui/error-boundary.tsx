/* Last-resort boundary: a render crash in one pane must never blank
 * the whole app (empty screen, URL unchanged). Shows what happened
 * and a way back; resetKey change (new note/mode) retries render. */
import { Component, type ReactNode } from "react";
import { Button } from "./primitives";

interface Props {
  children: ReactNode;
  /** When this changes, a crashed boundary retries rendering. */
  resetKey?: string;
  onBack?: () => void;
  backLabel?: string;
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
