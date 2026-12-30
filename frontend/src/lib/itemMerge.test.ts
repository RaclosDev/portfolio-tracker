import type { Item } from '@/shared';
import { describe, expect, it } from 'vitest';
import { mergeItem, mergeLevels } from './itemMerge.ts';

describe('mergeLevels', () => {
  it.each<[string, number[], number[], number[], number[]]>([
    ['sin nadie más, lo puesto', [48, 45], [47, 45], [48, 45], [47, 45]],
    ['el otro cambia otro nivel', [48, 45], [47, 45], [48, 44], [47, 44]],
    ['los dos el mismo: gana el último', [48, 45], [47, 45], [46, 45], [47, 45]],
    ['el otro quita otro', [48, 45], [47, 45], [48], [47]],
    ['el otro quita ese: no se toca el siguiente', [48, 45], [47, 45], [45], [47, 45]],
    ['quito uno y el otro cambia otro', [48, 45], [45], [48, 44], [44]],
    ['quito uno que el otro ha cambiado: se queda el suyo', [48, 45], [45], [46, 45], [46, 45]],
    ['quito uno que ya no está', [48, 45], [45], [45], [45]],
    ['los dos añaden', [48], [48, 44], [48, 45], [48, 45, 44]],
    ['los dos añaden y no caben', [48], [48, 43], [48, 45, 44], [48, 45, 43]],
    ['el otro pone uno delante', [48, 45], [47, 45], [50, 48, 45], [50, 47, 45]],
    ['los dos ponen el mismo', [48], [48, 45], [48, 45], [48, 45]],
    ['todo quitado aquí, uno añadido allí', [48], [], [48, 45], [45]],
    ['de vacío', [], [20], [21], [21, 20]],
  ])('%s', (_, seen, mine, now, expected) => {
    expect(mergeLevels(seen, mine, now)).toEqual(expected);
    // Se guardó y se perdió la respuesta: repetirlo no cambia nada.
    expect(mergeLevels(seen, mine, mergeLevels(seen, mine, seen))).toEqual(mine);
  });

  it('deshacer devuelve solo ese, y nada si ya no está', () => {
    const undo = (before: number[], after: number[], now: number[]) => mergeLevels(after, before, now, true);
    // 8,19 y 7,70 → 8 y 7: se deshacen los dos, en cualquier orden.
    expect(undo([8.19, 7.7], [8, 7.7], [8, 7])).toEqual([8.19, 7]);
    expect(undo([8, 7.7], [8, 7], [8.19, 7])).toEqual([8.19, 7.7]);
    expect(undo([48, 45], [47, 45], [45])).toEqual([45]);
    expect(undo([48, 45], [47, 45], [46, 45])).toEqual([46, 45]);
    // Uno quitado vuelve a su sitio, si cabe.
    expect(undo([8.19, 7.7], [7.7], [7.7])).toEqual([8.19, 7.7]);
    expect(undo([48, 45], [45], [45, 44, 43])).toEqual([45, 44, 43]);
  });

  const lists = (prices: number[]): number[][] => [[], ...prices.flatMap((a) => [[a], ...prices.filter((b) => b !== a).flatMap((b) => [[a, b], ...prices.filter((c) => c !== a && c !== b).map((c) => [a, b, c])])])];

  it('sin nadie más, exactamente lo escrito: todas las listas de 0 a 3 precios, también deshacer y repetir', () => {
    const all = lists([4.7, 40, 43, 45, 47, 49, 490]);
    expect(all).toHaveLength(260);
    const wrong: string[] = [];
    for (const seen of all) for (const mine of all) {
      for (const got of [mergeLevels(seen, mine, seen), mergeLevels(seen, mine, seen, true), mergeLevels(seen, mine, mine)]) if (`${got}` !== `${mine}`) wrong.push(`${seen} | ${mine} → ${got}`);
    }
    expect(wrong).toEqual([]);
  });

  it('con otro dispositivo: lo escrito está siempre, no aparece nada que nadie haya puesto y repetirlo no quita ni añade', () => {
    const few = lists([4.7, 45, 47, 49]);
    const cases = few.flatMap((seen) => few.flatMap((mine) => few.map((now) => [seen, mine, now] as const)));
    // Con más precios, al azar: todos los casos serían millones.
    const many = lists([4.7, 40, 41, 43, 45, 47, 49, 490]);
    let seed = 7;
    const any = () => many[((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % many.length]!;
    for (let i = 0; i < 50_000; i++) cases.push([any(), any(), any()]);
    const wrong: string[] = [];
    for (const [seen, mine, now] of cases) {
      const got = mergeLevels(seen, mine, now);
      const back = mergeLevels(seen, mine, now, true);
      const typed = mine.filter((p, i) => !seen.includes(p) || (seen.length === mine.length && seen[i] !== p));
      const theirs = now.filter((p) => !seen.includes(p));
      const bad = got.length > 3 || new Set(got).size < got.length
        || typed.some((p) => !got.includes(p))
        || [...got, ...back].some((p) => !mine.includes(p) && !now.includes(p))
        // Quitado aquí, no vuelve; quitado allí y sin tocar aquí, tampoco.
        || got.some((p) => seen.includes(p) && !mine.includes(p))
        || mine.some((p) => !typed.includes(p) && got.includes(p) !== now.includes(p))
        // Al deshacer, lo del otro se queda.
        || theirs.some((p) => !back.includes(p)) || back.length > 3
        || `${mergeLevels(seen, mine, got).sort()}` !== `${[...got].sort()}`;
      if (bad) wrong.push(`${seen} | ${mine} | ${now} → ${got} ; ${back} ; otra vez ${mergeLevels(seen, mine, got)}`);
    }
    expect(wrong.slice(0, 20)).toEqual([]);
  });

  /** Dos dispositivos que miran, cambian y guardan cuando les parece, con respuestas perdidas que se repiten. */
  it('dos dispositivos al azar: a nadie le desaparece un nivel que el otro no ha tocado', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let round = 0; round < 3000; round++) {
      let price = 100;
      let server = [100, 90, 80].slice(0, rnd(4));
      const put = new Set(server);
      const devices = [0, 1].map(() => ({ seen: [...server], mine: null as number[] | null }));
      for (let step = 0; step < 12; step++) {
        const d = devices[rnd(2)]!;
        if (d.mine) {
          const saved = mergeLevels(d.seen, d.mine, server);
          const why = `${d.seen} | ${d.mine} | ${server} → ${saved}`;
          expect(mergeLevels(d.seen, d.mine, saved), why).toEqual(saved);
          expect(saved.length).toBeLessThanOrEqual(3);
          // Lo que no he tocado sigue; de lo que ha puesto el otro, falta como mucho uno por cada nivel que he tocado.
          for (const p of server) if (d.seen.includes(p) && d.mine.includes(p)) expect(saved, why).toContain(p);
          const mine = d.mine.filter((p) => !d.seen.includes(p)).length + d.seen.filter((p) => !d.mine!.includes(p)).length;
          expect(server.filter((p) => !d.seen.includes(p) && !saved.includes(p)).length, why).toBeLessThanOrEqual(mine);
          for (const p of d.mine) if (!d.seen.includes(p)) expect(saved).toContain(p);
          server = saved;
          Object.assign(d, { seen: [...server], mine: null });
        } else if (rnd(3)) {
          const i = rnd(d.seen.length + 1);
          const mine = [...d.seen];
          const value = Math.round((60 + rnd(60) + (price += 0.001) - 100) * 1000) / 1000;
          if (i === mine.length) { if (mine.length < 3) mine.push(value); } else {
            if (rnd(3)) mine[i] = value; else mine.splice(i, 1);
          }
          for (const p of mine) put.add(p);
          d.mine = mine;
        } else d.seen = [...server];
        expect(server.every((p) => put.has(p)) && new Set(server).size === server.length).toBe(true);
      }
    }
  });
});

describe('mergeItem', () => {
  it('deshacer deja como esté lo que se ha vuelto a cambiar (un split)', () => {
    const after = { buyPrices: [48], sellPrices: [], orderActive: true, orderPrice: 48, brokerTarget: 60 } as unknown as Item;
    const before = { buyPrices: [480], sellPrices: [], orderPrice: 480, brokerTarget: 600 };
    expect(mergeItem(after, before, after, true)).toEqual(before);
    expect(mergeItem(after, before, { ...after, buyPrices: [47], orderPrice: null }, true)).toEqual({ buyPrices: [47], sellPrices: [], brokerTarget: 600 });
  });

  const seen = { buyPrices: [48, 45], sellPrices: [60], orderActive: true, orderPrice: 48, orderUntil: '2027-01-15' } as Item;
  it('compras y ventas, y lo demás tal cual', () => {
    expect(mergeItem(seen, { buyPrices: [47, 45], sellPrices: [61], notes: 'n' }, { ...seen, buyPrices: [48, 44], sellPrices: [60, 65] }))
      .toEqual({ buyPrices: [47, 44], sellPrices: [61, 65], notes: 'n' });
  });
  it('de una orden que sigue puesta, solo lo cambiado', () => {
    const mine = { orderActive: true, orderPrice: 47, orderUntil: '2027-01-15' };
    expect(mergeItem(seen, mine, { ...seen, orderUntil: '2027-02-01' })).toEqual({ ...mine, orderUntil: '2027-02-01' });
    expect(mergeItem(seen, { ...mine, orderPrice: 48, orderUntil: null }, { ...seen, orderPrice: 46 })).toEqual({ orderActive: true, orderPrice: 46, orderUntil: null });
  });
  it('la que el otro ha quitado vuelve entera, y quitarla la quita', () => {
    const mine = { orderActive: true, orderPrice: 47, orderUntil: '2027-01-15' };
    expect(mergeItem(seen, mine, { ...seen, orderActive: false, orderPrice: null, orderUntil: null })).toEqual(mine);
    const none = { orderActive: false, orderPrice: null, orderUntil: null };
    expect(mergeItem(seen, none, { ...seen, orderPrice: 46 })).toEqual(none);
  });
});
