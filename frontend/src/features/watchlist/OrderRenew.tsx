import { localToday, type Item, type ItemPatch } from '@/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { api } from '../../api/client.ts';
import { invalidateUserData } from '../../api/bootstrap.ts';
import { useSaveItem } from '../../api/hooks.ts';
import { USER_DATA } from '../../api/userData.ts';
import { DateField } from '../../components/DateField.tsx';
import { toast, toastError } from '../../components/feedback.tsx';
import { shortDate } from '../../lib/format.ts';

const tomorrow = () => new Date(Date.parse(localToday()) + 86_400_000).toISOString().slice(0, 10);

/** Bajo una orden caducada o a punto: apuntar que se ha renovado en el banco (solo la fecha) o que ya no está. */
export function OrderRenew({ item, side }: { item: Item; side: 'buy' | 'sell' }) {
  const qc = useQueryClient();
  const save = useSaveItem(true);
  const box = useRef<HTMLSpanElement>(null);
  const sell = side === 'sell';
  const name = item.name ?? item.symbol;
  const what = `orden de ${sell ? 'venta' : 'compra'}`;
  /** Al guardar, estos botones desaparecen: el foco pasa al lápiz de la sección en vez de perderse. */
  const run = (data: ItemPatch, done: () => void) => {
    if (save.isPending) return;
    const next = (box.current?.closest('.sheet__section:has(.sheet__edit)') ?? box.current?.closest('form'))?.querySelector<HTMLElement>('.sheet__edit');
    save.mutateAsync({ id: item.id, data }).then(() => { next?.focus({ preventScroll: true }); done(); }, toastError('No se pudo guardar.'));
  };
  /** La orden entera: si otro dispositivo la ha quitado mientras tanto, una fecha suelta no la devolvería. */
  const order = (until: string | null): ItemPatch => (sell
    ? { sellOrderActive: true, sellOrderPrice: item.sellOrderPrice, sellOrderUntil: until }
    : { orderActive: true, orderPrice: item.orderPrice, orderUntil: until });
  const renew = (until: string) =>
    run(order(until), () => toast(`${name}: ${what} hasta el ${shortDate(until)}.`));
  const remove = () => {
    const back = order(sell ? item.sellOrderUntil : item.orderUntil);
    run(sell ? { sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null } : { orderActive: false, orderPrice: null, orderUntil: null }, () =>
      toast(`${name}: ${what} quitada.`, {
        action: {
          label: 'Deshacer',
          about: `order:${item.id}:${side}`,
          onClick: async () => {
            // Si mientras tanto se ha puesto otra (aquí o en otro dispositivo), no se pisa.
            const now = (await api.watchlist(item.listId)).rows.find((r) => r.item.id === item.id)?.item;
            if (now && !(sell ? now.sellOrderActive : now.orderActive)) await api.updateItem(item.id, back);
            await invalidateUserData(qc, USER_DATA.items);
          },
        },
      }));
  };
  return (
    // La fila entera abre la edición al pulsarla: estos botones y el calendario, no.
    <span ref={box} className="order-renew" onClick={(e) => e.stopPropagation()}>
      <DateField value="" min={tomorrow()} onChange={renew} trigger="Renovar" label={`Renovar la ${what}`} className="order-renew__btn" disabled={save.isPending} />
      <button type="button" className="order-renew__btn order-renew__btn--quiet" aria-label={`Quitar la ${what}`} disabled={save.isPending} onClick={remove}>Quitar</button>
    </span>
  );
}
