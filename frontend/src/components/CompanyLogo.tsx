import { useEffect, useState } from 'react';
import { knownLogo, waitLogo } from '../lib/logos.ts';

/** ISIN sin logo (o con el logo roto) y hasta cuándo no se vuelven a pedir al montar otra vez la fila o el detalle. */
const missing = new Map<string, number>();

/** Logos ya pintados en esta visita. */
const shown = new Set<string>();

/** Por qué falló un logo, una sola petición por imagen aunque salga en varias filas. */
const probes = new Map<string, Promise<number>>();
function probe(src: string): Promise<number> {
  let p = probes.get(src);
  if (!p) {
    p = fetch(src, { method: 'HEAD' }).then((res) => res.status).finally(() => probes.delete(src));
    probes.set(src, p);
  }
  return p;
}

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
/*
 * Reintentos de un logo que aún no está en el servidor: la primera vez se descarga de la fuente, que atiende 60 por
 * minuto, así que una lista con cientos de empresas nuevas tarda unos minutos en completarse. Los primeros, seguidos;
 * luego uno por minuto mientras siga en pantalla, para que cada logo aparezca solo en cuanto llegue.
 */
const RETRIES_MS = [4_000, 15_000, 30_000];
const RETRY_EVERY_MS = 60_000;
const MAX_RETRIES = 15;
/** Sin logo (404) o tras agotar los reintentos, iniciales durante este rato; luego se vuelve a probar solo. */
const MISSING_MS = 10 * 60_000;
/* ?v=2 en la URL: los navegadores guardaron un día los 404 de la primera versión, que descartaba los de TradingView. */

/** ISIN ya visto por símbolo: si la cotización llega de una fuente sin ISIN (Yahoo), el logo no se pierde. */
const KNOWN_KEY = 'logo-isin';
let known: Record<string, string> | null = null;
function knownIsins(): Record<string, string> {
  if (!known) {
    try {
      known = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? '{}') as Record<string, string>;
    } catch {
      known = {};
    }
  }
  return known;
}
function rememberIsin(symbol: string, isin: string) {
  const map = knownIsins();
  if (map[symbol] === isin) return;
  map[symbol] = isin;
  try {
    localStorage.setItem(KNOWN_KEY, JSON.stringify(map));
  } catch {
    /* sin almacenamiento: solo se pierde el recuerdo */
  }
}

/** Iniciales del nombre (o del ticker) para cuando no hay logo. */
function initials(name: string) {
  const [a, b] = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (a && b) return (a.charAt(0) + b.charAt(0)).toUpperCase();
  return (a ?? '?').slice(0, 2).toUpperCase();
}

interface Props {
  isin?: string | null;
  /** Símbolo de la cotización: con él se recuerda el ISIN para cuando la fuente no lo traiga. */
  symbol?: string | null;
  /** Nombre o ticker: de aquí salen las iniciales si no hay logo. */
  name: string;
  /** Lado en píxeles. */
  size?: number;
  className?: string;
  /** Solo el que ya está guardado o a la vista; si no, iniciales (el buscador no hace que el servidor salga a por cada resultado). */
  savedOnly?: boolean;
}

/**
 * Logo de la empresa (o de la gestora del fondo) para reconocer el valor de un vistazo. Sale de Financial Hub,
 * la misma fuente que los precios, en SVG; el servidor lo descarga la primera vez y luego lo sirve desde su base
 * de datos, los de toda la pantalla juntos (`lib/logos.ts`). Sin ISIN o sin logo, iniciales. Decorativo: el nombre va siempre al lado.
 */
export function CompanyLogo({ isin, symbol, name, size = 28, className = '', savedOnly }: Props) {
  const given = isin?.trim().toUpperCase();
  const sym = symbol?.trim().toUpperCase();
  if (sym && given && ISIN.test(given)) rememberIsin(sym, given);
  const code = given || (sym ? knownIsins()[sym] : undefined);
  const [attempt, setAttempt] = useState(0);
  // Entre un fallo y el reintento, iniciales: antes se veía el icono de imagen rota durante más de un minuto.
  const [waiting, setWaiting] = useState(false);
  const [, rerender] = useState(0);
  const style = { '--logo-size': `${size}px` } as React.CSSProperties;
  const until = code ? missing.get(code) : undefined;
  // Pasada la pausa se vuelve a pedir sin esperar a que se repinte la fila.
  useEffect(() => {
    if (until === undefined) return;
    const timer = window.setTimeout(() => rerender((n) => n + 1), Math.max(0, until - Date.now()) + 50);
    return () => window.clearTimeout(timer);
  }, [until]);
  if (until !== undefined && until <= Date.now()) missing.delete(code!);
  const valid = !!code && ISIN.test(code);
  // Primero el de la petición de toda la lista (o el guardado); por su dirección, solo los que no vengan en ella.
  const listed = valid ? knownLogo(code) : null;
  useEffect(() => (valid && listed === undefined ? waitLogo(code, () => rerender((n) => n + 1)) : undefined), [code, valid, listed]);
  if (!valid || listed === null || (savedOnly && listed === 'ask' && !shown.has(`/api/public/logo/${code}?v=2`)) || waiting || (until !== undefined && until > Date.now())) {
    return (
      <span className={`logo logo--initials ${className}`} style={style} aria-hidden>
        {initials(name)}
      </span>
    );
  }
  if (listed === undefined) {
    return (
      <span className={`logo logo--initials logo--wait ${className}`} style={style} aria-hidden>
        <span>{initials(name)}</span>
      </span>
    );
  }
  const src = listed !== 'ask' ? listed : `/api/public/logo/${code}?v=2${attempt ? `&r=${attempt}` : ''}`;
  const giveUp = () => {
    missing.set(code, Date.now() + MISSING_MS);
    rerender((n) => n + 1);
  };
  const retry = () => {
    if (attempt >= MAX_RETRIES) return giveUp();
    setWaiting(true);
    window.setTimeout(() => {
      setAttempt((n) => n + 1);
      setWaiting(false);
    }, RETRIES_MS[attempt] ?? RETRY_EVERY_MS);
  };
  // Las iniciales salen debajo hasta que hay logo: en la primera visita se veía un círculo vacío un par de segundos.
  // Al cargar se quitan (muchos logos son transparentes) y no vuelven al montar otra fila con el mismo.
  const ready = listed !== 'ask' || shown.has(src);
  return (
    <span className={`logo ${ready ? '' : 'logo--initials logo--wait'} ${className}`} style={style} aria-hidden>
    {!ready && <span>{initials(name)}</span>}
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      // El que ya está aquí se pinta con la fila; los que se piden aparte, solo al ir a verse.
      loading={listed === 'ask' ? 'lazy' : undefined}
      decoding={listed === 'ask' ? 'async' : 'sync'}
      onLoad={() => {
        if (ready) return;
        shown.add(src);
        rerender((n) => n + 1);
      }}
      onError={() => {
        if (listed !== 'ask') return giveUp();
        // Un 404 es «la fuente no tiene logo»: no se insiste cada minuto. Lo demás (límite de la API, red) es pasajero.
        probe(src).then((status) => (status === 404 ? giveUp() : retry()), retry);
      }}
    />
    </span>
  );
}
