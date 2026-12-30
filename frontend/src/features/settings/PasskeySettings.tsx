import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api, type Session } from '../../api/client.ts';
import { confirmAction, errorText, toast } from '../../components/feedback.tsx';
import { forgetDevicePasskey } from '../auth/passkeyDevice.ts';
import { addPasskeyOnThisDevice, isDuplicatePasskey } from '../auth/passkeys.ts';
import { isPasskeyCancel, passkeysSupported } from '../auth/webauthn.ts';
import { ConfirmIdentityDialog } from './ConfirmIdentityDialog.tsx';

const day = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Llaves de acceso de la cuenta (Ajustes → Cuenta): entrar con Face ID, Touch ID, huella o Windows Hello sin escribir
 * la contraseña. Se añade una en este dispositivo y se ven y borran las de todos. Para añadir una hay que confirmar
 * antes con la contraseña (o con Google, si la cuenta no tiene): una llave es una forma de entrar para siempre.
 */
export function PasskeySettings({ session }: { session: Session }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['passkeys'], queryFn: api.passkeys });
  const [error, setError] = useState<string | null>(null);
  const [supported] = useState(passkeysSupported);
  const [confirming, setConfirming] = useState(false);
  const withPassword = session.user?.hasPassword !== false;
  const otherWays = !withPassword ? 'con Google' : session.user?.googleLinked ? 'con tu correo o con Google' : 'con tu correo';

  const add = useMutation({
    mutationFn: addPasskeyOnThisDevice,
    onMutate: () => setError(null),
    onSuccess: () => {
      toast('Llave de acceso añadida. La próxima vez entra con ella.');
      void qc.invalidateQueries({ queryKey: ['passkeys'] });
    },
  });

  /** Lo que se enseña en la ventana de confirmación si algo falla; cancelar el diálogo del dispositivo no es un error. */
  const addConfirmed = async (confirmation: { password?: string; credential?: string }) => {
    try {
      await add.mutateAsync(confirmation);
    } catch (err) {
      if (isPasskeyCancel(err)) return;
      if (isDuplicatePasskey(err)) throw new Error('Este dispositivo ya tiene una llave de esta cuenta.', { cause: err });
      throw err instanceof ApiError ? err : new Error('No se ha podido añadir la llave de acceso.', { cause: err });
    }
  };

  const remove = useMutation({
    mutationFn: api.deletePasskey,
    onSuccess: (rest) => {
      if (rest.length === 0) forgetDevicePasskey();
      qc.setQueryData(['passkeys'], rest);
    },
    onError: (err) => setError(errorText(err, 'No se ha podido borrar la llave.')),
  });

  return (
    <div className="passkeys">
      {list.data && list.data.length > 0 && (
        <ul className="passkeys__list">
          {list.data.map((passkey) => (
            <li key={passkey.id}>
              <span>
                <strong>{passkey.name}</strong>
                <span className="muted small">
                  Añadida el {day.format(new Date(passkey.createdAt))}
                  {passkey.lastUsedAt ? ` · último uso el ${day.format(new Date(passkey.lastUsedAt))}` : ' · sin usar todavía'}
                </span>
              </span>
              <button type="button" className="btn btn--danger-ghost" disabled={remove.isPending}
                aria-label={`Borrar la llave «${passkey.name}», añadida el ${day.format(new Date(passkey.createdAt))}`}
                onClick={async () => {
                  if (await confirmAction({
                    title: 'Borrar la llave de acceso',
                    message: `«${passkey.name}» dejará de servir para entrar. Puedes seguir entrando ${otherWays}.`,
                    confirmLabel: 'Borrar',
                    danger: true,
                  })) remove.mutate(passkey.id);
                }}>
                Borrar
              </button>
            </li>
          ))}
        </ul>
      )}
      {supported
        ? <button type="button" className="btn" disabled={add.isPending} onClick={() => setConfirming(true)}>
            {add.isPending ? 'Esperando al dispositivo…' : 'Añadir llave'}
          </button>
        : <span className="muted small">Este navegador no admite llaves de acceso.</span>}
      {list.isError && !list.data && <p className="error-box" role="alert">No se han podido cargar las llaves de acceso.</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
      {confirming && (
        <ConfirmIdentityDialog
          session={session}
          title="Añadir una llave de acceso"
          intro="Con una llave se entra en la cuenta sin contraseña. Confirma que eres tú para añadirla."
          confirmLabel="Continuar"
          busyLabel="Esperando al dispositivo…"
          onConfirm={addConfirmed}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
