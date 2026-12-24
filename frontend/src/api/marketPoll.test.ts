import type { Quote } from '@/shared';
import { describe, expect, it } from 'vitest';
import { CLOSED_POLL_MS, pollInterval, RENEW_POLL_MS, renewing } from './marketPoll.ts';

const q = (marketState: string | null, over: Partial<Quote> = {}) => ({ marketState, stale: false, quoteType: 'EQUITY', ...over }) as Quote;

describe('ritmo del sondeo de precios', () => {
  it('con alguna bolsa abierta, el normal', () => {
    expect(pollInterval([q('CLOSED'), q('REGULAR')], 2000)).toBe(2000);
    expect(pollInterval([q('CLOSED'), q('POST')], 2000)).toBe(2000);
  });

  it('un sábado, con todo cerrado, una vez por minuto', () => {
    expect(pollInterval([q('CLOSED'), q('CLOSED')], 2000)).toBe(CLOSED_POLL_MS);
  });

  it('los fondos, lo guardado y lo que falta no cuentan como abierto', () => {
    expect(pollInterval([q('CLOSED'), q(null, { quoteType: 'MUTUALFUND' }), q('REGULAR', { stale: true }), null], 2000)).toBe(CLOSED_POLL_MS);
  });

  it('sin estado de mercado se supone abierta; sin datos, el normal', () => {
    expect(pollInterval([q(null)], 2000)).toBe(2000);
    expect(pollInterval(undefined, 2000)).toBe(2000);
    expect(pollInterval([], 2000)).toBe(2000);
  });

  it('si el servidor los está renovando se vuelve a pedir enseguida, salvo que falle', () => {
    expect(renewing({ state: { data: { renew: true }, status: 'success' } })).toBe(RENEW_POLL_MS);
    expect(renewing({ state: { data: { renew: true }, status: 'error' } })).toBe(false);
    expect(renewing({ state: { data: {}, status: 'success' } })).toBe(false);
    expect(renewing({ state: { status: 'pending' } })).toBe(false);
  });

  it('si el usuario ya sondea más despacio, se respeta su ajuste', () => {
    expect(pollInterval([q('CLOSED')], 300_000)).toBe(300_000);
  });
});
