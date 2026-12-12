import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme.css';
import { App } from './App';

/**
 * Without a boundary, a single render-time TypeError (e.g. an unexpected backend field shape)
 * unmounts the whole cockpit and leaves a blank pane.
 */
class CockpitErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[director-studio-app] UI render error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="ds-shell" role="alert" style={{ padding: 24 }}>
          <h2 className="ds-card-title">Director Studio UI error</h2>
          <pre className="ds-mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
            {this.state.error.message}
          </pre>
          <button type="button" className="ds-btn" onClick={() => this.setState({ error: null })}>
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <CockpitErrorBoundary>
        <App />
      </CockpitErrorBoundary>
    </StrictMode>,
  );
}
