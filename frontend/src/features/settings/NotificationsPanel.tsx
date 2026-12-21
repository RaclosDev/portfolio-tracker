import type { NotificationSettings } from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../../api/client.ts';
import { errorText } from '../../components/feedback.tsx';
import { useNativePush } from '../../components/AndroidAppBanner.tsx';
import { openAndroidNotificationSettings } from '../../lib/androidApp.ts';
import { currentSubscription, disablePush, enablePush, needsHomeScreen, pushSupported } from '../../lib/push.ts';
import { nativeRemoved, noteDeviceRemoved, restoreNativeDevice, startNativePush } from '../../lib/nativePush.ts';

interface Props {
  value: NotificationSettings;
  onChange: (v: NotificationSettings) => void;
  Row: (p: { label: string; hint?: string; children: ReactNode }) => ReactNode;
  Switch: (p: { label: string; checked: boolean; onChange: (v: boolean) => void }) => ReactNode;
}

/**
 * Avisos: qué se avisa y cuándo (vale para todos los dispositivos, se guarda con «Guardar») y
 * en qué dispositivos se reciben (se activa al momento en este).
 */
export function NotificationsPanel({ value: n, onChange, Row, Switch }: Props) {
  const set = <K extends keyof NotificationSettings>(k: K, v: NotificationSettings[K]) => onChange({ ...n, [k]: v });
  /** Cambiar un aviso de compra no arrastra al de venta que nadie ha tocado: se queda como se veía. */
  const setBuy = (k: 'reached' | 'near' | 'orders', v: boolean) => {
    const sell = { reached: 'sellReached', near: 'sellNear', orders: 'sellOrders' } as const;
    onChange({ ...n, [k]: v, [sell[k]]: n[sell[k]] ?? n[k] });
  };
  const qc = useQueryClient();
  const devices = useQuery({ queryKey: ['push-devices'], queryFn: api.pushDevices });
  const key = useQuery({ queryKey: ['push-key'], queryFn: api.pushKey, staleTime: Infinity });
  const [here, setHere] = useState<string | null | undefined>(undefined); // endpoint de este dispositivo
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // En la app de Android con avisos nativos, el permiso es el de la app (se cambia en los ajustes del móvil).
  const native = useNativePush();
  const accountId = useQuery({ queryKey: ['session'], queryFn: api.session, staleTime: Infinity }).data?.user?.id;
  // Quitado de la lista en este mismo móvil: el permiso sigue, pero no recibe nada hasta volver a activarlo.
  const removedHere = native === 'granted' && nativeRemoved(accountId);

  const restoreHere = async () => {
    if (!accountId) return;
    setBusy(true);
    setMsg(null);
    try {
      setMsg((await restoreNativeDevice(accountId)) ? 'Listo: este móvil recibirá los avisos.' : 'No se pudo activar. Vuelve a intentarlo.');
      await qc.invalidateQueries({ queryKey: ['push-devices'] });
    } catch {
      setMsg('No se pudo activar. Vuelve a intentarlo.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void currentSubscription().then((s) => setHere(s?.endpoint ?? null));
  }, []);

  /** Un fallo se dice donde los demás resultados: antes el botón no hacía nada visible. */
  const run = (action: () => Promise<string | null>, fallback: string) => async () => {
    setMsg(null);
    try {
      setMsg(await action());
    } catch (e) {
      setMsg(errorText(e, fallback));
    }
  };
  const sendTest = run(async () => {
    const r = await api.pushTest();
    return r.sent ? `Enviada a ${r.sent} dispositivo(s).` : 'No se pudo enviar a ningún dispositivo.';
  }, 'No se pudo enviar la prueba. Vuelve a intentarlo.');

  const toggleHere = async () => {
    setBusy(true);
    setMsg(null);
    try {
      if (here) {
        await disablePush();
        setHere(null);
        setMsg('Este dispositivo ya no recibirá avisos.');
      } else {
        const err = await enablePush();
        if (err) setMsg(err);
        else {
          setHere((await currentSubscription())?.endpoint ?? null);
          setMsg('Listo: este dispositivo recibirá los avisos.');
        }
      }
      await qc.invalidateQueries({ queryKey: ['push-devices'] });
    } catch (e) {
      setMsg(errorText(e, 'No se pudo cambiar. Vuelve a intentarlo.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3>Notificaciones</h3>
      <p className="intro">
        El servidor vigila los precios aunque no tengas la web abierta y envía los avisos a los dispositivos activados.
      </p>

      <h4 className="settings-sub">Dispositivos</h4>
      {native ? (
        <>
          <p className="muted small">
            {removedHere
              ? 'Has quitado este móvil: no recibe los avisos de esta cuenta.'
              : native === 'granted'
              ? 'Este móvil recibe los avisos en la app. Para dejar de recibirlos, desactiva las notificaciones de la app en los ajustes del móvil.'
              : native === 'denied'
                ? 'Las notificaciones de la app están desactivadas en este móvil.'
                : 'Este móvil todavía no recibe los avisos de la app.'}
          </p>
          <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
            {removedHere ? (
              <button type="button" className="btn btn--primary" onClick={() => void restoreHere()} disabled={busy}>
                {busy ? 'Un momento…' : 'Activar en este móvil'}
              </button>
            ) : native === 'granted' ? (
              <button type="button" className="btn" onClick={openAndroidNotificationSettings}>
                Ajustes de notificaciones
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={startNativePush}>
                {native === 'denied' ? 'Activar en los ajustes' : 'Activar en este móvil'}
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={!devices.data?.length}
              onClick={sendTest}
            >
              Enviar prueba
            </button>
          </div>
        </>
      ) : key.data && !key.data.enabled ? (
        <p className="notice">El servidor todavía no tiene las claves de notificaciones (VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY).</p>
      ) : !pushSupported() ? (
        <p className="muted small">Este navegador no admite notificaciones. Prueba con Chrome, Edge o Safari actualizados.</p>
      ) : (
        <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className={here ? 'btn' : 'btn btn--primary'} onClick={toggleHere} disabled={busy || here === undefined}>
            {busy ? 'Un momento…' : here ? 'Desactivar en este dispositivo' : 'Activar en este dispositivo'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!devices.data?.length}
            onClick={sendTest}
          >
            Enviar prueba
          </button>
        </div>
      )}
      {needsHomeScreen() && !here && (
        <p className="muted small">
          En iPhone o iPad: Compartir → Añadir a pantalla de inicio, abre la web desde ese icono y activa aquí.
        </p>
      )}
      {msg && (
        <p className="small" role="status">
          {msg}
        </p>
      )}
      {devices.isError && !devices.data && <p className="error-box" role="alert">No se han podido cargar los dispositivos con avisos.</p>}
      {devices.data && devices.data.length > 0 && (
        <ul className="list-admin">
          {devices.data.map((d) => (
            <li key={d.id}>
              <span>
                {d.label ?? d.endpointHost}
                <span className="muted small">
                  {' '}
                  · desde el {new Date(d.createdAt).toLocaleDateString('es-ES')}
                  {d.lastOkAt && `, último aviso el ${new Date(d.lastOkAt).toLocaleDateString('es-ES')}`}
                </span>
              </span>
              <span className="list-admin__actions">
                <button
                  type="button"
                  className="btn btn--small btn--danger-ghost"
                  onClick={run(async () => {
                    await api.removeDevice(d.id);
                    if (native && accountId) await noteDeviceRemoved(accountId).catch(() => false);
                    await qc.invalidateQueries({ queryKey: ['push-devices'] });
                    setHere((await currentSubscription())?.endpoint ?? null);
                    return null;
                  }, 'No se pudo quitar el dispositivo. Vuelve a intentarlo.')}
                >
                  Quitar
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h4 className="settings-sub">Qué avisar</h4>
      <Row label="Activar avisos">
        <Switch label="Activar avisos" checked={n.enabled} onChange={(v) => set('enabled', v)} />
      </Row>
      <Row label="En zona de compra" hint="El precio baja hasta alguno de tus precios de compra.">
        <Switch label="Avisar en zona de compra" checked={n.reached} onChange={(v) => setBuy('reached', v)} />
      </Row>
      <Row label="Muy cerca de la compra" hint="Entra en el primer tramo de Estados y umbrales (por defecto, a menos de un 5 %).">
        <Switch label="Avisar muy cerca de la compra" checked={n.near} onChange={(v) => setBuy('near', v)} />
      </Row>
      <Row label="Órdenes de compra" hint="El precio toca tu orden, o está a punto de caducar.">
        <Switch label="Avisar de órdenes de compra" checked={n.orders} onChange={(v) => setBuy('orders', v)} />
      </Row>
      <Row label="En zona de venta" hint="El precio sube hasta alguno de tus precios de venta.">
        <Switch label="Avisar en zona de venta" checked={n.sellReached ?? n.reached} onChange={(v) => set('sellReached', v)} />
      </Row>
      <Row label="Muy cerca de la venta" hint="El mismo tramo que en la compra, pero por debajo de tu precio de venta.">
        <Switch label="Avisar muy cerca de la venta" checked={n.sellNear ?? n.near} onChange={(v) => set('sellNear', v)} />
      </Row>
      <Row label="Órdenes de venta" hint="El precio toca tu orden, o está a punto de caducar.">
        <Switch label="Avisar de órdenes de venta" checked={n.sellOrders ?? n.orders} onChange={(v) => set('sellOrders', v)} />
      </Row>

      <h4 className="settings-sub">Cuándo</h4>
      <Row label="Frecuencia" hint="El servidor comprueba los precios cada 10 segundos, también con la app cerrada.">
        <span>10 s</span>
      </Row>
      <Row label="No avisar en fin de semana" hint="Los mercados están cerrados.">
        <Switch label="Saltar fin de semana" checked={n.skipWeekends} onChange={(v) => set('skipWeekends', v)} />
      </Row>
      <Row label="Horas de silencio" hint="Hora de España. Lo que pase en ese tramo se avisa al terminar.">
        <span className="input-suffix">
          <Switch label="Horas de silencio" checked={n.quietHours} onChange={(v) => set('quietHours', v)} />
          <input type="time" aria-label="Silencio desde" value={n.quietFrom} disabled={!n.quietHours} onChange={(e) => set('quietFrom', e.target.value)} />
          a
          <input type="time" aria-label="Silencio hasta" value={n.quietTo} disabled={!n.quietHours} onChange={(e) => set('quietTo', e.target.value)} />
        </span>
      </Row>
      <Row label="Resumen diario" hint="Un aviso con lo que está en zona, cerca, las órdenes por caducar y los resultados del día.">
        <span className="input-suffix">
          <Switch label="Resumen diario" checked={n.dailySummary} onChange={(v) => set('dailySummary', v)} />
          <input type="time" aria-label="Hora del resumen" value={n.dailySummaryAt} disabled={!n.dailySummary} onChange={(e) => set('dailySummaryAt', e.target.value)} />
        </span>
      </Row>
      <div className="row-actions" style={{ justifyContent: 'flex-start', marginTop: 12 }}>
        <button
          type="button"
          className="btn"
          onClick={run(async () => {
            const r = await api.checkAlerts();
            return r.alerts ? `${r.alerts} aviso(s) nuevo(s).` : 'Comprobado: nada nuevo que avisar.';
          }, 'No se pudo comprobar. Vuelve a intentarlo.')}
        >
          Comprobar ahora
        </button>
      </div>
    </>
  );
}
