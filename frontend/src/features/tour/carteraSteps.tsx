import type { TourStep } from './Tour.tsx';

export const CARTERA_TOUR_STEPS: TourStep[] = [
  {
    target: '.cartera-tabs',
    title: 'Tu cartera por secciones',
    body: 'Mira lo que tienes, lo que cobras y lo que ya vendiste.',
  },
  {
    target: ['[data-tour="operation"]', '.bottombar button[title="Añadir"]'],
    title: 'Añade operaciones',
    body: 'Apunta tus compras, ventas y cobros.',
  },
  {
    target: '#cartera-tab-registro',
    title: 'Importa tu historial',
    body: 'En Registro puedes traer el Excel o CSV de tu bróker.',
  },
  {
    target: '#cartera-tab-abiertas',
    title: 'Abre un valor',
    body: 'Toca uno de esta sección para ver sus operaciones y poner precios de venta.',
  },
  {
    target: '[data-tour="settings"]',
    title: 'Ajustes',
    body: 'Aquí activas los avisos y puedes repetir esta guía.',
  },
];
