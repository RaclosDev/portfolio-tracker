import { Dialog } from '../../components/Dialog.tsx';
import { confirmAction } from '../../components/feedback.tsx';
import { AccessForm } from './AuthPage.tsx';

/**
 * La sesión ha caducado con algo a medio escribir: se vuelve a entrar encima de la pantalla, sin recargar, y el
 * formulario sigue debajo tal cual. El fondo es opaco (ver styles.css): sin sesión no se enseñan los datos.
 */
export function SessionExpiredDialog({ googleClientId, onSignedIn, onLeave }: {
  googleClientId: string | null;
  onSignedIn: () => void;
  onLeave: () => void;
}) {
  const leave = async () => {
    if (await confirmAction({
      title: '¿Salir sin guardar?',
      message: 'Lo que estabas escribiendo se perderá.',
      confirmLabel: 'Salir',
      danger: true,
    })) onLeave();
  };
  return (
    <Dialog title="Tu sesión ha caducado" onClose={() => void leave()} className="dialog--expired">
      <p>Vuelve a entrar y sigue donde estabas: lo que has escrito no se ha perdido. Si estabas guardando, pulsa «Guardar» otra vez.</p>
      {/* Aquí solo se vuelve a entrar: un correo mal escrito no crea otra cuenta. */}
      <AccessForm active onDone={onSignedIn} googleClientId={googleClientId} registrationEnabled={false} heading="h2" titleId="expired-title" />
    </Dialog>
  );
}
