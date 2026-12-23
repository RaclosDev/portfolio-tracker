import { quickPrice } from './quickPrice.ts';

/** Botones «-5 %», «-10 %»… que escriben el precio calculado sobre el de ahora, en la divisa en la que cotiza. */
export function QuickPrices({ current, steps, onPick }: {
  /** Sin precio aún, los botones salen apagados: al llegar no mueven lo de debajo. */
  current: number | null; steps: readonly number[];
  /** `byKeyboard`: pulsado con el teclado, para no perder el foco si el botón se quita. */
  onPick: (text: string, byKeyboard: boolean) => void;
}) {
  return (
    <div className="price-alert__quick" role="group" aria-label="Cifras rápidas">
      {steps.map((p) => (
        <button key={p} type="button" className="btn btn--small" disabled={current == null}
          onClick={(e) => current != null && onPick(quickPrice(current, p), e.detail === 0)}>
          {p > 0 ? '+' : '-'}{Math.round(Math.abs(p) * 100)} %
        </button>
      ))}
    </div>
  );
}
