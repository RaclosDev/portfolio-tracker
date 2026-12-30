import { NO_BROKER, type HoldingRow, type WatchlistRow } from '@/shared';
import { describe, expect, it } from 'vitest';
import { incomeDraft, mainBroker, soldDraft } from './boughtDraft.ts';

const row = (o: object = {}, metrics: object = {}) => ({ item: { symbol: 'SAN.MC', isin: 'ES0113900J37', sellOrderActive: false, sellOrderPrice: null, ...o }, quote: { price: 11 }, metrics } as unknown as WatchlistRow);
const MADRID = { ticker: 'SAN', symbol: 'SAN.MC', isin: 'ES0113900J37', currency: 'EUR' };
const NYSE = { ticker: 'SANUS', symbol: 'SAN', isin: 'ES0113900J37', currency: 'USD' };
/** `now`: la bolsa con la que se valora la posición en este momento. */
const held = (listings: object[] = [MADRID], now: object = listings[0]!, sharesByBroker: Record<string, number> = { MyInvestor: 30 }) => ({
  ticker: 'SAN', name: 'Santander', currency: 'EUR', instrument: now, listings, ledger: { shares: 30, sharesByBroker },
} as unknown as HoldingRow);

describe('soldDraft', () => {
  it('vende lo que tienes al precio de ahora', () => {
    expect(soldDraft(row(), held())).toMatchObject({ type: 'sell', ticker: 'SAN', symbol: 'SAN.MC', shares: 30, price: 11, broker: 'MyInvestor' });
  });

  it('con varios brókeres, solo las acciones del que tiene más: una venta es de uno', () => {
    expect(soldDraft(row(), held([MADRID], MADRID, { 'Renta 4': 10, MyInvestor: 20 }))).toMatchObject({ shares: 20, broker: 'MyInvestor' });
  });

  it('«Sin bróker» no es el nombre de un bróker', () => {
    expect(soldDraft(row(), held([MADRID], MADRID, { [NO_BROKER]: 30 }))).toMatchObject({ shares: 30, broker: null });
  });

  it('con orden de venta puesta, a su precio; si ha caducado, al de ahora', () => {
    expect(soldDraft(row({ sellOrderActive: true, sellOrderPrice: 12 }), held()).price).toBe(12);
    expect(soldDraft(row({ sellOrderActive: true, sellOrderPrice: 12 }, { sellOrderExpired: true }), held()).price).toBe(11);
    expect(soldDraft(row({ sellOrderActive: false, sellOrderPrice: 12 }), held()).price).toBe(11);
  });

  it('en dos bolsas, la de la fila aunque la última en cotizar sea la otra', () => {
    expect(soldDraft(row(), held([MADRID, NYSE], NYSE))).toMatchObject({ ticker: 'SAN', symbol: 'SAN.MC', currency: 'EUR', price: 11 });
  });

  it('si solo lo tienes en otra bolsa, el valor es el de la cartera y el precio queda por escribir', () => {
    expect(soldDraft(row(), held([NYSE]))).toMatchObject({ symbol: 'SAN', price: undefined });
  });
});

it('mainBroker: «Vender» propone las acciones del bróker principal, no todas', () => {
  expect(mainBroker({ shares: 30, sharesByBroker: { 'Renta 4': 10, MyInvestor: 20 } })).toEqual({ broker: 'MyInvestor', shares: 20 });
  // Con una venta sin bróker, las que constan en él y no un reparto con decimales.
  expect(mainBroker({ shares: 140, sharesByBroker: { DEGIRO: 100, ING: 50, 'Sin bróker': -10 } })).toEqual({ broker: 'DEGIRO', shares: 100 });
});

it('el precio de ahora se marca como tal; el de la orden, no: es el que se decidió', () => {
  expect(soldDraft(row(), held()).priceIsLive).toBe(true);
  expect(soldDraft(row({ sellOrderActive: true, sellOrderPrice: 12 }), held()).priceIsLive).toBe(false);
});

it('incomeDraft es un dividendo del mismo valor, sin importe', () => {
  expect(incomeDraft(row(), held())).toMatchObject({ type: 'dividend', ticker: 'SAN', symbol: 'SAN.MC' });
  expect(incomeDraft(row(), held()).shares).toBeUndefined();
});
