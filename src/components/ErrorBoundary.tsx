import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError, trySingleChunkRecovery } from '../lib/lazyRetry';
import { recordNonFatal } from '../lib/safeError';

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
    if (isChunkLoadError(error)) {
      trySingleChunkRecovery();
    }
  }

  private handleReload = () => {
    if (this.state.message.includes('dynamically imported module')) {
      this.handleHardReload();
      return;
    }
    this.setState({ hasError: false, message: '' });
  };

  private handleHardReload = () => {
    try {
      if ('caches' in window) {
        void caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))));
      }
      if ('serviceWorker' in navigator) {
        void navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister())));
      }
    } catch (err) {
      recordNonFatal('errorBoundary:hardReloadCleanup', err);
    }
    window.setTimeout(() => window.location.reload(), 120);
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
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-xl bg-[var(--agq-gold)] px-4 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 cursor-pointer"
            >
              إعادة المحاولة / Retry
            </button>
            <button
              type="button"
              onClick={this.handleHardReload}
              className="rounded-xl border border-[var(--agq-border-strong)] bg-[var(--agq-surface)] px-4 py-2 text-xs font-semibold text-[var(--agq-ink)] transition-colors hover:border-[var(--agq-gold)] cursor-pointer"
            >
              تحديث كامل / Hard Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
