import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../../api/client.ts';
import { confirmAction, toast } from '../../components/feedback.tsx';
import { addPasskeyOnThisDevice, isDuplicatePasskey } from '../auth/passkeys.ts';
import { isPasskeyCancel, passkeysSupported } from '../auth/webauthn.ts';

const day = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Llaves de acceso de la cuenta (Ajustes → Cuenta): entrar con Face ID, Touch ID, huella o Windows Hello sin escribir
 * la contraseña. Se añade una en este dispositivo y se ven y borran las de todos.
 */
export function PasskeySettings() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['passkeys'], queryFn: api.passkeys });
  const [error, setError] = useState<string | null>(null);
  const [supported] = useState(passkeysSupported);

  const add = useMutation({
    mutationFn: addPasskeyOnThisDevice,
    onMutate: () => setError(null),
    onSuccess: () => {
      toast('Llave de acceso añadida. La próxima vez entra con ella.');
      void qc.invalidateQueries({ queryKey: ['passkeys'] });
    },
    onError: (err) => {
      if (isPasskeyCancel(err)) return;
      setError(isDuplicatePasskey(err)
        ? 'Este dispositivo ya tiene una llave de esta cuenta.'
        : err instanceof ApiError ? err.message : 'No se ha podido añadir la llave de acceso.');
    },
  });

  const remove = useMutation({
    mutationFn: api.deletePasskey,
    onSuccess: (rest) => qc.setQueryData(['passkeys'], rest),
    onError: (err) => setError(err instanceof ApiError ? err.message : 'No se ha podido borrar la llave.'),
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
                onClick={async () => {
                  if (await confirmAction({
                    title: 'Borrar la llave de acceso',
                    message: `«${passkey.name}» dejará de servir para entrar. Puedes seguir entrando con tu correo o con Google.`,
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
        ? <button type="button" className="btn" disabled={add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? 'Esperando al dispositivo…' : 'Añadir llave en este dispositivo'}
          </button>
        : <span className="muted small">Este navegador no admite llaves de acceso.</span>}
      {list.isError && <p className="error-box" role="alert">No se han podido cargar las llaves de acceso.</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  );
}
