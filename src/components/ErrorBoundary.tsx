import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info.componentStack);
  }

  private handleReload = () => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--agq-bg)] px-6 text-center text-[var(--agq-ink)]">
        <div className="max-w-md rounded-2xl border border-[var(--agq-border-strong)] bg-[var(--agq-card)] p-6 shadow-xl">
          <h1 className="text-base font-bold text-[var(--agq-gold)]">
            {this.props.fallbackTitle ?? 'حدث خطأ غير متوقع في الواجهة'}
          </h1>
          <p className="mt-2 font-mono text-xs text-[var(--agq-muted)] break-words">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-4 rounded-xl bg-[var(--agq-gold)] px-4 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 cursor-pointer"
          >
            إعادة المحاولة / Retry
          </button>
        </div>
      </div>
    );
  }
}
