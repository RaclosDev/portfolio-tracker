/** Iconos de las barras del gráfico de velas (trazo de 1,5 px en una caja de 18). */
const PATHS = {
  cursor: 'M9 2v14M2 9h14',
  trend: 'M4 14L14 4',
  ray: 'M4 14L16 2',
  extended: 'M1 17L17 1',
  hline: 'M1 9h16',
  hray: 'M5 9h12',
  vline: 'M9 1v16',
  channel: 'M2 11L11 2M7 16L16 7',
  fib: 'M2 3h14M2 7h14M2 11h14M2 15h14',
  rect: 'M3 4h12v10H3z',
  arrow: 'M3 15L15 3M15 3H9M15 3v6',
  text: 'M4 4h10M9 4v11M7 15h4',
  long: 'M3 3h12v6H3zM3 9h12v6H3z',
  short: 'M3 3h12v6H3zM3 9h12v6H3z',
  measure: 'M2 12L12 2l4 4L6 16zM5 9l2 2M8 6l2 2',
  zoomIn: 'M12 12l4 4M5.5 8h5M8 5.5v5',
  zoomOut: 'M12 12l4 4M5.5 8h5',
  fitLines: 'M2 2h14M2 16h14M9 5v8M6.5 7.5L9 5l2.5 2.5M6.5 10.5L9 13l2.5-2.5',
  magnet: 'M4 2v7a5 5 0 0 0 10 0V2h-3v7a2 2 0 0 1-4 0V2zM4 5h3M11 5h3',
  stay: 'M3 15l1-4 8-8 3 3-8 8zM11 4l3 3',
  lock: 'M4 8h10v8H4zM6 8V6a3 3 0 0 1 6 0v2',
  eye: 'M1 9s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6z',
  trash: 'M3 5h12M7 5V3h4v2M5 5l1 11h6l1-11',
  undo: 'M6 4L2 8l4 4M2 8h9a4 4 0 0 1 0 8H8',
  redo: 'M12 4l4 4-4 4M16 8H7a4 4 0 0 0 0 8h3',
  camera: 'M2 6h14v10H2zM6 6l1.5-2h3L12 6',
  compare: 'M2 14l4-5 3 2 6-7M2 11l4-1 3 3 6-2',
  bell: 'M4.5 12.5V8.2a4.5 4.5 0 0 1 9 0v4.3l1.5 1.5H3l1.5-1.5ZM7.3 15.6a1.8 1.8 0 0 0 3.4 0',
  share: 'M9 11V2M5.5 5.5L9 2l3.5 3.5M4 8H3v8h12V8h-1',
  fullscreen: 'M2 6V2h4M12 2h4v4M16 12v4h-4M6 16H2v-4',
  indicators: 'M2 14l4-5 3 3 6-8',
  candles: 'M5.5 2v2.5M5.5 12.5V16M3.5 4.5h4v8h-4zM12.5 3v3M12.5 12v3.5M10.5 6h4v6h-4z',
  line: 'M2 12.5l4.5-5 4 3L16 4.5',
  caret: 'M6 7l3 3 3-3',
  reset: 'M3.5 6.5A6 6 0 1 1 3 10M3 2.5v4h4',
  copy: 'M6 6h9v10H6zM3 12V2h9',
  settings: 'M2 5h7M13 5h3M2 13h3M9 13h7',
  close: 'M4.5 4.5l9 9M13.5 4.5l-9 9',
  up: 'M5 11l4-4 4 4',
  linebreak: 'M2 13h3V9h3v4h-3M8 9h3V5h3v4h-3M14 5h3v8h-3z',
  layers: 'M9 2l7 4-7 4-7-4zM2 9.5l7 4 7-4M2 13l7 4 7-4',
  percent: 'M4 14L14 4M5.5 4a1.5 1.5 0 1 0 0 .01M12.5 12.5a1.5 1.5 0 1 0 0 .01',
  dataWindow: 'M2 3h14v12H2zM2 7h14M7 7v8',
  calendar: 'M3 4h12v12H3zM3 8h12M6 2v4M12 2v4',
  replay: 'M4 3v12l7-6zM12 3v12M15 3v12',
  play: 'M5 3v12l10-6z',
  pause: 'M5 3v12M13 3v12',
  stepFwd: 'M4 3v12l8-6zM14 3v12',
  cross: 'M1 9h16M9 1v16',
  pricelabel: 'M2 9l4-4h10v8H6z',
  flag: 'M4 16V2M4 3h10l-3 3.5 3 3.5H4',
  note: 'M3 3h12v9H9l-3 3v-3H3z',
  info: 'M3 15L15 3M10 10h6v5h-6z',
  regression: 'M2 13L16 5M2 9L16 1M2 17L16 9',
  pitchfork: 'M2 9h5M7 9l9-6M7 9l9 6M7 9h9',
  fibext: 'M2 14l4-8 3 5M11 4h6M11 8h6M11 12h6M11 16h6',
  fibchannel: 'M2 12L12 2M5 15L15 5M8 17L17 8',
  fibtime: 'M3 2v14M5 2v14M8 2v14M13 2v14',
  fibfan: 'M2 16L16 2M2 16L16 7M2 16L16 11M2 16h14',
  gannbox: 'M2 2h14v14H2zM2 2l14 14M16 2L2 16M9 2v14M2 9h14',
  gannfan: 'M2 16L6 2M2 16L16 2M2 16l14-4M2 16L11 2M2 16l14-9',
  xabcd: 'M1 14l4-10 4 7 4-5 4 8M1 14l8-3M5 4l8 2',
  abcd: 'M2 14l5-10 4 6 5-8',
  hs: 'M1 14l3-6 2 4 3-9 3 9 2-4 3 6M3 12h13',
  elliott: 'M1 15l3-6 2 3 5-9 2 4 4-5',
  pricerange: 'M9 2v14M6 5l3-3 3 3M6 13l3 3 3-3M3 2h12M3 16h12',
  daterange: 'M2 9h14M5 6L2 9l3 3M13 6l3 3-3 3M2 3v12M16 3v12',
  datepricerange: 'M3 3h12v12H3zM9 5v8M5 9h8',
  brush: 'M3 15c2 0 3-1 3-3s2-3 4-3M10 9l5-6 1 1-5 6z',
  path: 'M2 14l4-6 4 3 5-7M15 4h-3M15 4v3',
  circle: 'M9 2a7 7 0 1 0 .01 0z',
  ellipse: 'M9 4c5 0 8 2.2 8 5s-3 5-8 5-8-2.2-8-5 3-5 8-5z',
  triangle: 'M9 2l7 13H2z',
  callout: 'M2 3h14v8H8l-4 4v-4H2z',
  templates: 'M3 3h5v5H3zM10 3h5v5h-5zM3 10h5v5H3zM10 10h5v5h-5z',
  bars: 'M5 3v12M3 6h2M5 12h2M13 2v13M11 5h2M13 11h2',
  hollow: 'M5.5 2v2.5M5.5 12.5V16M3.5 4.5h4v8h-4zM12.5 3v3M12.5 13v2M10.5 6h4v7h-4z',
  heikin: 'M5.5 3v2M5.5 13v2M3.5 5h4v8h-4zM12.5 2v3M12.5 11v3M10.5 5h4v6h-4zM3.5 9h4M10.5 8h4',
  columns: 'M3 16V9h3v7M7.5 16V5h3v11M12 16v-9h3v9',
  markers: 'M2 12.5l4.5-5 4 3L16 4.5M6.5 7.5h.01M10.5 10.5h.01M2 12.5h.01M16 4.5h.01',
  stepLine: 'M2 13h4V8h4v3h4V4h2',
  area: 'M2 13l4.5-5 4 3L16 5v11H2z',
  baseline: 'M2 9h14M2 12l4-6 3 4 3-3 4 6',
  down: 'M5 7l4 4 4-4',
  maximize: 'M3 7V3h4M11 3h4v4M15 11v4h-4M7 15H3v-4',
  restore: 'M7 3v4H3M11 3v4h4M11 15v-4h4M7 15v-4H3',
  minimize: 'M4 9h10',
  more: 'M4.5 9h.01M9 9h.01M13.5 9h.01',
  latest: 'M4 5l4 4-4 4M10 5l4 4-4 4M15.5 4v10',
  pencil: 'M11.5 3.5l3 3L6 15H3v-3zM9.5 5.5l3 3',
  eyeOff: 'M1 9s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6zM3 15L15 3',
} as const;
export type IconName = keyof typeof PATHS;

/** Puntos (asas) que se dibujan rellenos encima del trazo. */
const DOTS: Partial<Record<IconName, [number, number][]>> = {
  trend: [[4, 14], [14, 4]],
  ray: [[4, 14], [9, 9]],
  extended: [[6, 12], [12, 6]],
  hline: [[9, 9]],
  hray: [[5, 9]],
  vline: [[9, 9]],
  line: [[6.5, 7.5], [10.5, 10.5]],
};

export function ChartIcon({ name }: { name: IconName }) {
  const zoom = name === 'zoomIn' || name === 'zoomOut';
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'long' && <><rect x="3" y="3" width="12" height="6" fill="var(--up)" opacity=".35" stroke="none" /><rect x="3" y="9" width="12" height="6" fill="var(--down)" opacity=".35" stroke="none" /></>}
      {name === 'short' && <><rect x="3" y="3" width="12" height="6" fill="var(--down)" opacity=".35" stroke="none" /><rect x="3" y="9" width="12" height="6" fill="var(--up)" opacity=".35" stroke="none" /></>}
      {zoom && <circle cx="8" cy="8" r="5" />}
      {(name === 'eye' || name === 'eyeOff') && <circle cx="9" cy="9" r="2.5" />}
      {name === 'settings' && <><circle cx="11" cy="5" r="2" /><circle cx="7" cy="13" r="2" /></>}
      {name === 'camera' && <circle cx="9" cy="11" r="2.5" />}
      <path d={PATHS[name]} />
      {DOTS[name]?.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.8" fill="currentColor" />)}
    </svg>
  );
}
