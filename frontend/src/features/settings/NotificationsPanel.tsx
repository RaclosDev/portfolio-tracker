import type { NotificationSettings } from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from '../../api/hooks.ts';
import { api, DEMO } from '../../api/client.ts';
import { errorText } from '../../components/feedback.tsx';
import { useNativePush } from '../../components/AndroidAppBanner.tsx';
import { openAndroidNotificationSettings } from '../../lib/androidApp.ts';
import { activeSubscription, currentSubscription, disablePush, enablePush, needsHomeScreen, pushSupported, removePushDevice } from '../../lib/push.ts';
import { nativeRemoved, noteDeviceRemoved, restoreNativeDevice, startNativePush } from '../../lib/nativePush.ts';

interface Props {
  value: NotificationSettings;
  onChange: (v: NotificationSettings) => void;
  Row: (p: { label: string; hint?: string; info?: string; stacked?: boolean; children: ReactNode }) => ReactNode;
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
  /** El resultado de «Comprobar ahora», junto a su botón: arriba, con los de los dispositivos, no se veía. */
  const [checked, setChecked] = useState<string | null>(null);
  const checkedRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (checked) checkedRef.current?.scrollIntoView({ block: 'nearest' }); }, [checked]);
  // En la app de Android con avisos nativos, el permiso es el de la app (se cambia en los ajustes del móvil).
  const native = useNativePush();
  const accountId = useSession().data?.user?.id;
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

  /** Primero lo que dice el navegador, sin esperar; lo corrige el servidor si ya no tiene este dispositivo. */
  const checkHere = async () => {
    const endpoint = (await currentSubscription())?.endpoint ?? null;
    setHere((shown) => (shown === undefined ? endpoint : shown));
    if (endpoint && !(await activeSubscription())) setHere((shown) => (shown === endpoint ? null : shown));
  };
  useEffect(() => { void checkHere(); }, []);

  /** Un fallo se dice donde los demás resultados: antes el botón no hacía nada visible. */
  const run = (action: () => Promise<string | null>, fallback: string, show = setMsg) => async () => {
    show(null);
    try {
      show(await action());
    } catch (e) {
      show(errorText(e, fallback));
    }
  };
  const sendTest = run(async () => {
    const r = await api.pushTest();
    // Los caducados los borra el servidor al enviar.
    void qc.invalidateQueries({ queryKey: ['push-devices'] });
    void checkHere();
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
        <p className="notice">{DEMO ? 'Disponibles con tu cuenta.' : 'Las notificaciones no están disponibles.'}</p>
      ) : !pushSupported() ? (
        !needsHomeScreen() && <p className="muted small">Este navegador no admite notificaciones. Prueba con Chrome, Edge o Safari actualizados.</p>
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
                  aria-label={`Quitar «${d.label ?? d.endpointHost}», desde el ${new Date(d.createdAt).toLocaleDateString('es-ES')}`}
                  onClick={run(async () => {
                    await removePushDevice(d.id);
                    if (native && accountId) await noteDeviceRemoved(accountId).catch(() => false);
                    await qc.invalidateQueries({ queryKey: ['push-devices'] });
                    setHere((await activeSubscription())?.endpoint ?? null);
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
      <Row label="En zona de compra">
        <Switch label="Avisar en zona de compra" checked={n.reached} onChange={(v) => setBuy('reached', v)} />
      </Row>
      <Row label="Muy cerca de la compra">
        <Switch label="Avisar muy cerca de la compra" checked={n.near} onChange={(v) => setBuy('near', v)} />
      </Row>
      <Row label="Órdenes de compra">
        <Switch label="Avisar de órdenes de compra" checked={n.orders} onChange={(v) => setBuy('orders', v)} />
      </Row>
      <Row label="En zona de venta">
        <Switch label="Avisar en zona de venta" checked={n.sellReached ?? n.reached} onChange={(v) => set('sellReached', v)} />
      </Row>
      <Row label="Muy cerca de la venta">
        <Switch label="Avisar muy cerca de la venta" checked={n.sellNear ?? n.near} onChange={(v) => set('sellNear', v)} />
      </Row>
      <Row label="Órdenes de venta">
        <Switch label="Avisar de órdenes de venta" checked={n.sellOrders ?? n.orders} onChange={(v) => set('sellOrders', v)} />
      </Row>

      <h4 className="settings-sub">Cuándo</h4>
      <Row label="No avisar en fin de semana">
        <Switch label="Saltar fin de semana" checked={n.skipWeekends} onChange={(v) => set('skipWeekends', v)} />
      </Row>
      <Row stacked label="Horas de silencio" info="Hora de España. Lo que pase en ese tramo se avisa al terminar.">
        <span className="input-suffix">
          <Switch label="Horas de silencio" checked={n.quietHours} onChange={(v) => set('quietHours', v)} />
          <input type="time" aria-label="Silencio desde" value={n.quietFrom} disabled={!n.quietHours} onChange={(e) => set('quietFrom', e.target.value)} />
          a
          <input type="time" aria-label="Silencio hasta" value={n.quietTo} disabled={!n.quietHours} onChange={(e) => set('quietTo', e.target.value)} />
        </span>
      </Row>
      <Row label="Resumen diario">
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
          }, 'No se pudo comprobar. Vuelve a intentarlo.', setChecked)}
        >
          Comprobar ahora
        </button>
      </div>
      {checked && <p ref={checkedRef} className="small" role="status" style={{ scrollMarginBottom: 12 }}>{checked}</p>}
    </>
  );
}
