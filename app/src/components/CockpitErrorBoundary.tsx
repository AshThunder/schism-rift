import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw, AlertTriangle } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class CockpitErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error in cockpit.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[SCHISM:RIFT] UI ErrorBoundary caught:', error, info);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] w-full bg-[#05070B] text-[#F1F5F9] flex items-center justify-center p-6">
          <div className="cockpit-glass-strong max-w-md w-full rounded-[10px] p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-[#FF9B42]">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="font-sans text-[15px] font-bold tracking-wider uppercase">
                Cockpit Recovery
              </h1>
            </div>
            <p className="font-mono text-[11.5px] text-[#9BAAC2] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="tactile-btn inline-flex items-center gap-2 px-4 py-2 rounded-[6px] bg-[#00E5FF] text-[#05070B] font-mono text-[11px] font-bold uppercase cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore Cockpit
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
