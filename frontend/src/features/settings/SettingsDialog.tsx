import { understood } from '../../lib/typedNumber.ts';
import { reloadRestored } from '@/api/bootstrap.ts';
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
import { flushSync } from 'react-dom';
import { cardsAfter, type ExtraCards } from '../cartera/extraCards.ts';
import { useExtraCards } from '../cartera/useExtraCards.ts';
import { api, DEMO, downloadFile, isUnconfirmed } from '../../api/client.ts';
import { GoogleSignInButton } from '../auth/GoogleSignInButton.tsx';
import { buildModel } from '../cartera/model.ts';
import { keys as queryKeys, useImportBackup, useListMutations, useSession, useUpdateSettings } from '../../api/hooks.ts';
import { BackClose } from '../../components/backClose.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { fetchHealthDetail, healthQuery } from '../../components/healthQuery.ts';
import { confirmAction, formError, toast, toastError } from '../../components/feedback.tsx';
import { askDiscard, hasUnsaved } from '../../components/unsaved.ts';
import { usePrompt } from '../../components/usePrompt.tsx';
import { exportExcel, readSpreadsheet, type ReadSheet } from '../../lib/excel.ts';
import { decodeCsv } from '../../lib/importTable.ts';
import { parseDecimal, parseMoney } from '../../lib/format.ts';
import { savedInTime } from '../../lib/saving.ts';
import { signOut as signOutHere } from '../../lib/signOut.ts';
import { ImportDialog } from '../import/ImportDialog.tsx';
import { BandsEditor } from './BandsEditor.tsx';
import { deleteListMessage } from './deleteListMessage.ts';
import { rebaseForm, settingsPatch, settleForm, toForm, type SettingsForm } from './settingsForm.ts';
import { NotificationsPanel } from './NotificationsPanel.tsx';
import { ConfirmIdentityDialog } from './ConfirmIdentityDialog.tsx';
import { ChangePassword } from './ChangePassword.tsx';
import { DeleteAccount } from './DeleteAccount.tsx';
import { PasskeySettings } from './PasskeySettings.tsx';
import { AppLockSettings } from './AppLockSettings.tsx';
import { WidgetSettings } from './WidgetSettings.tsx';
import { androidWidgetAvailable } from '../../lib/androidApp.ts';
import { applyAppearance, applyColors } from '../../lib/theme.ts';
import { COLUMN_OPTIONS } from '../watchlist/WatchlistTable.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { rotateFullEnabled, setRotateFullEnabled } from '../../lib/chartPrefs.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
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

const labelOf = (id: Section) => GROUPS.flatMap((g) => g.items).find((i) => i.id === id)!.label;

/** Los colores de estados y etiquetas se eligen en su propio apartado; aquí quedan los demás. */
const OTHER_COLOR_GROUPS: string[] = [...new Set<string>(COLOR_DEFS.map((c) => c.group))].filter((g) => g !== 'Estados' && g !== 'Etiquetas');
const keysOf = (groups: string[]) => COLOR_DEFS.filter((c) => groups.includes(c.group)).map((c) => c.key);
const pickDefaults = (keys: ColorKey[]) => Object.fromEntries(keys.map((k) => [k, DEFAULT_COLORS[k]])) as Partial<Colors>;

/** Etiquetas de las filas: color y, si lo tiene, nombre. */
const TAG_ROWS: { color?: ColorKey; name?: keyof TagNames; label: string; hint: string }[] = [
  // Las acciones no llevan etiqueta en las listas (es lo normal): el nombre sale en los filtros.
  { name: 'equity', label: 'Acción', hint: '' },
  { color: 'etf', name: 'etf', label: 'ETF', hint: '' },
  { color: 'base', label: 'Divisa base', hint: '' },
  { color: 'fx', label: 'Otra divisa', hint: 'USD, GBP…' },
  { color: 'order', label: 'Orden activa', hint: 'Orden puesta en el banco' },
  { color: 'expired', label: 'Orden caducada', hint: '' },
  { color: 'muted', name: 'muted', label: 'Sin avisos', hint: '' },
];

const TAG_CLASS: Partial<Record<ColorKey, string>> = {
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
  /** Apartado con el que se abre. Sin él, General en el escritorio y la lista de apartados en el móvil. */
  initialSection?: Section;
}

function Row({ label, hint, info, stacked, children }: {
  label: string; hint?: string; /** Lo que hace falta saber pero no leer cada vez: tras una (i). */ info?: string;
  /** En el móvil, el control debajo del texto. */ stacked?: boolean; children: ReactNode;
}) {
  return (
    <div className={`setting-row${stacked ? ' setting-row--stacked' : ''}`}>
      <div className="setting-row__label">
        <strong>{label}{info && <>{' '}<InfoTip label={`Más sobre «${label}»`}>{info}</InfoTip></>}</strong>
        {hint && <span>{hint}</span>}
      </div>
      <div>{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

function NumberInput({ value, onChange, suffix, label, own }: { /** Un importe tuyo: el modo privado lo tapa. */ own?: boolean; value: string; onChange: (v: string) => void; suffix: string; label: string }) {
  const hidden = usePrivate() && own;
  const seen = !hidden && understood(value, (own ? parseMoney : parseDecimal)(value));
  return (
    <span className="input-suffix">
      <input inputMode="decimal" aria-label={label} data-private={hidden || undefined} value={value} onChange={(e) => onChange(e.target.value)} />
      {suffix}
      {seen && <span className="field__help field__seen num" aria-live="polite">{seen}</span>}
    </span>
  );
}

/** Copias que se ven de entrada y las que añade cada «Ver más». */
const COPIES_PAGE = 10;
const copyDate = (at: string) => new Date(at).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function SettingsDialog({ settings, lists, onClose, onStartTour, initialSection }: Props) {
  const [section, setSection] = useState<Section>(initialSection ?? 'general');
  // En el móvil no caben las dos columnas: primero la lista de apartados y, al tocar uno, su pantalla.
  const mobile = useMedia(MOBILE);
  const [inside, setInside] = useState(!!initialSection);
  // Las columnas son de la tabla: en el móvil cada valor es una fila fija.
  const phone = mobile;
  const listOnly = mobile && !inside;
  const update = useUpdateSettings();
  const qc = useQueryClient();
  const listsM = useListMutations();
  const importM = useImportBackup();
  const fileRef = useRef<HTMLInputElement>(null);
  const [ask, promptEl] = usePrompt();
  const [copiesShown, setCopiesShown] = useState(COPIES_PAGE);
  const [error, setError] = useState<string | null>(null);
  /** ID token de Google a la espera de que se confirme la contraseña para vincularlo. */
  const [googleToLink, setGoogleToLink] = useState<string | null>(null);
  const { data: session } = useSession();
  const logout = useMutation({ mutationFn: (everywhere: boolean) => signOutHere({ everywhere }) });
  /** Antes de cerrar y una sola pregunta: con algo sin guardar (aquí o en la ficha de debajo), la de descartarlo. */
  /** Esperando a que se guarde lo que falta antes de salir. */
  const [settling, setSettling] = useState(false);
  const confirmSignOut = async (ask: { title: string; message: string; confirmLabel: string; danger?: boolean }) => {
    setSettling(true);
    const saved = await savedInTime().finally(() => setSettling(false));
    if (saved && !hasUnsaved()) return confirmAction(ask);
    const lost = 'Hay cambios sin guardar que se perderán.';
    return askDiscard({ message: ask.danger ? `${lost}\n\n${ask.message}` : lost, confirmLabel: ask.confirmLabel });
  };
  const signOut = async () => {
    setError(null);
    if (await confirmSignOut({ title: 'Cerrar sesión', message: 'Tendrás que volver a entrar para ver tu lista y tu cartera en este dispositivo. Tus datos se quedan guardados.', confirmLabel: 'Cerrar sesión' })) logout.mutate(false);
  };
  const signOutEverywhere = async () => {
    setError(null);
    if (await confirmSignOut({
      title: 'Cerrar sesión en todos los dispositivos',
      message: 'También en este: tendrás que volver a entrar. En los demás se cierra en unos 15 minutos como mucho.\n\n' +
        'Si has perdido un móvil, quita además los avisos de su navegador en Notificaciones y su llave de acceso aquí, en Cuenta.',
      confirmLabel: 'Cerrar todas',
      danger: true,
    })) logout.mutate(true);
  };
  const health = useQuery({ ...healthQuery, staleTime: Infinity });
  // El detalle del servidor (memoria, fuentes, vigilante de avisos) solo lo ve la cuenta propietaria, y solo al abrirlo.
  const [statusOpen, setStatusOpen] = useState(false);
  const serverStatus = useQuery({ queryKey: ['health-detail'], queryFn: fetchHealthDetail, enabled: statusOpen, staleTime: 0 });

  // --- Borrador de los ajustes guardados en la base de datos (compartidos entre PCs)
  /** Lo guardado sobre lo que está el formulario: lo distinto es lo que falta por guardar. */
  const [base, setBase] = useState(settings);
  const [invest, setInvest] = useState(() => toForm(settings).invest);
  const [baseCurrency, setBaseCurrency] = useState(settings.baseCurrency);
  const [refresh, setRefresh] = useState(String(settings.refreshSeconds));
  const [bands, setBands] = useState(settings.bands);
  /** Un umbral a medio escribir: se aplica al salir de su campo, pero ya cuenta como cambio. */
  const [typing, setTyping] = useState(false);
  const [names, setNames] = useState<StatusNames>(settings.statusNames);
  const [tagNames, setTagNames] = useState<TagNames>(settings.tagNames ?? DEFAULT_TAG_NAMES);
  const [blink, setBlink] = useState(settings.blinkReached);
  const [theme, setTheme] = useState(settings.theme);
  const [density, setDensity] = useState(settings.density);
  const [fontSize, setFontSize] = useState(settings.fontSize);
  const [rotateFull, setRotateFull] = useState(rotateFullEnabled);
  const privateMode = usePrivate();
  const [hidden, setHidden] = useState<string[]>(settings.hiddenColumns);
  const [extra, setExtra] = useState<string[]>(settings.extraColumns ?? []);
  const [colors, setColors] = useState<Colors>({ ...DEFAULT_COLORS, ...settings.colors });

  const setColor = (key: ColorKey, value: string) => setColors((prev) => ({ ...prev, [key]: value }));
  const tagSample = (k: ColorKey): string => {
    if (k === 'etf' || k === 'muted') return tagNames[k].trim() || DEFAULT_TAG_NAMES[k];
    if (k === 'base') return baseCurrency;
    if (k === 'fx') return baseCurrency === 'USD' ? 'EUR' : 'USD';
    return k === 'order' ? 'Compra @ 64,20' : 'Caducada';
  };

  // Vista previa en vivo del aspecto; si se cancela, se vuelve a lo guardado.
  const saved = useRef(settings);
  // Con `base`: si llegan otros ajustes, la app pone los suyos y hay que volver a poner los que se están probando.
  useEffect(() => applyColors(colors), [colors, base]);
  useEffect(() => applyAppearance({ theme, density, fontSize }), [theme, density, fontSize, base]);
  useEffect(
    () => () => {
      applyColors(saved.current.colors);
      applyAppearance(saved.current);
    },
    [],
  );

  const openSection = (id: Section) => {
    setSection(id);
    setInside(true);
  };
  // Al entrar en un apartado o volver a la lista desaparece lo que tenía el foco: pasa al título o al apartado dejado.
  const navRef = useRef<HTMLElement>(null);
  const wasInside = useRef(inside);
  useEffect(() => {
    if (wasInside.current === inside) return;
    wasInside.current = inside;
    if (!mobile) return;
    if (inside) document.querySelector<HTMLElement>('.dialog--settings .dialog__header > h2')?.focus({ preventScroll: true });
    else navRef.current?.querySelector<HTMLElement>(`[data-section="${section}"]`)?.focus();
  }, [inside, mobile, section]);

  // --- Avisos (los manda el servidor; valen para todos los dispositivos)
  const [notif, setNotif] = useState(settings.notifications ?? DEFAULT_SETTINGS.notifications);

  // --- Tarjetas opcionales del Resumen (van con las preferencias de la cuenta)
  const savedCards = useExtraCards();
  const [cardsDraft, setCardsDraft] = useState<Partial<ExtraCards>>({});
  const cards: ExtraCards = { wealth: cardsDraft.wealth ?? savedCards.wealth, targets: cardsDraft.targets ?? savedCards.targets };
  // Sin las preferencias de la cuenta no se sabe cómo están: ni se enseñan como apagadas ni se guardan.
  const cardsChanged = savedCards.ready && (cards.wealth !== savedCards.wealth || cards.targets !== savedCards.targets);

  // Cambios sin guardar: «Atrás», ✕ y Cancelar preguntan antes de perderlos.
  const form = settleForm({
    invest, baseCurrency, refresh, bands, names, tagNames, blink, theme, density, fontSize, hidden, extra, colors, notif,
  }, toForm(base));
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(base)) || cardsChanged || typing;
  const load = (s: Settings, f: SettingsForm) => {
    saved.current = s;
    setBase(s);
    setInvest(f.invest); setBaseCurrency(f.baseCurrency); setRefresh(f.refresh); setBands(f.bands); setNames(f.names);
    setTagNames(f.tagNames); setBlink(f.blink); setTheme(f.theme);
    setDensity(f.density); setFontSize(f.fontSize); setHidden(f.hidden); setExtra(f.extra); setColors(f.colors); setNotif(f.notif);
  };
  // Los de la caché pueden ser de antes de un cambio hecho en otro dispositivo: se piden al abrir.
  useEffect(() => { void qc.refetchQueries({ queryKey: queryKeys.settings }); }, [qc]);
  /** Restaurar o importar se quedó sin respuesta: si al volver a pedirlos los ajustes son otros, se restauró y son los que valen. */
  const unsure = useRef(false);
  useEffect(() => {
    if (settings === base) return;
    load(settings, unsure.current ? toForm(settings) : rebaseForm(form, toForm(base), toForm(settings)));
    if (unsure.current) setCardsDraft({});
    unsure.current = false;
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const startTour = async () => {
    if (!dirty || (await askDiscard())) onStartTour();
  };
  /** Tras restaurar una copia, el formulario pasa a lo restaurado: con lo de antes, «Guardar» lo deshacía sin avisar. */
  const loadRestored = async () => {
    const s = await qc.fetchQuery({ queryKey: queryKeys.settings, queryFn: api.settings, staleTime: 0 }).catch(() => null);
    // La copia ya está restaurada: sin sus ajustes, se arranca de nuevo antes que enseñar los de antes.
    if (!s) return window.location.reload();
    load(s, toForm(s));
    setCardsDraft({});
  };

  // --- Copias guardadas en el servidor
  const [restoring, setRestoring] = useState<number | null>(null);
  const snapshots = useQuery({ queryKey: ['snapshots'], queryFn: api.snapshots, enabled: section === 'copias' });

  /** El botón pulsado se desactiva mientras trabaja y perdía el foco: al terminar, vuelve a él o al título si ya no está. */
  const refocus = (button: HTMLElement | null) => requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    if (button?.isConnected) button.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>('.dialog--settings .dialog__header > h2')?.focus({ preventScroll: true });
  });

  /** Campo que no deja guardar (su `aria-label`): el foco va a él cuando su apartado ya está a la vista. */
  const [focusOn, setFocusOn] = useState<{ label: string } | null>(null);
  useEffect(() => {
    if (focusOn) document.querySelector<HTMLElement>(`.dialog--settings [aria-label="${focusOn.label}"]`)?.focus();
  }, [focusOn]);
  const refuse = (id: Section, label: string, message: string) => {
    openSection(id);
    setFocusOn({ label });
    setError(message);
  };

  const save = async () => {
    setError(null);
    if (!(bands.veryNear <= bands.near && bands.near <= bands.far)) {
      openSection('estados');
      return setError('Los límites tienen que ir de menor a mayor: muy cerca ≤ cerca ≤ lejos.');
    }
    const seconds = parseDecimal(refresh);
    if (seconds == null || seconds < 15 || seconds > 3600) {
      return refuse('general', 'Segundos entre actualizaciones', 'Las cotizaciones se actualizan cada 15 a 3600 segundos.');
    }
    const amount = parseMoney(invest);
    if (amount == null) return refuse('general', 'Importe por defecto', 'El importe por defecto no es un número válido.');
    if (amount <= 0) return refuse('general', 'Importe por defecto', 'El importe por defecto tiene que ser mayor que cero.');
    if (notif.quietHours && !notif.quietFrom) return refuse('notificaciones', 'Silencio desde', 'Falta la hora a la que empieza el silencio.');
    if (notif.quietHours && !notif.quietTo) return refuse('notificaciones', 'Silencio hasta', 'Falta la hora a la que acaba el silencio.');
    if (notif.dailySummary && !notif.dailySummaryAt) return refuse('notificaciones', 'Hora del resumen', 'Falta la hora del resumen diario.');
    // Vacía y con su interruptor apagado no hace falta: se queda la que había.
    const kept = toForm(base).notif;
    const notifications = {
      ...form.notif,
      quietFrom: notif.quietFrom || kept.quietFrom,
      quietTo: notif.quietTo || kept.quietTo,
      dailySummaryAt: notif.dailySummaryAt || kept.dailySummaryAt,
    };
    const cleanNames = Object.fromEntries(
      STATUS_DEFS.map(({ key }) => [key, names[key].trim() || DEFAULT_STATUS_NAMES[key]]),
    ) as StatusNames;
    const cleanTags = Object.fromEntries(
      TAG_DEFS.map(({ key }) => [key, tagNames[key].trim() || DEFAULT_TAG_NAMES[key]]),
    ) as TagNames;
    const next: Partial<Settings> = {
      defaultInvest: amount,
      baseCurrency,
      refreshSeconds: Math.round(seconds),
      bands,
      statusNames: cleanNames,
      tagNames: cleanTags,
      blinkReached: blink,
      theme,
      density,
      fontSize,
      notifications,
      hiddenColumns: form.hidden,
      extraColumns: form.extra,
      colors,
    };
    try {
      const before: ExtraCards = { wealth: savedCards.wealth, targets: savedCards.targets };
      if (cardsChanged) await savedCards.save.mutateAsync((now) => cardsAfter(now, before, cards));
      // Solo lo que cambia: con el objeto entero se pisaba lo guardado mientras tanto en otro dispositivo.
      const res = await update.mutateAsync(settingsPatch(next, base)).catch((e: unknown) => {
        // O se guarda todo o nada: «Cancelar» tiene que dejarlo como estaba.
        if (cardsChanged) savedCards.save.mutate((now) => cardsAfter(now, cards, before));
        throw e;
      });
      saved.current = res;
      toast('Ajustes guardados.');
      onClose();
    } catch (e) {
      setError(formError(e, 'No se pudieron guardar los ajustes.'));
    }
  };

  // --- Excel
  const tableRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLButtonElement>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState<{ fileName: string; sheets: ReadSheet[] } | null>(null);
  const onExportExcel = async () => {
    setExporting(true);
    try {
      const [views, cartera] = await Promise.all([Promise.all(lists.map((l) => api.watchlist(l.id))), api.portfolio()]);
      if (isPrivate() && !(await confirmAction({
        title: 'Exportar con el modo privado',
        message: 'El Excel es una copia de tus datos y lleva todos los importes, aunque el modo privado esté puesto.',
        confirmLabel: 'Exportar',
      }))) return;
      await exportExcel(views, { valuation: buildModel(cartera).valuation, operations: cartera.operations, instruments: cartera.instruments });
    } catch (e) {
      toastError('No se pudo crear el Excel.')(e);
    } finally {
      setExporting(false);
    }
  };
  const onPickTable = async (file: File) => {
    try {
      setImporting({ fileName: file.name, sheets: await readSpreadsheet(file, { errors: true }) });
    } catch (e) {
      toastError('No se pudo leer el fichero. Tiene que ser un Excel .xlsx o un CSV.')(e);
    }
  };

  const onImport = async (file: File) => {
    const ok = await confirmAction({
      title: 'Importar copia completa',
      message:
        'Importar REEMPLAZA todas las listas y valores actuales por los del fichero, y también la cartera, los ajustes, los avisos de precio, los dibujos del gráfico y las preferencias si el fichero los trae.\n\n' +
        'Antes se guarda automáticamente una copia de lo actual en «Copias».',
      confirmLabel: 'Importar y reemplazar',
      danger: true,
    });
    if (!ok) return;
    let copy: Backup;
    try {
      // Un editor de Windows puede haberla guardado en otra codificación: leída como UTF-8, las tildes se perdían sin decirlo.
      copy = JSON.parse(decodeCsv(await file.arrayBuffer())) as Backup;
    } catch {
      toast('El fichero no es una copia válida.', { kind: 'error' });
      return;
    }
    unsure.current = true;
    try {
      const res = await importM.mutateAsync(copy);
      unsure.current = false;
      await loadRestored();
      toast(
        `${res.lists === 1 ? 'Importada 1 lista' : `Importadas ${res.lists} listas`} con ${count(res.items, 'valor', 'valores')}.` +
          (res.savedTo ? ` Lo que había antes se ha guardado en ${res.savedTo}` : ''),
        { duration: 10_000 },
      );
    } catch (e) {
      unsure.current = isUnconfirmed(e);
      // El motivo de verdad (qué falla en la copia, sin conexión…): antes todo era «no es una copia válida».
      toast(formError(e, 'No se pudo importar la copia. Vuelve a intentarlo.', true), { kind: 'error', duration: 15_000 });
    } finally {
      refocus(jsonRef.current);
    }
  };

  const panels: Record<Section, ReactNode> = {
    general: (
      <>
        <Row label="Importe a invertir por defecto" hint="Si el valor no tiene el suyo.">
          <NumberInput own label="Importe por defecto" value={invest} onChange={setInvest} suffix={baseCurrency} />
        </Row>
        <Row label="Divisa base" hint="Para Vigilar. La cartera va en euros.">
          <select aria-label="Divisa base" value={baseCurrency} onChange={(e) => setBaseCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Row>
        <Row label="Actualizar cotizaciones cada" hint="Mínimo 15 segundos.">
          <NumberInput label="Segundos entre actualizaciones" value={refresh} onChange={setRefresh} suffix="segundos" />
        </Row>
        <Row label="Guía de la app">
          <button type="button" className="btn" onClick={() => void startTour()}>Ver la guía</button>
        </Row>
        <h4 className="settings-sub">En el resumen de Cartera</h4>
        <Row label="Patrimonio">
          <Switch label="Patrimonio" disabled={!savedCards.ready} checked={cards.wealth} onChange={(v) => setCardsDraft({ ...cardsDraft, wealth: v })} />
        </Row>
        <Row label="Pesos objetivo">
          <Switch label="Pesos objetivo" disabled={!savedCards.ready} checked={cards.targets} onChange={(v) => setCardsDraft({ ...cardsDraft, targets: v })} />
        </Row>
      </>
    ),
    cuenta: (
      <>
        {!session?.user && <p className="intro">No has iniciado sesión.</p>}
        {session?.user && <Row stacked label={session.user.email}>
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
        {DEMO && <Row label="Modo demo">
          <a className="btn settings__logout" href="/"><Icon name="logout" size={16} />Salir de la demo</a>
        </Row>}
        {session?.authenticated && !DEMO && <Row label="Este dispositivo">
          <button type="button" className="btn settings__logout" onClick={() => void signOut()} disabled={logout.isPending || settling}>
            <Icon name="logout" size={16} />
            {logout.isPending ? 'Cerrando sesión…' : 'Cerrar sesión'}
          </button>
        </Row>}
        {session?.authenticated && !DEMO && <Row label="Todos los dispositivos">
          <button type="button" className="btn settings__logout-all" onClick={() => void signOutEverywhere()} disabled={logout.isPending || settling}>
            Cerrar todas
          </button>
        </Row>}
        {session?.user && !DEMO && session.user.hasPassword !== false && <Row stacked label="Contraseña">
          <ChangePassword email={session.user.email} />
        </Row>}
        {session?.user && !DEMO && <Row stacked label="Llaves de acceso" hint="Entra con Face ID, Touch ID, la huella o Windows Hello, sin escribir la contraseña.">
          <PasskeySettings session={session} />
        </Row>}
        {session?.user && !DEMO && <Row stacked label="Bloquear la app" hint="Pide la huella, la cara o el PIN al abrirla y al volver a ella. Solo en este dispositivo.">
          <AppLockSettings account={session.user.id} />
        </Row>}
        {session?.user && !DEMO && androidWidgetAvailable() && <Row stacked label="Widget" hint="El valor de tu cartera en la pantalla de inicio, a la vista de quien mire el móvil. Se desconecta al cerrar sesión.">
          <WidgetSettings />
        </Row>}
        {session?.user && !DEMO && <Row stacked label="Borrar la cuenta" hint="Con todos sus datos, de forma definitiva.">
          <DeleteAccount session={session} />
        </Row>}
      </>
    ),
    estados: (
      <>
        <BandsEditor bands={bands} names={names} onBands={setBands} onTyping={setTyping} onNames={setNames} colors={colors} onColor={setColor} />
        <button
          type="button"
          className="btn btn--small btn--ghost settings__reset"
          onClick={() => {
            setBands(DEFAULT_SETTINGS.bands);
            setNames(DEFAULT_STATUS_NAMES);
            setColors((c) => ({ ...c, ...pickDefaults(keysOf(['Estados'])) }));
          }}
        >
          Volver a los de serie
        </button>
        <Row label="Parpadear los valores en zona de compra">
          <Switch label="Parpadeo" checked={blink} onChange={setBlink} />
        </Row>
      </>
    ),
    etiquetas: (
      <>
        <div className="tag-rows">
          {TAG_ROWS.map((t) => (
            <div key={t.label} className="tag-row">
              {t.color ? <input
                type="color"
                className="tag-row__color"
                aria-label={`Color de la etiqueta «${t.label}»`}
                title="Cambiar el color"
                value={colors[t.color]}
                onChange={(e) => setColor(t.color!, e.target.value)}
              /> : <i />}
              <span className="tag-row__label">
                {t.label}
                {t.hint && <small>{t.hint}</small>}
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
              {t.color && <span className={`badge ${TAG_CLASS[t.color] ?? ''}`}>{tagSample(t.color)}</span>}
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn btn--small btn--ghost settings__reset"
          onClick={() => {
            setTagNames(DEFAULT_TAG_NAMES);
            setColors((c) => ({ ...c, ...pickDefaults(keysOf(['Etiquetas'])) }));
          }}
        >
          Volver a las de serie
        </button>
      </>
    ),
    tema: (
      <>
        <Row label="Tema">
          <select aria-label="Tema" value={theme} onChange={(e) => setTheme(e.target.value as Settings['theme'])}>
            <option value="system">Como el dispositivo</option>
            <option value="light">Claro</option>
            <option value="dark">Oscuro</option>
          </select>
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
        <Row label="Modo privado" hint="Oculta tus importes. Solo en este dispositivo.">
          <Switch label="Modo privado" checked={privateMode} onChange={setPrivate} />
        </Row>
        <Row label="Gráfico a pantalla completa al girar el móvil" hint="Solo en este dispositivo.">
          <Switch label="Gráfico a pantalla completa al girar el móvil" checked={rotateFull}
            onChange={(v) => { setRotateFull(v); setRotateFullEnabled(v); }} />
        </Row>
      </>
    ),
    columnas: (
      <>
        <div className="setting-row" style={{ display: 'block' }}>
          <div className="setting-row__label">
            <strong>Columnas visibles</strong>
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
            <span>De Yahoo Finance. Los ETF no suelen tenerlos.</span>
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
          Volver a las de serie
        </button>
      </>
    ),
    colores: (
      <>
        <div className="color-groups">
          {OTHER_COLOR_GROUPS.map((group) => (
            <div key={group} className="color-group">
              <h4>{group}</h4>
              <div className="color-grid">
                {COLOR_DEFS.filter((c) => c.group === group).map((c) => (
                  <label key={c.key} className={`color-field color-field--${c.key}`}>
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
            Volver a los de serie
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
                  aria-label={`Renombrar «${l.name}»`}
                  onClick={async () => {
                    await ask('Renombrar lista', 'Nuevo nombre', l.name, 'Renombrar', (name) => listsM.rename.mutateAsync({ id: l.id, name }));
                  }}
                >
                  Renombrar
                </button>
                <button
                  type="button"
                  className="btn btn--small btn--danger-ghost"
                  aria-label={`Borrar «${l.name}»`}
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
            const name = await ask('Nueva lista', 'Nombre de la lista', '', 'Crear lista', (n) => listsM.create.mutateAsync(n));
            if (name) toast(`Lista «${name}» creada.`);
          }}
        >
          Nueva lista
        </button>
      </>
    ),
    copias: (
      <>
        <Row stacked label="Excel" info="Exporta todas las listas y la cartera a un .xlsx (filas amarillas con orden puesta, en azul las de otra divisa). Al importar un Excel o CSV se añaden o actualizan valores en la lista que elijas, sin borrar nada.">
          <span className="settings-actions">
            <button type="button" className="btn" aria-label="Exportar a Excel" onClick={onExportExcel} disabled={exporting}>
              {exporting ? 'Preparando…' : 'Exportar'}
            </button>
            <button type="button" className="btn" aria-label="Importar desde Excel o CSV" onClick={() => tableRef.current?.click()}>
              Importar
            </button>
          </span>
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
        </Row>
        {!DEMO && <Row stacked label="Copia completa (JSON)">
          <span className="settings-actions">
            <button type="button" className="btn" aria-label="Exportar JSON"
              onClick={() => void downloadFile('/api/backup', 'cartera-backup.json').catch(toastError('No se pudo exportar la copia.'))}>
              Exportar
            </button>
            <button ref={jsonRef} type="button" className="btn" aria-label="Importar JSON" onClick={() => fileRef.current?.click()} disabled={importM.isPending}>
              Importar
            </button>
          </span>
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
        </Row>}
        <div className="info-head">
          <h4 className="settings-sub">Copias en el servidor</h4>
          <InfoTip label="Cuándo se hacen las copias">
            Cada día en que cambia algo se guarda una copia completa (listas, cartera, ajustes, dibujos del gráfico y
            preferencias), y otra antes de cada importación.
          </InfoTip>
        </div>
        {snapshots.isPending && <p className="muted small">Cargando…</p>}
        {snapshots.isError && !snapshots.data && (
          <div className="error-box" role="alert">
            No se pudieron leer las copias.{' '}
            <button type="button" className="btn btn--small" onClick={() => void snapshots.refetch()}>Reintentar</button>
          </div>
        )}
        {snapshots.data?.length === 0 && <p className="muted small">{DEMO ? 'Disponibles con tu cuenta.' : 'Aún no hay copias.'}</p>}
        {snapshots.data && snapshots.data.length > 0 && (
          <ul className="list-admin snapshot-list">
            {snapshots.data.slice(0, copiesShown).map((c) => (
              <li key={c.id}>
                <span>
                  {copyDate(c.createdAt)}
                  <span className="muted small">
                    {' '}
                    · {c.reason} · {count(c.items, 'valor', 'valores')}{c.operations ? `, ${count(c.operations, 'operación', 'operaciones')} de cartera` : ''}
                  </span>
                </span>
                <span className="list-admin__actions">
                  <button type="button" className="btn btn--small" aria-label={`Descargar la copia del ${copyDate(c.createdAt)}`}
                    onClick={() => void downloadFile(`/api/snapshots/${c.id}`, `copia-${c.id}.json`).catch(toastError('No se pudo descargar la copia.'))}>
                    Descargar
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    aria-label={`${restoring === c.id ? 'Restaurando…' : 'Restaurar'} la copia del ${copyDate(c.createdAt)}`}
                    onClick={async (e) => {
                      const button = e.currentTarget;
                      const ok = await confirmAction({
                        title: 'Restaurar copia',
                        message: 'Restaurar esta copia REEMPLAZA las listas, la cartera, los ajustes y los avisos de precio actuales, y también los dibujos del gráfico y las preferencias si la copia los trae. Antes se guarda una copia de lo actual.',
                        confirmLabel: 'Restaurar',
                        danger: true,
                      });
                      if (!ok) return;
                      setRestoring(c.id);
                      unsure.current = true;
                      try {
                        const r = await api.restoreSnapshot(c.id);
                        unsure.current = false;
                        await reloadRestored(qc);
                        await loadRestored();
                        toast(`Restaurada: ${count(r.lists, 'lista', 'listas')}, ${count(r.items, 'valor', 'valores')} y ${count(r.operations, 'operación', 'operaciones')} de cartera.`, { duration: 10_000 });
                      } catch (e) {
                        toastError('No se pudo restaurar la copia.')(e);
                        unsure.current = isUnconfirmed(e);
                        if (unsure.current) await reloadRestored(qc);
                      } finally {
                        flushSync(() => setRestoring(null)); // Aún desactivado no podría recibir el foco.
                        refocus(button);
                      }
                    }}
                    disabled={restoring != null}
                  >
                    {restoring === c.id ? 'Restaurando…' : 'Restaurar'}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {snapshots.data && snapshots.data.length > copiesShown && (
          <p className="center">
            <button type="button" className="btn" onClick={() => setCopiesShown((n) => n + COPIES_PAGE)}>
              Ver más ({snapshots.data.length - copiesShown} restantes)
            </button>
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

  // El 401 no se dice: se vuelve a entrar encima de Ajustes.
  const failed = logout.isError
    ? formError(logout.error, logout.variables ? 'No se pudieron cerrar las sesiones. Vuelve a intentarlo.' : 'No se pudo cerrar la sesión. Vuelve a intentarlo.')
    : error;

  return (
    <>
    <Dialog
      title={mobile && inside ? labelOf(section) : 'Ajustes'}
      onBack={mobile && inside ? () => setInside(false) : undefined}
      onClose={onClose}
      dirty={dirty}
      busy={update.isPending || savedCards.save.isPending}
      className="dialog--settings"
      // Sin cambios no hay nada que guardar (guardando sigue, aunque lo guardado ya sea lo escrito).
      footer={!dirty && !failed && !update.isPending ? undefined : (
        <>
          {failed && (
            <span className="settings__footer-error error-text small" role="alert">
              {failed}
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
              disabled={update.isPending || savedCards.save.isPending || logout.isPending}
            >
              Guardar
            </button>
          </div>
        </>
      )}
    >
      <div className="settings" onInput={() => error && setError(null)}>
        {(!mobile || listOnly) && <nav ref={navRef} className="settings__nav" aria-label="Categorías de ajustes">
          {session?.user && (
            <button
              type="button"
              className="settings__account"
              aria-current={!mobile && section === 'cuenta' ? 'page' : undefined}
              onClick={() => openSection('cuenta')}
            >
              <span className="settings__avatar" aria-hidden>{session.user.email.charAt(0).toUpperCase()}</span>
              <span className="settings__account-text">
                <span className="settings__account-email">{session.user.email}</span>
                <span className="settings__account-sub">Tu cuenta</span>
              </span>
            </button>
          )}
          {GROUPS.map((g) => (
            <div key={g.title} className="settings__group" role="group" aria-label={g.title}>
              <span className="settings__group-title" aria-hidden>{g.title}</span>
              {/* En escritorio, con sesión, la cuenta ya está arriba del todo. */}
              {g.items.filter((s) => (s.id !== 'cuenta' || mobile || !session?.user) && (s.id !== 'columnas' || !phone)).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  data-section={s.id}
                  aria-current={!mobile && section === s.id ? 'page' : undefined}
                  onClick={() => openSection(s.id)}
                >
                  <Icon name={s.icon} size={16} />
                  {s.label}
                  {mobile && <span className="settings__go"><Icon name="chevron" size={16} /></span>}
                </button>
              ))}
            </div>
          ))}
        </nav>}
        {!listOnly && (
          <div key={section} className="settings__panel">
            {!mobile && <div className="settings__head"><h3>{labelOf(section)}</h3></div>}
            {panels[section]}
          </div>
        )}
      </div>
      {promptEl}
      {importing && (
        <ImportDialog
          fileName={importing.fileName}
          sheets={importing.sheets}
          lists={lists}
          defaultListId={Number(localStorage.getItem('watchlist.listId')) || null}
          defaultInvest={settings.defaultInvest}
          baseCurrency={settings.baseCurrency}
          onClose={() => setImporting(null)}
          onDone={(_listId, message) => {
            setImporting(null);
            toast(message, { duration: 10_000 });
          }}
        />
      )}
    </Dialog>
    {/* Detrás del diálogo para que su entrada del historial vaya encima: «Atrás» vuelve primero a la lista. */}
    {mobile && inside && <BackClose onBack={() => setInside(false)} />}
    </>
  );
}
