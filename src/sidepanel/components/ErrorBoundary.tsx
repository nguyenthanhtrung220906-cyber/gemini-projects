import { AlertTriangle, RotateCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Lỗi không xác định khi hiển thị giao diện.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Gemini Projects] UI ErrorBoundary caught error:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="app" style={{ padding: 16, gap: 12, justifyContent: 'center' }}>
          <div className="notice notice-error">
            <div className="notice-title">
              <AlertTriangle size={15} strokeWidth={1.75} />
              Đã xảy ra lỗi giao diện
            </div>
            <div className="meta-text">Dữ liệu IndexedDB vẫn an toàn. Hãy tải lại Side Panel.</div>
          </div>
          <pre className="code-preview" style={{ minHeight: 60, maxHeight: 140 }}>
            {this.state.errorMessage}
          </pre>
          <button type="button" className="btn btn-cta btn-block" onClick={() => window.location.reload()}>
            <RotateCw size={15} strokeWidth={1.75} />
            Tải lại
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
