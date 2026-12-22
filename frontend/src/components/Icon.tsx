/**
 * Iconos de la app, dibujados a mano para este uso:
 *  - pencil: editar la fila (acción repetida en cada fila, donde un texto ocuparía demasiado),
 *  - info: explicación larga de una sección (se lee al pasar el ratón o al pulsar),
 *  - note: la fila tiene una nota (se lee al pasar el ratón o al pulsar),
 *  - wallet: el valor está en la cartera (el resumen de la posición se lee igual que la nota),
 *  - alert: dato de cotización antiguo (sin conexión), junto al precio afectado,
 *  - locate: volver a centrar en pantalla el detalle abierto,
 *  - chevron, check: desplegables (abrir y opción elegida),
 *  - calendar: campo de fecha,
 *  - sun, moon: preapertura y después del cierre, junto al precio y en el gráfico (como TradingView),
 *  - sliders, sun, columns, gauge, tag, palette, archive, user, logout, reset: apartados y acciones de Ajustes,
 *  - refresh, bell, gear, plus, search: botones de la cabecera en el móvil, donde no cabe el texto
 *    (en el escritorio esos botones siguen llevando texto, que es más claro).
 */
const PATHS = {
  pencil: 'M3 13.5V16h2.5l7.4-7.4-2.5-2.5L3 13.5Zm11.8-6.8a.7.7 0 0 0 0-1l-1.5-1.5a.7.7 0 0 0-1 0l-1.2 1.2 2.5 2.5 1.2-1.2Z',
  alert: 'M9 2.5 1.5 15.5h15L9 2.5Zm0 4.2v4.6m0 1.9v.1',
  refresh: 'M15 9a6 6 0 1 1-1.76-4.24M13.4 1.9v3h-3',
  bell: 'M4.5 12.5V8.2a4.5 4.5 0 0 1 9 0v4.3l1.5 1.5H3l1.5-1.5ZM7.3 15.6a1.8 1.8 0 0 0 3.4 0',
  gear: 'M14.35 7.35L16.19 7.76L16.19 10.24L14.35 10.65L13.95 11.61L14.96 13.21L13.21 14.96L11.61 13.95L10.65 14.35L10.24 16.19L7.76 16.19L7.35 14.35L6.39 13.95L4.79 14.96L3.04 13.21L4.05 11.61L3.65 10.65L1.81 10.24L1.81 7.76L3.65 7.35L4.05 6.39L3.04 4.79L4.79 3.04L6.39 4.05L7.35 3.65L7.76 1.81L10.24 1.81L10.65 3.65L11.61 4.05L13.21 3.04L14.96 4.79L13.95 6.39ZM9 6.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Z',
  plus: 'M9 3.5v11M3.5 9h11',
  trash: 'M3 5h12M7 5V3h4v2M5 5l1 11h6l1-11',
  eye: 'M1.5 9s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5ZM9 11.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z',
  eyeOff: 'M1.5 9s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5ZM9 11.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM2.5 15.5l13-13',
  list: 'M6.5 4.5h8.5M6.5 9h8.5M6.5 13.5h8.5M3 4.5h.5M3 9h.5M3 13.5h.5',
  briefcase: 'M2.5 6h13v8.5h-13zM6.5 6V4h5v2M2.5 10h13',
  more: 'M4.5 9h.01M9 9h.01M13.5 9h.01',
  close: 'M4.5 4.5l9 9M13.5 4.5l-9 9',
  search: 'M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Zm4 9.5 3.5 3.5',
  chevron: 'M4.5 7 9 11.5 13.5 7',
  buy: 'M9 3v8M5.5 7.5 9 11l3.5-3.5M3.5 14.5h11',
  sell: 'M9 11V3M5.5 6.5 9 3l3.5 3.5M3.5 14.5h11',
  check: 'M3.5 9.5 7.2 13 14.5 5',
  calendar: 'M3 4.5h12v11H3v-11Zm0 3.5h12M6 2.5v3M12 2.5v3',
  locate: 'M9 1.5v3M9 13.5v3M1.5 9h3M13.5 9h3M9 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9ZM9 8.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z',
  note: 'M4.5 2.5h6l3 3v10h-9v-13Zm6 0v3h3M6.8 9h4.4M6.8 12h4.4',
  info: 'M9 1.8a7.2 7.2 0 1 1 0 14.4 7.2 7.2 0 0 1 0-14.4ZM9 8.2v4.6M9 5.4v.1',
  wallet: 'M2.5 5.5h13v9.5h-13v-9.5Zm0 0 9-3 .8 3M12 9.2h3.5v2.6H12a1.3 1.3 0 0 1 0-2.6Z',
  sliders: 'M3 5h6.5M13 5h2M3 13h2M8.5 13H15M11.2 3.2v3.6M6.8 11.2v3.6',
  sun: 'M9 5.6a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8ZM9 1.5v1.4M9 15.1v1.4M1.5 9h1.4M15.1 9h1.4M3.7 3.7l1 1M13.3 13.3l1 1M3.7 14.3l1-1M13.3 4.7l1-1',
  moon: 'M14.6 11.4A6.2 6.2 0 0 1 6.6 3.4a6.2 6.2 0 1 0 8 8Z',
  columns: 'M2.5 3.5h13v11h-13v-11ZM6.8 3.5v11M11.2 3.5v11',
  gauge: 'M2.5 12.5a6.5 6.5 0 0 1 13 0M9 12.5l3-4M2.5 15h13',
  tag: 'M2.5 2.5h6l7 7-6 6-7-7v-6Zm3.3 2.3a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z',
  palette: 'M9 2a7 7 0 1 0 0 14c1 0 1.5-.7 1.2-1.6-.4-1.1.3-2.1 1.5-2.1H14a2 2 0 0 0 2-2A7 7 0 0 0 9 2Zm-3.6 7.2h.1M6.6 5.6h.1M10.5 4.6h.1M13 7.2h.1',
  archive: 'M2.5 3.5h13v3h-13v-3ZM3.5 6.5v8h11v-8M7.2 9.5h3.6',
  user: 'M9 2.5a3.3 3.3 0 1 1 0 6.6 3.3 3.3 0 0 1 0-6.6ZM2.8 16a6.2 6.2 0 0 1 12.4 0',
  logout: 'M7 2.5H3.5v13H7M11 5.5 14.5 9 11 12.5M14.5 9H6.5',
  reset: 'M3 9a6 6 0 1 0 1.76-4.24M4.6 1.9v3h3',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, label, size = 16 }: { name: IconName; label?: string; size?: number }) {
  const filled = name === 'pencil';
  return (
    <svg
      className={`icon icon--${name}`}
      width={size}
      height={size}
      viewBox="0 0 18 18"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      <path
        d={PATHS[name]}
        fill={filled ? 'currentColor' : 'none'}
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth={filled ? 0 : 1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
