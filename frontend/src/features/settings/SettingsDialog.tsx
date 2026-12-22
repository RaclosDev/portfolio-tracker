import { invalidateUserData } from '@/api/bootstrap.ts';
import {
  COLOR_DEFS,
  DEFAULT_COLORS,
  DEFAULT_SETTINGS,
  DEFAULT_STATUS_NAMES,
  DEFAULT_TAG_NAMES,
  STATUS_DEFS,
  TAG_DEFS,
  type Backup,
  type ColorKey,
  type Colors,
  type Settings,
  type StatusNames,
  type TagNames,
  type WatchList,
} from '@/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, DEMO, downloadFile, reloadSession } from '../../api/client.ts';
import { GoogleSignInButton } from '../auth/GoogleSignInButton.tsx';
import { buildModel } from '../cartera/model.ts';
import { useImportBackup, useListMutations, useUpdateSettings } from '../../api/hooks.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { fetchHealthDetail, healthQuery } from '../../components/healthQuery.ts';
import { confirmAction, errorText, formError, toast, toastError } from '../../components/feedback.tsx';
import { usePrompt } from '../../components/usePrompt.tsx';
import { exportExcel, readSpreadsheet, type ReadSheet } from '../../lib/excel.ts';
import { parseDecimal } from '../../lib/format.ts';
import { disablePush } from '../../lib/push.ts';
import { forgetNativeDevice } from '../../lib/nativePush.ts';
import { ImportDialog } from '../import/ImportDialog.tsx';
import { BandsEditor } from './BandsEditor.tsx';
import { deleteListMessage } from './deleteListMessage.ts';
import { NotificationsPanel } from './NotificationsPanel.tsx';
import { ConfirmIdentityDialog } from './ConfirmIdentityDialog.tsx';
import { ChangePassword } from './ChangePassword.tsx';
import { DeleteAccount } from './DeleteAccount.tsx';
import { PasskeySettings } from './PasskeySettings.tsx';
import { AppLockSettings } from './AppLockSettings.tsx';
import { WidgetSettings } from './WidgetSettings.tsx';
import { saveLock } from '../../lib/appLock.ts';
import { androidWidgetAvailable } from '../../lib/androidApp.ts';
import { applyAppearance, applyColors } from '../../lib/theme.ts';
import { COLUMN_OPTIONS } from '../watchlist/WatchlistTable.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { rotateFullEnabled, setRotateFullEnabled } from '../../lib/chartPrefs.ts';
import { isPrivate, setPrivate, usePrivate } from '../../lib/privacy.ts';

type Section = 'general' | 'estados' | 'etiquetas' | 'tema' | 'columnas' | 'colores' | 'notificaciones' | 'listas' | 'copias' | 'cuenta';

/** Apartados agrupados por para qué sirven, cada uno con su icono para encontrarlo de un vistazo. */
const GROUPS: { title: string; items: { id: Section; label: string; icon: IconName }[] }[] = [
  {
    title: 'Preferencias',
    items: [
      { id: 'general', label: 'General', icon: 'sliders' },
      { id: 'notificaciones', label: 'Notificaciones', icon: 'bell' },
      { id: 'listas', label: 'Listas', icon: 'list' },
    ],
  },
  {
    title: 'Aspecto',
    items: [
      { id: 'tema', label: 'Tema y tamaño', icon: 'sun' },
      { id: 'columnas', label: 'Columnas', icon: 'columns' },
      { id: 'estados', label: 'Estados y umbrales', icon: 'gauge' },
      { id: 'etiquetas', label: 'Etiquetas', icon: 'tag' },
      { id: 'colores', label: 'Colores', icon: 'palette' },
    ],
  },
  {
    title: 'Datos',
    items: [
      { id: 'copias', label: 'Copias y Excel', icon: 'archive' },
      { id: 'cuenta', label: 'Cuenta', icon: 'user' },
    ],
  },
];

/** Los colores de estados y etiquetas se eligen en su propio apartado; aquí quedan los demás. */
const OTHER_COLOR_GROUPS: string[] = [...new Set<string>(COLOR_DEFS.map((c) => c.group))].filter((g) => g !== 'Estados' && g !== 'Etiquetas');
const keysOf = (groups: string[]) => COLOR_DEFS.filter((c) => groups.includes(c.group)).map((c) => c.key);
const pickDefaults = (keys: ColorKey[]) => Object.fromEntries(keys.map((k) => [k, DEFAULT_COLORS[k]])) as Partial<Colors>;

/** Etiquetas de las filas: color y, si lo tiene, nombre. */
const TAG_ROWS: { color: ColorKey; name?: keyof TagNames; label: string; hint: string }[] = [
  { color: 'equity', name: 'equity', label: 'Acción', hint: 'Tipo de valor' },
  { color: 'etf', name: 'etf', label: 'ETF', hint: 'Tipo de valor' },
  { color: 'base', label: 'Divisa base', hint: 'Cotiza en tu divisa' },
  { color: 'fx', label: 'Otra divisa', hint: 'USD, GBP…' },
  { color: 'order', label: 'Orden activa', hint: 'Orden puesta en el banco' },
  { color: 'expired', label: 'Orden caducada', hint: 'Ya pasó su fecha' },
  { color: 'muted', name: 'muted', label: 'Sin avisos', hint: 'Avisos silenciados' },
];

const TAG_CLASS: Partial<Record<ColorKey, string>> = {
  equity: 'badge--equity',
  etf: 'badge--etf',
  fx: 'badge--fx',
  order: 'badge--order',
  expired: 'badge--danger',
  muted: 'badge--muted',
};
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'];

interface Props {
  settings: Settings;
  lists: WatchList[];
  onClose: () => void;
  /** Cierra los ajustes y abre la guía de la sección que se está viendo. */
  onStartTour: () => void;
  /** Apartado con el que se abre (por defecto, General). */
  initialSection?: Section;
}

const APP_ICONS: { id: Settings['appIcon']; label: string }[] = [
  { id: 'ink', label: 'Papel oscuro' },
  { id: 'paper', label: 'Papel claro' },
  { id: 'night', label: 'Noche' },
];

function Row({ label, hint, stacked, children }: { label: string; hint?: string; /** En el móvil, el control debajo del texto. */ stacked?: boolean; children: ReactNode }) {
  return (
    <div className={`setting-row${stacked ? ' setting-row--stacked' : ''}`}>
      <div className="setting-row__label">
        <strong>{label}</strong>
        {hint && <span>{hint}</span>}
      </div>
      <div>{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

function NumberInput({ value, onChange, suffix, label }: { value: string; onChange: (v: string) => void; suffix: string; label: string }) {
  return (
    <span className="input-suffix">
      <input inputMode="decimal" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
      {suffix}
    </span>
  );
}

const str = (n: number) => String(n).replace('.', ',');

export function SettingsDialog({ settings, lists, onClose, onStartTour, initialSection = 'general' }: Props) {
  const [section, setSection] = useState<Section>(initialSection);
  const update = useUpdateSettings();
  const qc = useQueryClient();
  const listsM = useListMutations();
  const importM = useImportBackup();
  const fileRef = useRef<HTMLInputElement>(null);
  const [ask, promptEl] = usePrompt();
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** ID token de Google a la espera de que se confirme la contraseña para vincularlo. */
  const [googleToLink, setGoogleToLink] = useState<string | null>(null);
  const { data: session } = useQuery({
    queryKey: ['session'],
    queryFn: api.session,
    staleTime: Infinity,
  });
  const logout = useMutation({
    /** `everywhere`: en todos los dispositivos. El token de aquí aún vale para quitar los avisos de este. */
    mutationFn: async (everywhere: boolean) => {
      if (everywhere) await api.closeAllSessions();
      await disablePush({ rearm: true }).catch(() => {});
      await forgetNativeDevice();
      // Con todas cerradas ya no queda sesión que cerrar: solo falta olvidar la de este navegador.
      await (everywhere ? api.logout().catch(() => undefined) : api.logout());
      saveLock(null);
      try {
        const registration = await navigator.serviceWorker?.getRegistration('/');
        const notifications = await registration?.getNotifications();
        notifications?.forEach((notification) => notification.close());
      } catch { /* La sesión ya está cerrada aunque el navegador no permita limpiar avisos. */ }
    },
    onSuccess: () => reloadSession(),
  });
  const signOut = async () => {
    setError(null);
    if (await confirmAction({ title: 'Cerrar sesión', message: 'Tendrás que volver a entrar para ver tu lista y tu cartera en este dispositivo. Tus datos se quedan guardados.', confirmLabel: 'Cerrar sesión' })) logout.mutate(false);
  };
  const signOutEverywhere = async () => {
    setError(null);
    if (await confirmAction({
      title: 'Cerrar sesión en todos los dispositivos',
      message: 'También en este: tendrás que volver a entrar. En los demás se cierra en unos 15 minutos como mucho.\n\n' +
        'Si has perdido un móvil, quita además sus avisos en Notificaciones y su llave de acceso aquí, en Cuenta.',
      confirmLabel: 'Cerrar todas',
      danger: true,
    })) logout.mutate(true);
  };
  // «Cerrar sesión» no va en el pie, junto a Cancelar y Guardar (los testers del móvil lo tocaban sin querer): en el
  // escritorio, bajo la cuenta en la columna de apartados, siempre a la vista; en todos, en Cuenta, bajo el correo.
  const logoutButton = (className: string) => (
    <button type="button" className={className} onClick={() => void signOut()} disabled={logout.isPending}>
      <Icon name="logout" size={16} />
      {logout.isPending ? 'Cerrando sesión…' : 'Cerrar sesión'}
    </button>
  );
  const health = useQuery({ ...healthQuery, staleTime: Infinity });
  // El detalle del servidor (memoria, fuentes, vigilante de avisos) solo lo ve la cuenta propietaria, y solo al abrirlo.
  const [statusOpen, setStatusOpen] = useState(false);
  const serverStatus = useQuery({ queryKey: ['health-detail'], queryFn: fetchHealthDetail, enabled: statusOpen, staleTime: 0 });

  // --- Borrador de los ajustes guardados en la base de datos (compartidos entre PCs)
  const [invest, setInvest] = useState(str(settings.defaultInvest));
  const [baseCurrency, setBaseCurrency] = useState(settings.baseCurrency);
  const [refresh, setRefresh] = useState(String(settings.refreshSeconds));
  const [bands, setBands] = useState(settings.bands);
  const [names, setNames] = useState<StatusNames>(settings.statusNames);
  const [tagNames, setTagNames] = useState<TagNames>(settings.tagNames ?? DEFAULT_TAG_NAMES);
  const [blink, setBlink] = useState(settings.blinkReached);
  const [skin, setSkin] = useState(settings.skin ?? 'classic');
  const [theme, setTheme] = useState(settings.theme);
  const [appIcon, setAppIcon] = useState(settings.appIcon ?? 'ink');
  const [density, setDensity] = useState(settings.density);
  const [fontSize, setFontSize] = useState(settings.fontSize);
  const [rotateFull, setRotateFull] = useState(rotateFullEnabled);
  const privateMode = usePrivate();
  const [hidden, setHidden] = useState<string[]>(settings.hiddenColumns);
  const [extra, setExtra] = useState<string[]>(settings.extraColumns ?? []);
  const [colors, setColors] = useState<Colors>({ ...DEFAULT_COLORS, ...settings.colors });

  const setColor = (key: ColorKey, value: string) => setColors((prev) => ({ ...prev, [key]: value }));
  const tagSample = (k: ColorKey): string => {
    if (k === 'equity' || k === 'etf' || k === 'muted') return tagNames[k].trim() || DEFAULT_TAG_NAMES[k];
    if (k === 'base') return baseCurrency;
    if (k === 'fx') return baseCurrency === 'USD' ? 'EUR' : 'USD';
    return k === 'order' ? 'Activa @ 64,20' : 'Caducada';
  };

  // Vista previa en vivo del aspecto; si se cancela, se vuelve a lo guardado.
  const saved = useRef(settings);
  useEffect(() => applyColors(colors), [colors]);
  useEffect(() => applyAppearance({ skin, theme, appIcon, density, fontSize }), [skin, theme, appIcon, density, fontSize]);
  useEffect(
    () => () => {
      applyColors(saved.current.colors);
      applyAppearance(saved.current);
    },
    [],
  );

  // En el móvil las pestañas son una fila que se desliza: la abierta, siempre a la vista.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [section]);

  // --- Avisos (los manda el servidor; valen para todos los dispositivos)
  const [notif, setNotif] = useState(settings.notifications ?? DEFAULT_SETTINGS.notifications);

  // Cambios sin guardar: «Atrás», ✕ y Cancelar preguntan antes de perderlos.
  const formState = JSON.stringify([
    invest, baseCurrency, refresh, bands, names, tagNames, blink, skin, theme, appIcon, density, fontSize, hidden, extra, colors, notif,
  ]);
  const [initialForm] = useState(formState);

  // --- Copias guardadas en el servidor
  const snapshots = useQuery({ queryKey: ['snapshots'], queryFn: api.snapshots, enabled: section === 'copias' });

  const save = async () => {
    setError(null);
    if (!(bands.veryNear <= bands.near && bands.near <= bands.far)) {
      setSection('estados');
      return setError('Los límites tienen que ir de menor a mayor: muy cerca ≤ cerca ≤ lejos.');
    }
    const cleanNames = Object.fromEntries(
      STATUS_DEFS.map(({ key }) => [key, names[key].trim() || DEFAULT_STATUS_NAMES[key]]),
    ) as StatusNames;
    const cleanTags = Object.fromEntries(
      TAG_DEFS.map(({ key }) => [key, tagNames[key].trim() || DEFAULT_TAG_NAMES[key]]),
    ) as TagNames;
    const next: Partial<Settings> = {
      defaultInvest: parseDecimal(invest) ?? settings.defaultInvest,
      baseCurrency,
      refreshSeconds: Math.min(3600, Math.max(15, Math.round(parseDecimal(refresh) ?? settings.refreshSeconds))),
      bands,
      statusNames: cleanNames,
      tagNames: cleanTags,
      blinkReached: blink,
      skin,
      theme,
      appIcon,
      density,
      fontSize,
      notifications: notif,
      hiddenColumns: hidden,
      extraColumns: extra,
      colors,
    };
    try {
      const res = await update.mutateAsync(next);
      saved.current = res;
      onClose();
    } catch (e) {
      setError(formError(e, 'No se pudieron guardar los ajustes.'));
    }
  };

  // --- Excel
  const tableRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState<{ fileName: string; sheets: ReadSheet[] } | null>(null);
  const onExportExcel = async () => {
    setExporting(true);
    setMsg(null);
    try {
      const [views, cartera] = await Promise.all([Promise.all(lists.map((l) => api.watchlist(l.id))), api.portfolio()]);
      if (isPrivate() && !(await confirmAction({
        title: 'Exportar con el modo privado',
        message: 'El Excel es una copia de tus datos y lleva todos los importes, aunque el modo privado esté puesto.',
        confirmLabel: 'Exportar',
      }))) return;
      await exportExcel(views, { valuation: buildModel(cartera).valuation, operations: cartera.operations, instruments: cartera.instruments });
    } catch (e) {
      setMsg(errorText(e, 'No se pudo crear el Excel.'));
    } finally {
      setExporting(false);
    }
  };
  const onPickTable = async (file: File) => {
    setMsg(null);
    try {
      setImporting({ fileName: file.name, sheets: await readSpreadsheet(file) });
    } catch {
      setMsg('No se pudo leer el fichero. Tiene que ser un Excel .xlsx o un CSV.');
    }
  };

  const onImport = async (file: File) => {
    const ok = await confirmAction({
      title: 'Importar copia completa',
      message:
        'Importar REEMPLAZA todas las listas y valores actuales por los del fichero, y también la cartera, los dibujos del gráfico y las preferencias si el fichero los trae.\n\n' +
        'Antes se guarda automáticamente una copia de lo actual en «Copias».',
      confirmLabel: 'Importar y reemplazar',
      danger: true,
    });
    if (!ok) return;
    let copy: Backup;
    try {
      copy = JSON.parse(await file.text()) as Backup;
    } catch {
      return setMsg('El fichero no es una copia válida.');
    }
    try {
      const res = await importM.mutateAsync(copy);
      setMsg(
        `Importadas ${res.lists} listas con ${res.items} valores.` +
          (res.savedTo ? ` Lo que había antes se ha guardado en ${res.savedTo}` : ''),
      );
    } catch (e) {
      // El motivo de verdad (qué falla en la copia, sin conexión…): antes todo era «no es una copia válida».
      setMsg(formError(e, 'No se pudo importar la copia. Vuelve a intentarlo.', true));
    }
  };

  const panels: Record<Section, ReactNode> = {
    general: (
      <>
        <h3>General</h3>
        <p className="intro">Cálculos y actualización de precios. Se guardan con tus datos y valen en todos tus dispositivos.</p>
        <Row label="Importe a invertir por defecto" hint="Se usa en los valores que no tienen un importe propio.">
          <NumberInput label="Importe por defecto" value={invest} onChange={setInvest} suffix={baseCurrency} />
        </Row>
        <Row label="Divisa base" hint="Importes y diferencias se muestran convertidos a esta divisa.">
          <select aria-label="Divisa base" value={baseCurrency} onChange={(e) => setBaseCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Row>
        <Row label="Actualizar cotizaciones cada" hint="Con la web abierta (mínimo 15 s). Los avisos se comprueban como mucho cada minuto.">
          <NumberInput label="Segundos entre actualizaciones" value={refresh} onChange={setRefresh} suffix="segundos" />
        </Row>
        <Row label="Guía de la app" hint="Recorrido por la pantalla que tienes abierta: la lista o la cartera.">
          <button type="button" className="btn" onClick={onStartTour}>Ver la guía</button>
        </Row>
      </>
    ),
    cuenta: (
      <>
        <h3>Cuenta</h3>
        {!session?.user && <p className="intro">No has iniciado sesión.</p>}
        {session?.user && <Row label="Tu cuenta" hint={session.user.email}>
          {session.user.googleLinked ? <span className="muted small">Google vinculado</span>
            : session.googleClientId && <GoogleSignInButton clientId={session.googleClientId} text="signin_with"
              onCredential={(credential) => {
                setError(null);
                setGoogleToLink(credential);
              }}
              onError={() => setError('No se pudo vincular Google.')} />}
          {googleToLink && (
            <ConfirmIdentityDialog
              session={session}
              title="Vincular Google"
              intro="Con Google vinculado se entra en la cuenta sin contraseña. Confirma que eres tú para vincularlo."
              confirmLabel="Vincular"
              busyLabel="Vinculando…"
              onConfirm={async ({ password }) => {
                await api.linkGoogle(googleToLink, password ?? '');
                await qc.invalidateQueries({ queryKey: ['session'] });
              }}
              onClose={() => setGoogleToLink(null)}
            />
          )}
        </Row>}
        {session?.authenticated && <Row label="Cerrar sesión" hint="En este dispositivo. Tus datos se quedan guardados.">
          {logoutButton('btn settings__logout')}
        </Row>}
        {session?.authenticated && !DEMO && <Row label="Todas las sesiones" hint="Para un móvil perdido o un ordenador ajeno en el que entraste.">
          <button type="button" className="btn" onClick={() => void signOutEverywhere()} disabled={logout.isPending}>
            Cerrar sesión en todos los dispositivos
          </button>
        </Row>}
        {session?.user && !DEMO && session.user.hasPassword !== false && <Row label="Contraseña" hint="Al cambiarla se cierran las sesiones de tus otros dispositivos.">
          <ChangePassword email={session.user.email} />
        </Row>}
        {session?.user && !DEMO && <Row label="Llaves de acceso" hint="Entra con Face ID, Touch ID, la huella o Windows Hello, sin escribir la contraseña.">
          <PasskeySettings session={session} />
        </Row>}
        {session?.user && !DEMO && <Row label="Bloquear la app" hint="Pide la huella, la cara o el PIN al abrirla y al volver a ella. Solo en este dispositivo.">
          <AppLockSettings account={session.user.id} />
        </Row>}
        {session?.user && !DEMO && androidWidgetAvailable() && <Row label="Widget" hint="El valor de tu cartera en la pantalla de inicio, a la vista de quien mire el móvil. Se desconecta al cerrar sesión.">
          <WidgetSettings />
        </Row>}
        {session?.user && !DEMO && <Row label="Borrar la cuenta" hint="Borra la cuenta y todos sus datos de forma definitiva.">
          <DeleteAccount session={session} />
        </Row>}
      </>
    ),
    estados: (
      <>
        <h3>Estados y umbrales</h3>
        <p className="intro">
          Cada uno de tus precios se marca con un estado según cuánto le falta a la cotización para llegar: caer, en los de
          compra; subir, en los de venta. Se usa en los colores de la tabla, los filtros y las notificaciones.
        </p>
        <BandsEditor bands={bands} names={names} onBands={setBands} onNames={setNames} colors={colors} onColor={setColor} />
        <button
          type="button"
          className="btn btn--small btn--ghost settings__reset"
          onClick={() => {
            setBands(DEFAULT_SETTINGS.bands);
            setNames(DEFAULT_STATUS_NAMES);
            setColors((c) => ({ ...c, ...pickDefaults(keysOf(['Estados'])) }));
          }}
        >
          <Icon name="reset" size={14} /> Restablecer: 5 · 10 · 20 % y los nombres y colores de serie
        </button>
        <Row label="Parpadear los valores en zona de compra" hint="Para que no se te pasen. Se desactiva si Windows tiene reducidas las animaciones.">
          <Switch label="Parpadeo" checked={blink} onChange={setBlink} />
        </Row>
      </>
    ),
    etiquetas: (
      <>
        <h3>Etiquetas</h3>
        <p className="intro">
          Las marcas pequeñas junto a cada valor. Pulsa una en la tabla para ver solo esos valores. Puedes cambiar el color
          de todas y el nombre de las que no son una divisa.
        </p>
        <div className="tag-rows">
          {TAG_ROWS.map((t) => (
            <div key={t.color} className="tag-row">
              <input
                type="color"
                className="tag-row__color"
                aria-label={`Color de la etiqueta «${t.label}»`}
                title="Cambiar el color"
                value={colors[t.color]}
                onChange={(e) => setColor(t.color, e.target.value)}
              />
              <span className="tag-row__label">
                {t.label}
                <small>{t.hint}</small>
              </span>
              {t.name ? (
                <input
                  type="text"
                  className="tag-row__name"
                  aria-label={`Nombre de la etiqueta «${t.label}»`}
                  maxLength={16}
                  value={tagNames[t.name]}
                  placeholder={DEFAULT_TAG_NAMES[t.name]}
                  onChange={(e) => setTagNames((n) => ({ ...n, [t.name!]: e.target.value }))}
                />
              ) : (
                <span />
              )}
              <span className={`badge ${TAG_CLASS[t.color] ?? ''}`}>{tagSample(t.color)}</span>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => {
            setTagNames(DEFAULT_TAG_NAMES);
            setColors((c) => ({ ...c, ...pickDefaults(keysOf(['Etiquetas'])) }));
          }}
        >
          Volver a los nombres y colores de serie
        </button>
      </>
    ),
    tema: (
      <>
        <h3>Tema y tamaño</h3>
        <p className="intro">Los cambios se ven al momento; si cancelas, se deshacen.</p>
        <Row label="Estilo">
          <select aria-label="Estilo" value={skin} onChange={(e) => setSkin(e.target.value as Settings['skin'])}>
            <option value="classic">Clásico</option>
            <option value="paper">Papel</option>
          </select>
        </Row>
        <Row label="Tema">
          <select aria-label="Tema"value={theme} onChange={(e) => setTheme(e.target.value as Settings['theme'])}>
            <option value="system">Como el dispositivo</option>
            <option value="light">Claro</option>
            <option value="dark">Oscuro</option>
          </select>
        </Row>
        <Row label="Icono" stacked hint="El de la pestaña y el de «Añadir a pantalla de inicio».">
          <div className="icon-picker" role="radiogroup" aria-label="Icono">
            {APP_ICONS.map((i) => (
              <label key={i.id} className="icon-picker__opt">
                <input type="radio" name="appIcon" value={i.id} checked={appIcon === i.id} onChange={() => setAppIcon(i.id)} />
                <img src={`/icons/${i.id}.svg`} alt="" width={36} height={36} />
                <span>{i.label}</span>
              </label>
            ))}
          </div>
        </Row>
        <Row label="Densidad de la tabla">
          <select aria-label="Densidad" value={density} onChange={(e) => setDensity(e.target.value as Settings['density'])}>
            <option value="compact">Compacta</option>
            <option value="normal">Normal</option>
            <option value="comfortable">Amplia</option>
          </select>
        </Row>
        <Row label="Tamaño de letra">
          <select aria-label="Tamaño de letra" value={fontSize} onChange={(e) => setFontSize(e.target.value as Settings['fontSize'])}>
            <option value="small">Pequeña</option>
            <option value="normal">Normal</option>
            <option value="large">Grande</option>
            <option value="xlarge">Muy grande</option>
          </select>
        </Row>
        <Row label="Modo privado" hint="Oculta tus importes y cuántas acciones tienes; deja los % y los precios. Solo en este dispositivo; también con el ojo de arriba.">
          <label className="check">
            <input type="checkbox" checked={privateMode} onChange={(e) => setPrivate(e.target.checked)} />{' '}
            Ocultar mis importes
          </label>
        </Row>
        <Row label="Gráfico al girar el móvil" hint="Solo en este dispositivo y se guarda al momento.">
          <label className="check">
            <input
              type="checkbox"
              checked={rotateFull}
              onChange={(e) => { setRotateFull(e.target.checked); setRotateFullEnabled(e.target.checked); }}
            />{' '}
            Pantalla completa al girar con el gráfico a la vista
          </label>
        </Row>
      </>
    ),
    columnas: (
      <>
        <h3>Columnas</h3>
        <p className="intro">Qué columnas se ven en la tabla de cada lista.</p>
        <div className="setting-row" style={{ display: 'block' }}>
          <div className="setting-row__label">
            <strong>Columnas visibles</strong>
            <span>Desmarca las que no uses. «Valor» siempre se muestra.</span>
          </div>
          <div className="columns-grid">
            {COLUMN_OPTIONS.filter((c) => !c.optional).map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={!hidden.includes(c.id)}
                  onChange={(e) => setHidden((h) => (e.target.checked ? h.filter((x) => x !== c.id) : [...h, c.id]))}
                />
                {c.label}
              </label>
            ))}
          </div>
        </div>
        <div className="setting-row" style={{ display: 'block' }}>
          <div className="setting-row__label">
            <strong>Columnas de datos</strong>
            <span>Opcionales, vienen de Yahoo Finance y se renuevan cada 12 h. Los ETF no suelen tenerlos.</span>
          </div>
          <div className="columns-grid">
            {COLUMN_OPTIONS.filter((c) => c.optional).map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={extra.includes(c.id)}
                  onChange={(e) => setExtra((x) => (e.target.checked ? [...x, c.id] : x.filter((y) => y !== c.id)))}
                />
                {c.label}
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => {
            setHidden([]);
            setExtra([]);
          }}
        >
          Volver a las columnas de serie
        </button>
      </>
    ),
    colores: (
      <>
        <h3>Colores</h3>
        <p className="intro">
          Los de los estados y las etiquetas se cambian en sus apartados. La app ajusta fondos y textos para que se lean
          bien en claro y oscuro.
        </p>
        <div className="color-groups" style={{ marginTop: 10 }}>
          {OTHER_COLOR_GROUPS.map((group) => (
            <div key={group} className="color-group">
              <h4>{group}</h4>
              <div className="color-grid">
                {COLOR_DEFS.filter((c) => c.group === group).map((c) => (
                  <label key={c.key} className="color-field">
                    <input type="color" value={colors[c.key]} onChange={(e) => setColor(c.key, e.target.value)} />
                    {c.label}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="color-preview" aria-label="Vista previa">
          <span className="delta up">+1,25 %</span>
          <span className="delta down">-0,80 %</span>
          <span className="spacer" />
          <button
            type="button"
            className="btn btn--small btn--ghost"
            onClick={() => setColors((c) => ({ ...c, ...pickDefaults(keysOf(OTHER_COLOR_GROUPS)) }))}
          >
            Volver a los colores de serie
          </button>
        </div>
      </>
    ),
    notificaciones: (
      <NotificationsPanel
        value={notif}
        onChange={setNotif}
        Row={Row}
        Switch={Switch}
      />
    ),
    listas: (
      <>
        <h3>Listas</h3>
        <p className="intro">También puedes crear una desde el selector de listas, con «+ Nueva lista…».</p>
        <ul className="list-admin">
          {lists.map((l) => (
            <li key={l.id}>
              <span>
                {l.name} <span className="muted">({l.itemCount})</span>
              </span>
              <span className="list-admin__actions">
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={async () => {
                    const name = await ask('Renombrar lista', 'Nuevo nombre', l.name, 'Renombrar');
                    if (name) listsM.rename.mutate({ id: l.id, name }, { onError: toastError('No se pudo renombrar la lista.') });
                  }}
                >
                  Renombrar
                </button>
                <button
                  type="button"
                  className="btn btn--small btn--danger-ghost"
                  disabled={lists.length <= 1}
                  onClick={async () => {
                    const ok = await confirmAction({
                      title: 'Borrar lista',
                      message: deleteListMessage(l.name, l.itemCount),
                      confirmLabel: 'Borrar lista',
                      danger: true,
                    });
                    if (!ok) return;
                    listsM.remove.mutate(l.id, {
                      onSuccess: () => toast(`Lista «${l.name}» borrada.`),
                      onError: toastError('No se pudo borrar la lista.'),
                    });
                  }}
                >
                  Borrar
                </button>
              </span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn btn--small"
          disabled={listsM.create.isPending}
          onClick={async () => {
            const name = await ask('Nueva lista', 'Nombre de la lista', '', 'Crear lista');
            if (name) listsM.create.mutate(name, { onSuccess: () => toast(`Lista «${name}» creada.`), onError: toastError('No se pudo crear la lista.') });
          }}
        >
          Nueva lista
        </button>
      </>
    ),
    copias: (
      <>
        <h3>Copias de seguridad y Excel</h3>
        <p className="intro">
          Cada día en que cambia algo se guarda una copia completa en el servidor (listas, cartera, ajustes, dibujos del
          gráfico y preferencias), y otra antes de cada importación. También puedes descargar tus datos a un fichero o
          cargar uno.
        </p>
        <div className="info-head">
          <h4 className="settings-sub">Excel</h4>
          <InfoTip label="Qué hace exportar e importar Excel">
            Exporta todas las listas y la cartera a un .xlsx (filas amarillas con orden puesta, en azul las de otra divisa). Al
            importar un Excel o CSV se añaden o actualizan valores en la lista que elijas, sin borrar nada.
          </InfoTip>
        </div>
        <div className="row-actions" style={{ justifyContent: 'flex-start', marginBottom: 18 }}>
          <button type="button" className="btn" onClick={onExportExcel} disabled={exporting}>
            {exporting ? 'Preparando…' : 'Exportar a Excel'}
          </button>
          <button type="button" className="btn" onClick={() => tableRef.current?.click()}>
            Importar desde Excel o CSV…
          </button>
          <input
            ref={tableRef}
            type="file"
            accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onPickTable(f);
              e.target.value = '';
            }}
          />
        </div>
        <h4 className="settings-sub">Copias en el servidor</h4>
        {snapshots.isPending && <p className="muted small">Cargando…</p>}
        {snapshots.data?.length === 0 && <p className="muted small">Aún no hay copias: la primera se hace hoy.</p>}
        {snapshots.data && snapshots.data.length > 0 && (
          <ul className="list-admin snapshot-list">
            {snapshots.data.slice(0, 10).map((c) => (
              <li key={c.id}>
                <span>
                  {new Date(c.createdAt).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}
                  <span className="muted small">
                    {' '}
                    · {c.reason} · {c.items} valores{c.operations ? `, ${c.operations} operaciones de cartera` : ''}
                  </span>
                </span>
                <span className="list-admin__actions">
                  <button type="button" className="btn btn--small"
                    onClick={() => void downloadFile(`/api/snapshots/${c.id}`, `copia-${c.id}.json`).catch(toastError('No se pudo descargar la copia.'))}>
                    Descargar
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={async () => {
                      const ok = await confirmAction({
                        title: 'Restaurar copia',
                        message: 'Restaurar esta copia REEMPLAZA las listas, valores y cartera actuales, y también los dibujos del gráfico y las preferencias si la copia los trae (las copias antiguas no los llevan). Antes se guarda una copia de lo actual.',
                        confirmLabel: 'Restaurar',
                        danger: true,
                      });
                      if (!ok) return;
                      try {
                        const r = await api.restoreSnapshot(c.id);
                        await invalidateUserData(qc);
                        setMsg(`Restaurada: ${r.lists} listas, ${r.items} valores y ${r.operations} operaciones de cartera.`);
                      } catch (e) {
                        toastError('No se pudo restaurar la copia.')(e);
                      }
                    }}
                  >
                    Restaurar
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <h4 className="settings-sub">Copia completa (JSON)</h4>
        <div className="row-actions">
          {!DEMO && <button type="button" className="btn"
            onClick={() => void downloadFile('/api/backup', 'cartera-backup.json').catch(toastError('No se pudo exportar la copia.'))}>
            Exportar JSON
          </button>}
          <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={importM.isPending}>
            Importar JSON…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImport(f);
              e.target.value = '';
            }}
          />
        </div>
        {msg && section === 'copias' && (
          <p className="small" role="status">
            {msg}
          </p>
        )}
        <p className="muted small" style={{ marginTop: 18 }}>
          Versión: {health.data?.version ?? '–'}
        </p>
        {health.data?.detailAvailable && (
          <details className="muted small" onToggle={(e) => setStatusOpen(e.currentTarget.open)}>
            <summary>Estado del servidor</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {serverStatus.data
                ? JSON.stringify(serverStatus.data, null, 2)
                : serverStatus.isError ? 'No se pudo leer el estado del servidor.' : 'Cargando…'}
            </pre>
          </details>
        )}
      </>
    ),
  };

  return (
    <Dialog
      title="Ajustes"
      onClose={onClose}
      dirty={formState !== initialForm}
      className="dialog--settings"
      footer={
        <>
          {(error || logout.isError) && (
            <span className="settings__footer-error error-text small" role="alert">
              {logout.isError ? errorText(logout.error, 'No se pudo cerrar la sesión. Vuelve a intentarlo.') : error}
            </span>
          )}
          <div className="settings__footer-actions">
            <button type="button" className="btn" data-cancel onClick={onClose}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                logout.reset();
                void save();
              }}
              disabled={update.isPending || logout.isPending}
            >
              Guardar
            </button>
          </div>
        </>
      }
    >
      <div className="settings">
        <nav ref={navRef} className="settings__nav" aria-label="Categorías de ajustes">
          {session?.user && (
            <button
              type="button"
              className="settings__account"
              onClick={() => {
                setSection('cuenta');
                setMsg(null);
              }}
            >
              <span className="settings__avatar" aria-hidden>{session.user.email.charAt(0).toUpperCase()}</span>
              <span className="settings__account-text">
                <span className="settings__account-email">{session.user.email}</span>
                <span className="settings__account-sub">Tu cuenta</span>
              </span>
            </button>
          )}
          {session?.authenticated && logoutButton('settings__nav-logout')}
          {GROUPS.map((g) => (
            <div key={g.title} className="settings__group" role="group" aria-label={g.title}>
              <span className="settings__group-title" aria-hidden>{g.title}</span>
              {g.items.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={section === s.id ? 'page' : undefined}
                  onClick={() => {
                    setSection(s.id);
                    setMsg(null);
                  }}
                >
                  <Icon name={s.icon} size={16} />
                  {s.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="settings__panel">{panels[section]}</div>
      </div>
      {promptEl}
      {importing && (
        <ImportDialog
          fileName={importing.fileName}
          sheets={importing.sheets}
          lists={lists}
          defaultListId={Number(localStorage.getItem('watchlist.listId')) || null}
          defaultInvest={settings.defaultInvest}
          onClose={() => setImporting(null)}
          onDone={(_listId, message) => {
            setImporting(null);
            setMsg(message);
          }}
        />
      )}
    </Dialog>
  );
}
