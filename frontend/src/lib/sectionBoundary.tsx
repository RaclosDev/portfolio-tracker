import { Component, lazy, type ComponentProps, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { toast } from '../components/feedback.tsx';
import { hasUnsaved } from '../components/unsaved.ts';
import { reportClientError } from './errorReporting.ts';

/**
 * Trozo de la app que se descarga al usarlo (como `React.lazy`) y que se puede volver a intentar: `lazy` recuerda
 * para siempre una descarga fallida, y sin red el diálogo no se abría hasta recargar la página.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- la misma firma que `React.lazy`
export function retryableLazy<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let Current = lazy(load);
  function Retryable(props: ComponentProps<T>) {
    return <Current {...props} />;
  }
  return Object.assign(Retryable, {
    /** El próximo pintado vuelve a pedir el trozo. */
    retry: () => {
      Current = lazy(load);
    },
  });
}

/** Un trozo que no se ha podido bajar (Chrome, Firefox y Safari lo dicen cada uno a su manera). */
const missingChunk = (error: Error) => /dynamically imported module|importing a module script failed|unable to preload css/i.test(error.message);

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

interface Props {
  children: ReactNode;
  /** Qué se estaba abriendo, para el mensaje («la cartera», «esta ventana»). */
  label: string;
  /** Antes de volver a pintar: soltar los trozos fallidos (`retry`) y, en los diálogos, cerrarlos. */
  onReset: () => void;
  /** Diálogos: en vez de una caja en la página (quedaría fuera de la vista), un aviso, y se cierran. */
  asToast?: boolean;
}

/**
 * Límite de errores de una parte de la pantalla (la cartera, los diálogos). Antes había uno solo para toda la app: si
 * fallaba la descarga de un diálogo (sin conexión, o tras publicar una versión), la pantalla entera se cambiaba por
 * «Algo ha fallado» y se perdía lo que hubiera a medias. Ahora falla solo esa parte y se puede reintentar.
 */
export class SectionBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientError('render', error, info.componentStack ?? undefined);
    if (this.props.asToast) {
      // Con algo a medias ya lo ha dicho, con «Recargar», `onMissingChunk`.
      if (offline() || !missingChunk(error) || !hasUnsaved()) toast(`No se pudo abrir ${this.props.label}. ${offline() ? 'No hay conexión a internet.' : 'Vuelve a intentarlo.'}`, { kind: 'error' });
      this.reset();
    }
  }

  /** La red ha vuelto: lo que falló por no tenerla se abre solo. */
  private readonly online = () => { if (this.state.error && !this.props.asToast) this.reset(); };

  componentDidMount() { window.addEventListener('online', this.online); }

  componentWillUnmount() { window.removeEventListener('online', this.online); }

  reset = () => {
    this.props.onReset();
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.asToast) return null;
    return (
      <div className="error-box" role="alert">
        No se pudo abrir {this.props.label}.{offline() && ' No hay conexión a internet.'}
        <button type="button" className="btn" onClick={this.reset}>Reintentar</button>
      </div>
    );
  }
}
