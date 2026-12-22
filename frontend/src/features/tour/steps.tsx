import type { TourStep } from './Tour.tsx';

export const TOUR_STEPS: TourStep[] = [
  {
    target: ['.tabs', '.list-picker'],
    title: 'Tus listas',
    body: 'Cambia de lista o crea una nueva.',
  },
  {
    target: ['[data-tour="add"]', '.bottombar button[title="Añadir"]'],
    title: 'Añade un valor',
    body: 'Ponle el precio al que quieres comprar o vender.',
  },
  {
    target: '.watchlist-toolbar',
    title: 'Encuentra lo que buscas',
    body: 'Elige compra o venta, busca un valor o abre los filtros.',
  },
  {
    target: '.wl-table tbody tr:first-child td.col-name',
    title: 'Abre un valor',
    body: 'Tócalo para ver su gráfico, tus precios y sus datos.',
  },
  {
    target: '[data-tour="settings"]',
    title: 'Ajustes',
    body: 'Aquí activas los avisos y puedes repetir esta guía.',
  },
];
