import React from 'react';
import { useTranslation } from 'react-i18next';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render-time errors inside a page and shows a recoverable error
 * card instead of letting the whole app unmount (white screen).
 */
export class PageErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Page crashed:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    // Reset when navigating to a different page
    if (prevProps.children !== this.props.children && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return <ErrorCard error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    }
    return this.props.children;
  }
}

function ErrorCard({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t, i18n } = useTranslation();
  const isAr = i18n.language?.startsWith('ar');
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center space-y-4 shadow-sm">
        <div className="mx-auto w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center">
          <i className="fa-solid fa-triangle-exclamation text-[var(--status-danger)] text-xl" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-[var(--text-primary)]">
            {isAr ? 'حدث خطأ في هذه الصفحة' : 'Something went wrong on this page'}
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            {isAr
              ? 'باقي الموقع يعمل بشكل طبيعي. جرّب إعادة تحميل الصفحة.'
              : 'The rest of the site is working normally. Try reloading the page.'}
          </p>
        </div>
        <p className="text-xs font-mono text-[var(--text-secondary)] bg-[var(--bg-surface-muted)] rounded-lg p-2.5 text-start break-words max-h-24 overflow-y-auto">
          {error.message}
        </p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] px-5 rounded-xl bg-[var(--brand-primary)] text-white text-sm font-semibold hover:opacity-90"
          >
            {isAr ? 'إعادة المحاولة' : 'Try again'}
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-5 rounded-xl border border-[var(--border-hairline)] text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]"
          >
            {isAr ? 'تحديث الصفحة' : 'Reload'}
          </button>
        </div>
      </div>
    </div>
  );
}
