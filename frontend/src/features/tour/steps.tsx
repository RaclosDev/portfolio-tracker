import type { TourStep } from './Tour.tsx';

/** Celda de la primera fila de la tabla para una columna dada. */
const cell = (col: string) => `.wl-table tbody tr:first-child td.col-${col}`;

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Bienvenido a Portfolio Tracker',
    body: (
      <>
        <p>
          Aquí vigilas acciones y ETF: a qué distancia están de tus precios de compra y de venta, cuánto potencial les dan
          los analistas y cuánto invertirías.
        </p>
        <p>Te enseño cada parte en un minuto. Puedes moverte con las flechas ← → del teclado o salir con Esc.</p>
      </>
    ),
  },
  {
    target: ['.tabs', '.list-picker'],
    title: 'Listas',
    body: (
      <p>
        Puedes tener varias listas (p. ej. "Vigilar nuevas", "Dividendos"). Cambia entre ellas con este menú y crea
        una nueva con <strong>Nueva lista…</strong>. El número es cuántos valores tiene cada una.
      </p>
    ),
  },
  {
    target: ['[data-tour="portfolio"]', '.list-picker'],
    title: 'Cartera',
    body: (
      <>
        <p>
          Tu cartera real a partir del registro de operaciones (compras, ventas, dividendos, scrip…): lo que tienes, lo
          que ya vendiste, lo cobrado y el informe para la <strong>Renta</strong>. Puedes importar tu Excel de cartera.
        </p>
        <p>
          Cuando compres algo de esta lista, abre su fila y pulsa <strong>«Compra»</strong>: pasa a la cartera con
          la compra prevista ya rellenada. Si ya lo tienes, verás también <strong>«Venta»</strong> y{' '}
          <strong>«Cobro»</strong>.
        </p>
      </>
    ),
  },
  {
    target: '.chip',
    title: 'Tipo de cambio en vivo',
    body: (
      <p>
        Cuántos dólares (u otra divisa) vale 1 €. Se usa para calcular las acciones y pasar a euros los importes de los
        valores que cotizan en otra moneda. Ya no tienes que actualizarlo a mano.
      </p>
    ),
  },
  {
    target: '[data-tour="refresh"]',
    title: 'Actualización',
    body: (
      <>
        <p>
          Con la lista en pantalla, los precios se refrescan solos cada pocos segundos. Pasa el ratón por este icono para
          ver cuándo fue la última vez, de dónde vienen los precios y si alguno no ha cargado; púlsalo para forzarla.
        </p>
        <p className="muted">
          Las bolsas europeas suelen ir unos 15 min retrasadas. El consenso de analistas se renueva cada 12 h.
        </p>
      </>
    ),
  },
  {
    target: ['#watchlist-highlights', '.highlights-toggle'],
    title: 'Lo importante, arriba',
    body: (
      <>
        <p>
          Esta línea responde a la pregunta principal: qué valores están ya <strong>en zona de compra</strong> y
          cuáles están <strong>muy cerca</strong> de tu precio. También dice cuáles están{' '}
          <strong>en zona de venta</strong> o a punto, y qué órdenes caducan pronto.
        </p>
        <p>Pulsa un nombre para ir directamente a su fila.</p>
      </>
    ),
  },
  {
    target: '.side-filter',
    title: 'Compra o venta',
    body: (
      <p>
        <strong>Compra</strong> deja solo los valores que esperas comprar y <strong>Venta</strong>, los que esperas vender,
        ordenados por lo que les falta para llegar a esos precios. <strong>Todos</strong> los junta.
      </p>
    ),
  },
  {
    target: ['.status-filter', '.watchlist-filter-trigger'],
    title: 'Filtrar por estado',
    body: (
      <>
        <p>
          <strong>En zona</strong>: el precio ya está por debajo de alguno de tus niveles (parpadean para que no se te
          pasen). <strong>Cerca</strong>, <strong>Lejos</strong> y <strong>Muy lejos</strong>: según lo que le falta caer;
          los porcentajes se cambian en Ajustes, Estados y umbrales. <strong>Cerca de venta</strong>: el precio ya ha
          subido hasta alguno de tus precios de venta o le falta muy poco. <strong>Con orden</strong>: las que tienes puestas en el banco.
        </p>
        <p>El número es cuántos valores hay en cada estado. Pulsa uno para filtrar y otra vez para quitarlo.</p>
      </>
    ),
  },
  {
    target: ['.search', '.watchlist-search-btn'],
    title: 'Buscar en la lista',
    body: <p>Filtra al momento por nombre, ticker o el texto de tus notas.</p>,
  },
  {
    target: ['.tag-filters', '.watchlist-filter-trigger'],
    title: 'Filtrar por tipo y divisa',
    body: (
      <p>
        Muestra solo <strong>acciones</strong> o solo <strong>ETF</strong>, y solo los valores en una divisa (EUR, USD…).
        También puedes pulsar directamente la etiqueta «USD» o «ETF» de cualquier fila.
      </p>
    ),
  },
  {
    target: '[data-tour="add"]',
    title: 'Añadir un valor',
    body: (
      <p>
        Abre el formulario para añadir una acción o ETF. Puedes buscar por nombre, ticker o ISIN y ver la cotización
        antes de guardar. Ahí pones tus precios de compra y de venta, el objetivo del bróker, el importe y las órdenes.
      </p>
    ),
  },
  {
    target: cell('name'),
    title: 'Valor',
    body: (
      <>
        <p>
          Nombre, ticker y bolsa. Las etiquetas indican la divisa (EUR, USD…; las que no son euros van en color) y el
          tipo: ACC para acciones y ETF. Pulsa una etiqueta para ver solo esos valores.
        </p>
        <p>
          <strong>Pulsa la fila</strong> para desplegar su detalle: el gráfico con tus precios, la orden y los objetivos
          marcados, y todos sus datos.
        </p>
        <p>
          La franja de color a la izquierda resume la fila: <span className="tour-key tour-key--reached">verde</span> en
          zona de compra, <span className="tour-key tour-key--veryNear">verde claro</span> muy cerca,{' '}
          <span className="tour-key tour-key--near">amarillo</span> cerca y un fondo{' '}
          <span className="tour-key tour-key--order">de color</span> con orden puesta.
        </p>
      </>
    ),
  },
  {
    target: cell('price'),
    title: 'Precio actual',
    body: (
      <p>
        Última cotización y variación del día. Si aparece un triángulo de aviso junto al precio, es que no se pudo
        conectar y se muestra el último dato guardado.
      </p>
    ),
  },
  {
    target: cell('trend'),
    title: 'Tendencia de 3 meses',
    body: (
      <p>
        Cómo ha ido el precio en los últimos 3 meses: verde si sube en el periodo, rojo si baja. La línea discontinua
        es tu compra 1, para ver si se acerca o se aleja.
      </p>
    ),
  },
  {
    target: cell('level0'),
    title: 'Precios de compra 1, 2 y 3',
    body: (
      <p>
        Tu precio de entrada y cuánto tiene que caer la cotización para llegar (negativo = falta caída). Pulsa el precio
        para cambiarlo ahí mismo (Enter guarda, Esc cancela). Color:{' '}
        <span className="pill pill--reached">✓ alcanzado</span> <span className="pill pill--veryNear">muy cerca</span>{' '}
        <span className="pill pill--near">cerca</span>{' '}
        <span className="pill pill--far">lejos</span> <span className="pill pill--veryFar">muy lejos</span>
      </p>
    ),
  },
  {
    target: cell('sell0'),
    title: 'Precios de venta 1, 2 y 3',
    body: (
      <p>
        Lo mismo para vender: a qué precio quieres hacerlo y cuánto tiene que subir la cotización para llegar. Se cambian
        igual, pulsándolos. Al llegar, el valor pasa a <span className="pill pill--sell">zona de venta</span>. También se
        ponen desde la ficha de lo que ya tienes, en Cartera.
      </p>
    ),
  },
  {
    target: cell('broker'),
    title: 'Objetivo del bróker',
    body: (
      <p>
        El precio objetivo que te da tu bróker (p. ej. Renta 4), introducido a mano, y el potencial de subida desde el
        precio actual.
      </p>
    ),
  },
  {
    target: cell('consensus'),
    title: 'Consenso de analistas',
    body: (
      <p>
        Precio objetivo medio de los analistas que cubren el valor, su potencial, cuántos analistas son y la
        recomendación media. Se obtiene automáticamente de Yahoo Finance. Los ETF no tienen consenso.
      </p>
    ),
  },
  {
    target: [cell('shares')],
    title: 'Acciones',
    body: (
      <p>
        Cuántas acciones comprarías: importe a invertir ÷ precio de entrada (con el tipo de cambio si no es en euros).
        "auto" significa que se redondea solo a la unidad superior; si fijas tú un número, debajo verás el cálculo exacto.
      </p>
    ),
  },
  {
    target: cell('net'),
    title: 'Importe y diferencia',
    body: (
      <p>
        <strong>Importe</strong>: lo que pagarías (acciones × precio de entrada), en euros y en su divisa.{' '}
        <strong>Ahorro</strong>: lo que ahorras frente a comprar hoy al precio actual, en euros.
      </p>
    ),
  },
  {
    target: ['.wl-table tbody tr.row--order td.col-order', '.wl-table th.col-order'],
    title: 'Órdenes en el banco',
    body: (
      <p>
        Si tienes una orden de compra o de venta puesta, aquí ves el precio límite, hasta cuándo es válida y los días que quedan.
        Se marca en rojo cuando caduca para que la renueves o la quites.
      </p>
    ),
  },
  {
    target: cell('actions'),
    title: 'Editar',
    body: (
      <p>
        Pulsa el lápiz o haz doble clic en cualquier fila para cambiar niveles, objetivo, importe, orden o notas, o para quitar
        el valor de la lista.
      </p>
    ),
  },
  {
    target: '.wl-table thead',
    title: 'Ordenar',
    body: (
      <p>
        Por defecto sale arriba <strong>lo más cercano a uno de tus precios</strong>, de compra o de venta. Pulsa el título
        de una columna para ordenar por ella, otra vez para invertir y una tercera para volver al orden de siempre.
      </p>
    ),
  },
  {
    target: '[data-tour="settings"]',
    title: 'Ajustes',
    body: (
      <>
        <p>Todo es personalizable, ordenado por categorías:</p>
        <ul>
          <li><strong>General</strong>: importe por defecto, divisa base y frecuencia de actualización.</li>
          <li><strong>Estados y umbrales</strong>: qué es cerca, lejos y muy lejos, y el parpadeo.</li>
          <li>
            <strong>Aspecto</strong>: tema claro u oscuro, densidad, tamaño de letra, colores y columnas, incluidas las
            opcionales de PER, rentabilidad por dividendo, capitalización y fechas de resultados y dividendo.
          </li>
          <li><strong>Notificaciones</strong>: avisos de Windows y segundo plano.</li>
          <li><strong>Listas</strong> y <strong>Copias de seguridad y Excel</strong>: exportar todo a .xlsx o importar desde Excel o CSV.</li>
        </ul>
      </>
    ),
  },
  {
    title: 'Avisos en el móvil y en el PC',
    body: (
      <>
        <p>
          El servidor vigila los precios todo el día, aunque no tengas la web abierta, y te avisa con una notificación cuando
          un valor llega a uno de tus precios de compra o de venta, se queda muy cerca, toca una orden o la orden va a
          caducar. En los ajustes eliges qué avisos quieres de cada lado.
        </p>
        <p>
          Actívalas en <strong>Ajustes → Notificaciones</strong> en cada dispositivo donde quieras recibirlas. En el móvil,
          añade antes la web a la pantalla de inicio.
        </p>
      </>
    ),
  },
  {
    target: '[data-tour="settings"]',
    title: '¡Listo!',
    body: <p>Cuando quieras repasar esta explicación, ábrela desde <strong>Ajustes → General → Ver la guía</strong>.</p>,
  },
];
