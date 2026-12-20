# Gráfico de Portfolio Tracker frente a TradingView: lista completa

## Estado (18/12/2026, tras los PR #264 a #279)

**Hecho:**
- Aspecto: colores, decimales, rejilla, letra, cruz del cursor y volumen superpuesto. Colores de MACD, RSI y Bollinger como en TradingView.
- Paneles: varios indicadores por panel; arrastrar entre paneles; botones de subir, bajar, maximizar, plegar y quitar; alto que se arrastra y se guarda.
- Escalas: menú del eje, modos normal, %, indexada a 100 y log, invertir, auto, cuenta atrás, máximo y mínimo, cierre anterior y »|.
- Barra superior: buscador, «+» para comparar, intervalos favoritos, 11 tipos de gráfico, plantillas propias, Alerta, Repetición, ajustes, cámara, árbol de objetos y ventana de datos.
- Leyenda: bolsa con punto de mercado, ojo, plegar y opciones de la línea de estado.
- 26 herramientas de dibujo nuevas, con niveles de Fibonacci editables, visibilidad por intervalo, clonar, copiar y pegar, y orden.
- Ajustes del gráfico, repetición de barras, ir a una fecha, separadores de sesión, dividendos en el gráfico y marca de agua.
- Indicadores: fuente (cierre, apertura, HL2…), desplazamiento y RSI con su media.
- Disposición de 1 a 4 gráficos (lado a lado, uno encima de otro, 3 o 4), con su símbolo en cada uno y el cursor sincronizado.
- Perfil de volumen del rango visible (VRVP) con POC y área de valor.
- Escala a la izquierda o a la derecha, intervalos personalizados (3m, 2h, 2D…), escribir un número para cambiar de intervalo y zona horaria en el reloj.
- Cursores (cruz, punto, flecha y goma de borrar), zona de zoom, patrones Cypher, tres impulsos, triángulo y ABC de Elliott, arco, curva, rectángulo girado y emojis.
- Indicadores nuevos (SMMA, VWMA, %B, ancho de Bollinger, volatilidad histórica, Elder, Chande, DPO) e indicador sobre indicador.
- Comparar hasta 5 símbolos a la vez, cada uno en % o superpuesto con su propia escala, con su fila en la leyenda.
- Imán débil y fuerte, «+» junto a la escala (aviso, línea horizontal, copiar precio; Alt + A), herramientas favoritas en una barra flotante y plegar la barra de dibujo.
- Cuadrado de Gann, texto anclado a la pantalla, comentario, señal y nota de precio.
- Selección múltiple de dibujos con Ctrl + clic (se mueven, colorean y borran juntos) y plantillas de estilo por tipo de dibujo, con una predeterminada.
- 21 indicadores más: TEMA, ALMA, LSMA, envolvente, PPO, Fisher, Vortex, Coppock, KST, BOP, choppiness, RVGI, índice de masa, Elder Ray, TSI, A/D, EOM, PVT, oscilador de volumen, desviación típica e índice de úlcera.
- Avisos al cruzar una línea de tendencia y avisos sobre indicadores (SMA, EMA, WMA, RSI, MACD, Bollinger), vigilados en el servidor con la app cerrada.

**Pendiente:**
- Grandes:
  - Renko, Kagi y Punto y figura. Pueden poner varios ladrillos en la misma fecha y la librería no lo admite; hay que cambiar el eje de tiempo.
- Medianas:
  - Sesión ETH/RTH (9.4).
  - Sesiones extendidas sombreadas (8.8).
  - Más indicadores del catálogo (11.11): ya hay 54, TradingView trae más de 100.
- Pequeñas:
  - Noticias (14.3).
  - Precio tick a tick (14.5).

La tabla de abajo es el inventario inicial, antes de estos cambios.

---

Estado actual (main, 17/12/2026) comparado con el gráfico de TradingView en tema oscuro.
Leyenda: ✅ ya está igual · 🟡 está pero distinto · ❌ falta

El motor ya es de TradingView (lightweight-charts 5.3), así que casi todo es configuración y capas propias encima.
Lo único que no se copia es su marca: iconos propios con el mismo tamaño y trazo, y el logo pequeño de la licencia se queda.

---

## 1. Lienzo, colores y tipografía

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 1.1 | Fondo | `#131722` (o `#0F0F0F` en el tema nuevo) | superficie de la app, transparente | 🟡 |
| 1.2 | Rejilla | líneas `#2A2E39` muy tenues, verticales y horizontales | `--border`, más marcada | 🟡 |
| 1.3 | Borde de los ejes | casi invisible, mismo tono que la rejilla | `--border` | 🟡 |
| 1.4 | Letra de ejes y leyenda | `-apple-system, Trebuchet MS, Roboto, Ubuntu`, 12 px, `#B2B5BE` | letra de la app, 11 px | 🟡 |
| 1.5 | Vela alcista | cuerpo, borde y mecha `#089981` | `--up` (verde más chillón) | 🟡 |
| 1.6 | Vela bajista | `#F23645` | `--down` | 🟡 |
| 1.7 | Ancho de las velas | `barSpacing` 6 de inicio, cuerpo con hueco de 1 px | parecido | ✅ |
| 1.8 | Marca de agua del símbolo (opcional en TV) | apagada por defecto | no hay | ✅ |
| 1.9 | Logo TV abajo a la izquierda | sí | sí | ✅ |

## 2. Decimales y formato de números

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 2.1 | Decimales del eje | los del tick del mercado: 2 en EE. UU., 3 en BME por debajo de 10 € | hasta 5 (`80,00000`) porque mira máximos y mínimos con ruido | ❌ |
| 2.2 | Decimales de medias y bandas | los mismos que el precio | 5 (`62,64827`) | ❌ |
| 2.3 | Decimales del MACD | 2 | 5 | ❌ |
| 2.4 | Volumen | `16.45M`, `1.2K`, en español `16,45 M` | `16,45 M` | ✅ |
| 2.5 | Separador decimal | coma en español | coma | ✅ |
| 2.6 | Valores redondos en el eje (55, 60, 65) | sí, con el paso que elige la librería | sí, pero con los ceros sobrantes | 🟡 |

## 3. Barra superior

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 3.1 | Buscador de símbolo a la izquierda | caja con el ticker y una lupa; abre el buscador | el nombre va en la ficha, fuera del gráfico | ❌ |
| 3.2 | Botón «+» para comparar | junto al símbolo | botón «Comparar» con texto | 🟡 |
| 3.3 | Intervalos | 2-3 favoritos visibles y un desplegable con todos (segundos, minutos, horas, días, semanas, meses y rangos) | 9 botones siempre visibles | 🟡 |
| 3.4 | Intervalos personalizados (3m, 2h, 3D…) | sí, se añaden desde el desplegable | no | ❌ |
| 3.5 | Tipo de gráfico | un icono con desplegable: barras, velas, velas huecas, columnas, línea, línea con marcadores, escalones, área, HLC, línea base, Heikin Ashi, Renko, Kagi, Punto y figura, Line break, rango… | Velas / Línea | 🟡 |
| 3.6 | Indicadores | icono `ƒx` + «Indicadores»; abre la ventana con buscador y pestañas (Favoritos, Técnicos, Fundamentales, Plantillas…) | botón con ventana propia | 🟡 |
| 3.7 | Plantillas de indicadores | icono aparte con desplegable para guardar y cargar | hay plantillas fijas, no se guardan las tuyas | 🟡 |
| 3.8 | Alerta | botón «Alerta» con reloj | en la ficha («Aviso») y en el menú contextual | 🟡 |
| 3.9 | Repetición (Replay) | botón «Repetición de barras» | no | ❌ |
| 3.10 | Deshacer y rehacer | flechas en la barra | sí | ✅ |
| 3.11 | Diseños (layouts) de varios gráficos | botón de cuadrícula: 1, 2, 3, 4… gráficos sincronizados | no | ❌ |
| 3.12 | Guardar diseño / nombre del diseño | a la derecha | no hace falta (se guarda solo en la cuenta) | ✅ |
| 3.13 | Ajustes del gráfico (engranaje) | ventana con pestañas Símbolo, Línea de estado, Escalas, Lienzo, Operaciones, Alertas, Eventos | no | ❌ |
| 3.14 | Pantalla completa | icono a la derecha | sí | ✅ |
| 3.15 | Captura | icono de cámara: descargar, copiar imagen, copiar enlace | icono de compartir | 🟡 |
| 3.16 | Alto de la barra y separadores | 38 px, separadores verticales de 1 px entre grupos | más alta, sin separadores | 🟡 |

## 4. Barra de dibujo (izquierda)

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 4.1 | Ancho y estilo | 52 px, iconos de 28 px, trazo de 1,5 px; cada grupo con flechita para el desplegable | parecida | 🟡 |
| 4.2 | Cursores | cruz, punto, flecha, demostración, borrador | cruz | 🟡 |
| 4.3 | Líneas | tendencia, rayo, info, extendida, ángulo de tendencia, horizontal, rayo horizontal, vertical, cruz | tendencia, rayo, extendida, horizontal, rayo horizontal, vertical | 🟡 |
| 4.4 | Canales | paralelo, regresión, plano, disjunto | paralelo | 🟡 |
| 4.5 | Horquillas | Andrews, Schiff, Schiff modificada, interior | no | ❌ |
| 4.6 | Fibonacci | retroceso, extensión basada en tendencia, canal, zonas horarias, abanico, tiempo, círculos, espiral, arcos, cuña | retroceso | 🟡 |
| 4.7 | Gann | caja, cuadrado fijo, cuadrado, abanico | caja, cuadrado y abanico | ✅ |
| 4.8 | Patrones | XABCD, cifrado, ABCD, cabeza y hombros, triángulo, tres impulsos, ondas de Elliott | no | ❌ |
| 4.9 | Previsión | posición larga y corta, previsión, barras fantasma, proyección, rango de precios, rango de fechas, rango de fechas y precios | larga, corta, medir | 🟡 |
| 4.10 | Formas | pincel, rotulador, rectángulo, rectángulo girado, círculo, elipse, trayectoria, curva, polilínea, triángulo, arco, flechas | rectángulo, flecha | 🟡 |
| 4.11 | Texto y notas | texto, texto anclado, nota, comentario, globo, bandera, precio, etiqueta de precio, firma | todos (la firma es la «Señal») | ✅ |
| 4.12 | Iconos y emojis | sí | no | ❌ |
| 4.13 | Medir | regla | sí | ✅ |
| 4.14 | Zoom | lupa para zoom a una zona | botones de acercar y alejar | 🟡 |
| 4.15 | Imán débil / fuerte | dos modos | dos modos | ✅ |
| 4.16 | Dibujo continuo (mantener la herramienta) | candado de la herramienta | no | ❌ |
| 4.17 | Bloquear todos los dibujos | sí | sí | ✅ |
| 4.18 | Ocultar todos (dibujos, indicadores, posiciones…) | desplegable con opciones | ocultar dibujos | 🟡 |
| 4.19 | Árbol de objetos | panel con todos los dibujos e indicadores, reordenables | no | ❌ |
| 4.20 | Borrar | desplegable: dibujos, indicadores, todo | papelera | 🟡 |
| 4.21 | Favoritos de dibujo | barra flotante con tus herramientas favoritas | sí | ✅ |
| 4.22 | Plegar la barra | flecha para ocultarla | sí | ✅ |

## 5. Edición de dibujos

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 5.1 | Barra flotante al seleccionar | color de línea, relleno, grosor, estilo, plantilla, alerta, ajustes, bloquear, borrar, más | parcial | 🟡 |
| 5.2 | Ventana de ajustes del dibujo | Estilo, Texto, Coordenadas, Visibilidad por intervalo | parcial | 🟡 |
| 5.3 | Visibilidad por intervalo | mostrar un dibujo solo en ciertos intervalos | no | ❌ |
| 5.4 | Niveles editables del Fibonacci | activar, color y valor de cada nivel; extender a izquierda o derecha; fondo | niveles fijos | 🟡 |
| 5.5 | Clonar (Ctrl+arrastrar) y copiar/pegar (Ctrl+C/V) | sí | no | ❌ |
| 5.6 | Selección múltiple (Ctrl+clic o recuadro) | sí | Ctrl + clic: mover, colorear y borrar juntos | ✅ |
| 5.7 | Plantillas de estilo de dibujo | guardar y aplicar | guardar, aplicar y predeterminada por tipo | ✅ |
| 5.8 | Alerta sobre una línea de tendencia | sí | sí | ✅ |
| 5.9 | Orden (traer al frente, enviar al fondo) | sí | no | ❌ |
| 5.10 | Coordenadas del puntero al dibujar | etiquetas en los ejes | sí | ✅ |

## 6. Leyenda (línea de estado arriba a la izquierda)

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 6.1 | Línea del símbolo | `Nombre · 1D · NYSE` + punto de mercado abierto o cerrado | `Nombre · 1D ·` sin bolsa ni punto | 🟡 |
| 6.2 | Valores A M m C | etiquetas en gris, valores en el color de la vela | valores en verde fijo | 🟡 |
| 6.3 | Cambio de la vela | `+0,39 (+0,68 %)` en el color de la vela | sí | ✅ |
| 6.4 | Volumen en la línea del símbolo | opcional | no | ❌ |
| 6.5 | Botones al pasar el ratón por el símbolo | ocultar, ajustes, más | no | ❌ |
| 6.6 | Fila por indicador | nombre + parámetros + valores | sí | ✅ |
| 6.7 | Botones al pasar el ratón por un indicador | ojo, engranaje, papelera, «…» (mover a panel, fijar escala, copiar, añadir alerta…) | ojo, ajustes, quitar | 🟡 |
| 6.8 | Plegar la leyenda | flecha cuando hay muchos indicadores | no | ❌ |
| 6.9 | Valores bajo el cursor | la leyenda sigue al cursor y vuelve a la última vela al salir | sí | ✅ |
| 6.10 | Fondo de la leyenda | sin fondo; con muchas filas, degradado tenue | sin fondo | ✅ |

## 7. Escala de precios (derecha)

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 7.1 | Ancho | se ajusta a la etiqueta más larga | sí (pero ancha por los 5 decimales) | 🟡 |
| 7.2 | Etiqueta del último precio | color de la vela, con la cuenta atrás de cierre debajo | color, sin cuenta atrás | 🟡 |
| 7.3 | Línea del último precio | punteada del color de la vela | sí | ✅ |
| 7.4 | Etiqueta del cierre anterior y extendidas | opcional (pre y post mercado) | no | ❌ |
| 7.5 | Máximo y mínimo visibles marcados | opcional | no | ❌ |
| 7.6 | Etiquetas de indicadores en la escala | sí, del color del indicador | solo en los paneles inferiores | 🟡 |
| 7.7 | Nombre en la etiqueta (`EMA 20`) | opcional | no | ❌ |
| 7.8 | Arrastrar la escala para estirar | sí | sí (lo da la librería) | ✅ |
| 7.9 | Doble clic en la escala: autoajuste | sí | sí | ✅ |
| 7.10 | Botón «A» (auto), «L» (log), «%» en la esquina | abajo a la derecha | Lineal / Log / % en la barra de abajo | 🟡 |
| 7.11 | Escala invertida | sí | no | ❌ |
| 7.12 | Escala indexada a 100 | sí | no | ❌ |
| 7.13 | Escala izquierda / dos escalas | sí, se elige por serie | no | ❌ |
| 7.14 | Menú contextual de la escala | modos, etiquetas, fijar escala, mover a la izquierda… | no | ❌ |
| 7.15 | Botón «+» al pasar por la escala | añadir alerta / orden en ese precio | aviso, línea horizontal y copiar precio | ✅ |
| 7.16 | Etiquetas de tus líneas (Compra 1, 2, 3) | etiqueta en la escala con título opcional a la izquierda y sin solaparse | etiqueta aparte a la izquierda, se pisan (`56,50000` tapado) | 🟡 |

## 8. Escala de tiempo (abajo)

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 8.1 | Marcas | meses, días, años en negrita al cambiar | parecido | ✅ |
| 8.2 | Etiqueta del cursor | `mar 16 dic '26` | parecida | 🟡 |
| 8.3 | Arrastrar para comprimir o estirar | sí | sí | ✅ |
| 8.4 | Doble clic: restablecer | sí | no | ❌ |
| 8.5 | Botón «ir a la última vela» (»|) | aparece al desplazarse | no | ❌ |
| 8.6 | Ir a una fecha | icono de calendario | no | ❌ |
| 8.7 | Separadores de sesión (diario en intradía) | opcional | no | ❌ |
| 8.8 | Sesiones extendidas sombreadas | sí | no | ❌ |
| 8.9 | Eventos sobre el eje: dividendos (D), resultados (E), splits (S) | iconos en la base, con globo | dividendos en ajuste, sin iconos | 🟡 |

## 9. Barra inferior

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 9.1 | Rangos 1D 5D 1M 3M 6M YTD 1A 5A Todo | solo la etiqueta, 12 px, sin cambio debajo | con el % debajo de cada uno | 🟡 |
| 9.2 | Cambiar el rango cambia el intervalo | sí (1D→1m, 5D→5m, 1M→30m, 3M→1h, 6M→2h…) | depende | 🟡 |
| 9.3 | Hora y zona horaria a la derecha | `21:52:10 (UTC+1)`, clic para cambiarla | no | ❌ |
| 9.4 | Ajuste de sesión (ETH/RTH) | sí | no | ❌ |
| 9.5 | `%`, `log`, `auto` como texto a la derecha | sí | Lineal, Log, % | 🟡 |
| 9.6 | Pestañas del pie | Buscador de acciones, Notas, Editor de Pine, Probador de estrategias, Panel de operaciones | no aplica | — |

## 10. Paneles

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 10.1 | Volumen | superpuesto en el panel principal, 20 % de abajo, barras al 50 % de opacidad del color de la vela, sin media | panel propio con media | ❌ |
| 10.2 | Separador entre paneles | 1 px, se arrastra para cambiar el alto | separador fijo | 🟡 |
| 10.3 | Botones del panel al pasar el ratón | subir, bajar, maximizar, plegar, borrar | no | ❌ |
| 10.4 | Maximizar un panel (doble clic) | sí | no | ❌ |
| 10.5 | **Arrastrar un indicador de un panel a otro** | arrastrando su fila de la leyenda, o «Mover a» → panel nuevo, panel de arriba o de abajo, o superponer | no | ❌ |
| 10.6 | Superponer un oscilador al precio | sí, con su propia escala | no | ❌ |
| 10.7 | Varios indicadores en un mismo panel | sí | no (uno por panel) | ❌ |
| 10.8 | Reordenar paneles | flechas arriba/abajo | no | ❌ |
| 10.9 | Alto inicial de los paneles | proporciones de TV (precio ~ 3/4) | 0,32 por oscilador | 🟡 |
| 10.10 | Recordar el alto de cada panel | sí | no | ❌ |

## 11. Indicadores

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 11.1 | MACD | MACD azul `#2962FF`, señal naranja `#FF6D00`, histograma de 4 tonos (`#26A69A`, `#B2DFDB`, `#FF5252`, `#FFCDD2`) | naranja y amarillo, histograma de 2 tonos | 🟡 |
| 11.2 | RSI | morado `#7E57C2`, niveles 70/50/30, fondo `rgba(126,87,194,0.1)` entre 30 y 70 | verde, sin la línea de 50 | 🟡 |
| 11.3 | RSI con media (SMA 14 amarilla) | sí, por defecto en el RSI nuevo | no | ❌ |
| 11.4 | Bandas de Bollinger | base `#2962FF`, bandas `#F23645` y `#089981`, relleno azul tenue | colores propios | 🟡 |
| 11.5 | Medias | grosor 1, color de la paleta de TV | grosor 1 | ✅ |
| 11.6 | Ventana de ajustes | pestañas Entradas, Estilo, Visibilidad; color, grosor, tipo de trazo, precisión, «etiquetas en escala», visibilidad por intervalo | entradas y color | 🟡 |
| 11.7 | Fuente de la media (cierre, apertura, HL2, HLC3, OHLC4) | sí | cierre | ❌ |
| 11.8 | Desplazamiento (offset) | sí | no | ❌ |
| 11.9 | Indicador sobre indicador | sí | no | ❌ |
| 11.10 | Buscador de indicadores | con pestañas y favoritos (estrella) | grupos sin favoritos | 🟡 |
| 11.11 | Catálogo | más de 100 integrados | 54 | 🟡 |
| 11.12 | Perfil de volumen (VPVR) | sí | no | ❌ |
| 11.13 | Alertas sobre un indicador (RSI cruza 30…) | sí | sí | ✅ |

## 12. Interacción

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 12.1 | Cruz del cursor | discontinua `#9598A1`, etiquetas con fondo `#363A45` | discontinua, fondo claro | 🟡 |
| 12.2 | Rueda: zoom centrado en el cursor | sí | sí | ✅ |
| 12.3 | Arrastre con inercia | sí | sí | ✅ |
| 12.4 | Atajos: Alt+T, Alt+H, Alt+V, Alt+F… | sí | T, H, J, V, F | 🟡 |
| 12.5 | Teclear para cambiar de símbolo o intervalo (`1` `5` `D` + Intro) | sí | no | ❌ |
| 12.6 | Flechas ← → para moverse vela a vela; Ctrl + flechas para zoom | sí | no | ❌ |
| 12.7 | Menú contextual del gráfico | restablecer vista, copiar precio, añadir alerta, comprar/vender, dibujar línea, ocultar, ajustes… | parcial | 🟡 |
| 12.8 | Clic en vela: datos en ventana (Data Window) | panel lateral con todos los valores | no | ❌ |
| 12.9 | Restablecer la vista (Alt+R) | sí | no | ❌ |
| 12.10 | Móvil: arrastrar con dos dedos y pulsación larga para la cruz | sí | sí | ✅ |

## 13. Comparar

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 13.1 | Varios símbolos a la vez | sí | uno | 🟡 |
| 13.2 | Escala en % automática al comparar | sí | sí | ✅ |
| 13.3 | Superponer con escala de precio propia | opción «Superponer» | no | ❌ |

## 14. Datos y eventos

| # | Elemento | TradingView | Ahora | Estado |
|---|---|---|---|---|
| 14.1 | Ajuste por dividendos | sí | sí | ✅ |
| 14.2 | Marcas de resultados, dividendos y splits | iconos en la base | no | ❌ |
| 14.3 | Noticias en el gráfico | iconos | no | ❌ |
| 14.4 | Tus compras y ventas en el gráfico | marcas de ejecución (flechas) | no (solo líneas de compra) | ❌ |
| 14.5 | Precio en directo | tick a tick | cada pocos segundos | 🟡 |

---

## Lo que hace falta construir de verdad (no es solo configuración)

- **Paneles con varios indicadores y arrastre entre paneles (10.5–10.8).** La librería ya lo permite desde la versión 5 (`series.moveToPane`, `pane.moveTo`). Falta la interacción de arrastrar la fila de la leyenda y los botones del panel.
- **Separador de paneles arrastrable (10.2).** La librería no lo trae: hay que hacer una capa propia y guardar los altos en la cuenta.
- **Desplegable de tipos de gráfico (3.5).** Barras, velas huecas, área, línea base y escalones salen de la librería. Heikin Ashi se calcula aparte. Renko, Kagi y Punto y figura cambian el eje de tiempo y son lo más costoso.
- **Herramientas de dibujo nuevas (4.x).** Cada familia es una primitiva propia en `DrawingsPrimitive.ts`.
- **Ventana de ajustes del gráfico (3.13) y de cada indicador (11.6).**
- **Árbol de objetos (4.19) y Data Window (12.8).**
- **Repetición de barras (3.9) y varios gráficos en cuadrícula (3.11).** Son funciones grandes por sí solas.

## Propuesta de orden

1. **Aspecto (lo que más se ve, 1–2 días):** secciones 1, 2, 10.1, 11.1–11.4, 12.1, 7.16 y 9.1.
2. **Paneles y escalas (3–4 días):** 10.2–10.10, 7.2, 7.10–7.14 y 8.4–8.5.
3. **Barras superior y leyenda (2–3 días):** 3.x, 6.x y 9.3.
4. **Dibujo (una semana o más):** 4.x y 5.x, por familias.
5. **Funciones grandes:** tipos de gráfico exóticos, Replay, cuadrícula, Data Window y eventos.
