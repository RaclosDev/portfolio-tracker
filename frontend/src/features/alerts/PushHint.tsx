import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/client.ts';
import { useNativePush } from '../../components/AndroidAppBanner.tsx';
import { toast } from '../../components/feedback.tsx';
import { startNativePush } from '../../lib/nativePush.ts';
import { currentSubscription, enablePush } from '../../lib/push.ts';

const SUBSCRIBED = ['push-subscribed'];

/** «Activar notificaciones», solo si este dispositivo no las recibe; si no se puede, `enablePush` dice por qué. */
export function PushHint() {
  const qc = useQueryClient();
  const native = useNativePush();
  const key = useQuery({ queryKey: ['push-key'], queryFn: api.pushKey, staleTime: Infinity });
  const subscribed = useQuery({
    queryKey: SUBSCRIBED,
    queryFn: async () => Notification.permission === 'granted' && !!(await currentSubscription()),
    enabled: native === null && 'Notification' in window,
    staleTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const off = native ? native !== 'granted' : !!key.data?.enabled && subscribed.data !== true && !subscribed.isPending;
  if (!off) return null;

  const enable = async () => {
    if (native) return startNativePush();
    setBusy(true);
    const problem = await enablePush().catch(() => 'No se pudieron activar. Vuelve a intentarlo.');
    setBusy(false);
    if (problem) return toast(problem, { kind: 'error' });
    toast('Notificaciones activadas');
    await qc.invalidateQueries({ queryKey: SUBSCRIBED });
    await qc.invalidateQueries({ queryKey: ['push-devices'] });
  };
  return (
    <button type="button" className="link push-hint" disabled={busy} onClick={() => void enable()}>
      {busy ? 'Activando…' : 'Activar notificaciones'}
    </button>
  );
}
