import { quickPrice } from './quickPrice.ts';

/** Botones «-5 %», «-10 %»… que escriben el precio calculado sobre el de ahora, en la divisa en la que cotiza. */
export function QuickPrices({ current, steps, used, onPick }: {
  /** Sin precio aún, los botones salen apagados: al llegar no mueven lo de debajo. */
  current: number | null; steps: readonly number[];
  /** Los ya puestos se quedan apagados en su sitio: si se quitaran, un doble clic pulsaría también el siguiente. */
  used?: (step: number) => boolean;
  /** `byKeyboard`: pulsado con el teclado, para no perder el foco si el botón se apaga. */
  onPick: (text: string, byKeyboard: boolean, step: number) => void;
}) {
  return (
    <div className="price-alert__quick" role="group" aria-label="Cifras rápidas">
      {steps.map((p) => (
        <button key={p} type="button" className="btn btn--small" disabled={current == null || used?.(p)}
          onClick={(e) => current != null && onPick(quickPrice(current, p), e.detail === 0, p)}>
          {p > 0 ? '+' : '-'}{Math.round(Math.abs(p) * 100)} %
        </button>
      ))}
    </div>
  );
}
