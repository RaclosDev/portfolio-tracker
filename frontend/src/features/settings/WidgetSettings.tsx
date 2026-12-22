import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/client.ts';
import { errorText } from '../../components/feedback.tsx';
import { openWidgetSetup } from '../../lib/androidApp.ts';

/** Conecta el widget de la app de Android con esta cuenta y ofrece ponerlo en la pantalla de inicio. */
export function WidgetSettings() {
  const connect = useMutation({ mutationFn: api.widgetToken, onSuccess: ({ token }) => openWidgetSetup(token) });
  return (
    <div className="passkeys">
      <button type="button" className="btn" disabled={connect.isPending} onClick={() => connect.mutate()}>
        {connect.isPending ? 'Conectando…' : 'Poner el widget'}
      </button>
      {connect.isError && <p className="error-box" role="alert">{errorText(connect.error, 'No se ha podido conectar el widget.')}</p>}
    </div>
  );
}
