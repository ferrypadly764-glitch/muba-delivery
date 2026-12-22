import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class FirestoreErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'Terjadi gangguan sinkronisasi data.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MUBA.JEK ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly =
        'Terjadi kendala koneksi atau izin database. Silakan muat ulang aplikasi.';
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
        };
        if (parsed.error?.includes('Quota exceeded')) {
          friendly =
            'Kuota harian gratis Firestore tercapai dan akan reset otomatis besok.';
        } else if (parsed.error) {
          friendly = `Izin atau sinkronisasi database gagal: ${parsed.error}`;
        }
      } catch {
        // Keep friendly message
      }

      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="bg-white border border-rose-200 rounded-2xl p-6 max-w-md w-full text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-700 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900">
              Gangguan Sinkronisasi Firebase
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <RotateCw className="w-4 h-4" />
              <span>Muat Ulang Aplikasi</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
