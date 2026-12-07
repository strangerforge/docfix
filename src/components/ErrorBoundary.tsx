import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message:
        error instanceof Error
          ? error.message
          : 'Beklenmedik bir uygulama hatası oluştu.'
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('[DocFix ErrorBoundary]', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-dvh w-full flex items-center justify-center bg-[var(--surface-canvas)] text-[var(--ink-primary)] p-6">
        <div className="max-w-md w-full rounded-2xl bg-[var(--surface-panel)] border border-[var(--border-strong)] p-6 space-y-4 text-center shadow-[var(--shadow-popover)]">
          <div className="w-12 h-12 rounded-2xl bg-red-500/15 text-red-500 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold">Bir şeyler ters gitti</h1>
            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              Uygulama beklenmedik bir hatayla karşılaştı. Kaydedilen taslak ve arşiviniz
              cihazınızda güvende tutulur.
            </p>
            {this.state.message && (
              <p className="text-[11px] font-mono text-red-400 bg-red-500/10 rounded-lg px-3 py-2 break-words mt-2">
                {this.state.message}
              </p>
            )}
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-4 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] text-xs font-medium transition"
            >
              Tekrar Dene
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Uygulamayı Yenile
            </button>
          </div>
        </div>
      </div>
    );
  }
}
