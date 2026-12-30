# Registro de cambios

Lo que cambia para quien usa Portfolio Tracker o lo despliega. El detalle de cada cambio está en su pull request.

**Formato.** Una entrada por día de despliegue, la más reciente arriba, con el título `## AAAA-MM-DD` y los cambios agrupados por área (Cálculos y renta, Seguridad, Backend, Web, Gráfico, Operación…). Cada línea dice qué cambia en una frase y termina con el número del pull request. Lo que obliga a hacer algo al desplegar (una variable nueva, una migración) va también en **Al desplegar**. Las actualizaciones de dependencias solo se apuntan si arreglan una vulnerabilidad o cambian el comportamiento.

## 2026-12-30

### Cartera

- Si corriges un dato y vuelves enseguida al de antes, también se guarda, aunque la conexión sea lenta o se corte (#416).
- Los avisos con «Deshacer» ya no tapan el título ni los botones de un formulario abierto (#415).
- Los campos de texto de Cartera no dejan escribir más de lo que se puede guardar (#415).
- Después de imprimir o cancelar, la página y la ficha abierta siguen donde estaban (#415).
- Al vender todo un valor y volver a comprarlo otro día, cada bróker enseña solo lo que tiene (#408).
- Las cantidades con siete u ocho decimales, como las de Bitcoin, se ven enteras, también en Excel (#408).
- Al vender, «Tienes» ya no repite el total si está todo en un bróker (#408).
- El PDF del Registro lleva todas las operaciones y su bróker, y los de la cartera salen sin casillas, botones ni avisos (#408).
- Al apuntar una orden completada de un valor que tienes en otra bolsa o divisa, salen tu posición y el importe correcto en euros (#404).
- Un precio en peniques ya no se toma por libras si falta la cotización (#404).
- «Revisar y apuntar» avisa si no se puede cargar la cartera (#404).
- «¿Y si vendo?»: con cantidades pequeñas de Bitcoin, «25 %», «Mitad» y «75 %» ponen la parte exacta, y las acciones por bróker se ven con todos sus decimales (#402).
- «Vender todas» propone las acciones que constan en el bróker elegido, sin decimales inventados (#402).
- Editar un dividendo importado ya no borra sus acciones ni su precio (#402).
- El aviso de vender más de lo que hay enseña hasta ocho decimales (#402).
- El aviso con «Deshacer» ya no tapa la barra de selección del Registro (#396).
- Un bróker escrito con otras mayúsculas es el que ya tienes (#396).
- «Vender todas» ya no propone cantidades negativas (#396).
- Al cambiar el tipo de una operación no se guarda lo que deja de verse (#396).
- En los datos de un valor, dejarlo todo como estaba no pregunta al salir (#396).
- Una operación borrada deja de contar como seleccionada (#396).
- «vs índice»: con la página abierta, el índice se pone al día cada minuto, como tu cartera (#393).
- Pesos objetivo: al repartir una aportación, las criptomonedas se proponen en fracciones (#393).
- El precio medio de lo comprado en euros que cotiza en dólares sale bien también cuando el bróker redondea el precio (#387).
- Un valor comprado en euros que cotiza en otra divisa ya enseña bien su precio medio, y se pueden apuntar más compras y guardar sus datos (#382).
- Al cambiar de valor en una operación nueva, el ticker cambia con él (#382).
- «Vender todas» escribe la cantidad exacta (#382).
- El Registro no se queda vacío por un filtro que ya no existe (#382).
- Una compra a 0 € explica cómo apuntar acciones gratis (#382).
- Al guardar una operación, los errores del servidor salen junto a su campo y sin nombres técnicos (#381).
- Una venta sin precio ni total ya no se guarda con 0 €: se pide el importe. Un 0 escrito a propósito sigue valiendo (#373).
- Al cambiar una operación a un valor en otra divisa, el cambio es el de ese día y no un 1 (#373).
- Una compra guardada en euros sigue en euros al abrirla, aunque la cotización sea de otra bolsa (#373).
- Al tocar una mitad de un traspaso se retira el «Deshacer» que ya no podía cumplirse, y una mitad borrada vuelve con el importe actual (#373).
- Corregir el importe de un traspaso entre fondos lo cambia en los dos, y «Deshacer» lo devuelve en ambos. Antes había que borrarlo y volver a apuntarlo (#366).
- El «Deshacer» de una operación se retira al corregirla o borrarla, y respeta lo cambiado en otro dispositivo (#366).
- Vender antes de haber comprado dice la fecha en la que faltan acciones (#366).
- Un valor en peniques sin cotización se edita en peniques (#366).
- Un fondo con un traspaso en camino enseña su importe y su latente; Patrimonio pone «–» en un bróker si falta un precio (#366).

### Importar

- Un valor que cambia de ISIN sigue siendo el mismo al importar; si el archivo no lo deja claro, se elige (#409).
- La venta de derechos recibidos gratis ya no impide añadir lo demás y se puede apuntar como cobro (#409).
- Las acciones liberadas de DEGIRO e Interactive Brokers se proponen como scrip (#409).
- Los dividendos y derechos que el banco da en neto o en otra divisa se guardan con su bruto y su retención, o se preguntan (#403).
- Un formato recordado ya no confunde las comisiones (#403).
- Los traspasos entre fondos entran aunque el nombre no diga que lo son (#403).
- Las distintas clases de acciones de una empresa no se confunden (#403).
- Un bróker escrito con otras mayúsculas en el archivo es el que ya tienes (#402).
- Tu propio Excel: si trae ISIN y ticker, se usa el ticker; las filas que solo traen ISIN se buscan por él. «Objetivo %» y «Objetivo peso» ya no se leen como un precio objetivo (#401).
- Los dos extractos de eToro ya no duplican una compra cerrada por partes ni sus dividendos; en la duda, se pregunta (#398).
- Los splits de eToro se importan con su ratio, y las demás operaciones corporativas se avisan (#398).
- Al importar un Excel en una lista, los precios de compra y de venta que el archivo no trae se conservan, y una celda ilegible se avisa en vez de borrar el precio (#394).
- Un Excel sin la columna «Importe fijado» ya no fija el importe por defecto (#394).
- Si una copia no se puede restaurar, el motivo se entiende (#394).
- Tras cambiar operaciones de bróker, otro extracto del anterior ya no las duplica (#391).
- Una compra vendida en trozos no entra otra vez al importar las posiciones cerradas (#391).
- Comprar lo mismo en dos brókeres ya no aparta las demás compras ni sus dividendos porque una coincida en precio; si no está claro, se pregunta (#391).
- Dos extractos distintos del mismo bróker, o uno repetido tras cambiar el bróker en el Registro, ya no duplican operaciones (#385).
- Si corregiste a mano una operación importada, al volver a importar el archivo se pregunta en vez de añadirla otra vez (#385).
- DEGIRO: el coste de una orden ejecutada en varias partes se cuenta una sola vez (#385).
- Importar de varios brókeres: un split ya no se apunta dos veces, el dividendo de cada bróker entra y dos empresas con el mismo código se pueden separar (#374).
- Lo repetido sale al final, y en tu Excel se pregunta también al cambiar la comisión o el tipo (#374).
- Si vinculas un valor del archivo a uno de tu cartera, se recuerda en ese navegador y al mes siguiente no se duplica (#363).
- Una compra que ya tienes apuntada con otro identificador sale como posible duplicada (#363).
- Un valor que ya tienes en otra divisa se convierte a la guardada, en vez de bloquear el archivo (#363).
- XTB: las tasas y comisiones que van en su propia fila se suman a su operación (#363).
- Puedes añadir una repetida sin marcar las demás (#363).
- Se avisa si el archivo no trae operaciones (#363).

### Copias y Excel

- Al importar una lista y en los buscadores valen los tickers de Google Finance, como «BME:SAN» o «NASDAQ:AAPL» (#415).
- Subir dos veces el mismo Excel ya no quita ni repite precios de compra o venta (#415).
- Al importar el Excel de una lista, VERDADERO y FALSO valen como Sí y No en las órdenes, y lo que no se entiende se avisa sin quitar la orden que ya tenías (#413).
- Los avisos del Excel escriben los números con coma y sin decimales de más (#413).
- Al importar tu Excel, un dato que no vale se queda fuera y se avisa; ya no impide importar el resto (#410).
- Un Excel con el código numérico del banco y el ISIN vuelve a encontrar los valores (#410).
- La columna «Orden» se lee aunque el Excel acabe con un recuento (#410).
- Al importar un Excel en una lista, dos filas del mismo valor (una por ISIN y otra por ticker) cuentan una sola vez: vale la primera (#405).
- Se reconocen las columnas «Código ISIN», «Cód. ISIN», «ISIN code» y «Código valor» (#405).
- Si una copia no se puede restaurar, el motivo se dice siempre sin nombres técnicos (#405).
- Al quitar una orden desde el Excel ya no queda su fecha: la siguiente no nace caducada (#383).
- La vista previa enseña cómo quedará cada orden y avisa si se quita (#383).
- Los importes a invertir cambiados en el Excel cuentan aunque se cambie el título, y se avisa si están en otra divisa (#383).
- Tras restaurar en otro dispositivo, el efectivo se corrige solo aunque falle la conexión (#383).
- Excel de listas: cuentan los importes y las órdenes que cambies, y la vista previa los enseña bajo cada valor (#372).
- Un apóstrofo en el nombre de una lista ya no impide exportar (#372).
- Excel propio: si una fila corrige una operación ya guardada, se avisa en vez de añadirla otra vez; lo escrito a mano se comprueba (#367).
- Excel propio: conserva el sector y las notas de cada valor (#367).
- Importar: lo que se añade sale antes que lo repetido (#367).
- Excel de tus listas: cada hoja se propone para su lista aunque el nombre lleve símbolos o sea largo; si no se sabe cuál es, para una nueva (#364).
- Excel de tus listas: el importe por defecto ya no queda fijado en cada valor al volver a subirlo (#364).
- El Excel guardado como CSV conserva todos los decimales (#364).
- Restaurar una copia ya no descuadra el efectivo en otro dispositivo abierto (#364).
- Antes de restaurar se guarda copia también si solo hay ajustes, avisos o dibujos, y el aviso dice todo lo que cambia (#364).

### Evolución y renta

- «Hoy» solo aparece si todo lo que suma es de la sesión de hoy; si no, «Última sesión». Igual en el Resumen, En cartera, la ficha y el widget (#380).
- La ficha de un fondo dice de qué día es su variación (#380).
- El PDF lleva la hora en que se imprime, el nombre de la pestaña y avisa si hay filtros puestos (#380).
- Un bróker o un sector llamado «Otros» sale bien en Reparto (#380).
- Textos corregidos en la ayuda de retenciones y en la imagen de Evolución (#380).
- El PDF hecho desde el móvil sale igual que desde el ordenador, sin columnas cortadas ni hojas en blanco (#371).
- Renta: un nombre largo ya no esconde columnas en tableta (#371).
- «vs índice» avisa solo cuando faltan precios del índice, y los vuelve a pedir (#371).
- «vs índice» compara siempre los mismos días para tu cartera y para el índice; si faltan precios al empezar, no da cifra (#365).
- El 1 de enero, «vs índice» enseña su punto y un cero ya no sale en verde (#365).
- Las imágenes de «vs índice» y «Divisas» dicen qué línea es cada una (#365).
- PDF del Resumen desde el móvil y de la Renta: sin gráfica ampliada ni medias hojas en blanco (#365).

### Vigilar y avisos

- Dos precios con el mismo porcentaje a la vista tienen siempre el mismo estado, también en los avisos (#416).
- El aviso de una línea dibujada enseña dónde está con los decimales de una cotización (#416).
- Tras un corte al guardar, volver a la nota o al precio de antes se guarda, sin deshacer lo que haya cambiado otra persona (#416).
- El buscador ya no cierra su lista si sales y vuelves enseguida (#415).
- El aviso de un precio que no se pudo guardar desaparece en cuanto ese precio se guarda desde cualquier sitio (#414).
- Si recargas o cierras mientras se guarda algo, el navegador pregunta antes (#414).
- Una orden de venta completada encuentra tus acciones aunque las tengas en otra bolsa y el valor no tenga ISIN guardado (#414).
- Al deshacer un split se va también el aviso de los precios ajustados (#414).
- Si fallan varios precios, «Reintentar» los guarda todos, y el aviso se va al volver a escribirlos (#406).
- Al cancelar la ficha de un valor quitado en otro dispositivo, se cierra (#406).
- Ocho divisas más salen con el mismo símbolo que en la ficha (#404).
- Al bajar varios precios a la vez o cambiar su orden se guarda exactamente lo escrito, y una errata corregida enseguida con mala conexión ya no deja un precio de más (#399).
- Cambiar un precio de compra o de venta ya no deshace el que acaba de cambiar otro dispositivo, tampoco al reintentar o deshacer (#399).
- Si otro dispositivo quita el valor que estás editando, lo escrito no desaparece (#399).
- Al apuntar una orden tocada, el bróker es el de tu posición (#395).
- Cerrar un valor abierto desde el buscador ya no pregunta por lo que editas debajo (#395).
- Los avisos escriben los precios igual que la ficha, con todos sus decimales (#395).
- Abrir un aviso ya no quita los filtros si decides seguir editando (#395).
- Cambiar de lista, de sección o de pestaña con algo a medio escribir en una ficha pregunta antes de descartarlo (#390).
- La lista recupera su orden al cambiar de lista o quitar un valor con la ficha abierta (#390).
- Buscar algo que no está lo dice también con una ficha abierta (#390).
- La columna del precio se titula «Última sesión» cuando no todo es de hoy (#390).
- «Reintentar» un precio de la lista ya no deshace otro cambiado después (#389).
- Las listas y carteras de más de 100 valores ya enseñan la tendencia de todos (#381).
- La ficha ya no se cierra sola al cambiar el precio con un filtro puesto ni al vender todo: va con su valor (#378).
- En la cabecera de la ficha, la variación indica su día si no es de hoy (#378).
- Un índice ya no ofrece «Compra», el consenso sale con dos decimales y los símbolos largos no pisan el precio (#378).
- Una orden anterior a un split ya no sale como «Orden completada» tras actualizarse la app (#369).
- Un aviso o una orden guardados mientras la app se actualiza se vigilan a los dos minutos, no horas después (#369).
- Quitar un valor y deshacerlo ya no repite sus avisos (#368).
- Un precio escrito en la tabla no se pierde si caduca la sesión: se guarda al volver a entrar (#368).
- Escape cierra solo la ventana de encima (#368).
- Un aviso de indicador se puede cambiar a uno de precio desde el gráfico (#368).
- «Atrás» funciona tras borrar la lista abierta (#368).

### Gráfico

- Un panel maximizado sigue así al cambiar de intervalo (#412).
- En la repetición, la vela de inicio se elige pulsando en cualquier panel (#412).
- El menú del botón derecho sobre un oscilador ya no ofrece un precio que no corresponde a ese punto (#412).
- Con un panel maximizado, las fechas de abajo ya no salen cortadas (#407).
- Al añadir un indicador o poner una plantilla con un panel maximizado, vuelven a verse todos los paneles (#407).
- Con un panel plegado en medio, tirar de su borde cambia el alto de los paneles abiertos de cada lado (#407).
- En tabletas, todos los botones de la barra se pueden pulsar, también a pantalla completa (#400).
- «Centrar» deja la ficha entera bajo la cabecera (#400).
- Los altos de los paneles se guardan aunque haya alguno plegado u oculto (#400).
- Desplegar un panel tiene su propio icono (#400).
- Al maximizar un panel no queda nada de los demás, tampoco en la imagen (#400).
- Los valores comparados se actualizan cada minuto (#400).
- Los paneles de indicadores plegados conservan a la vista su nombre y sus botones, y se vuelven a desplegar sin afectar al de al lado (#392).
- En la repetición de barras, las fechas a la vista avanzan con las velas (#392).
- Los dibujos hechos, movidos o borrados en otro dispositivo se ven al volver a la app o abrir el gráfico, y «Deshacer» no recupera lo que se borró allí (#389).
- Al apuntar un split se ajustan también tus avisos de precio, y «Deshacer» los devuelve (#384).
- Con varios gráficos, mover la vista ya no encoge el gráfico (#384).
- La línea horizontal del «+» del eje sale con tu plantilla predeterminada (#384).
- Imprimir con varios gráficos abiertos ya no saca una hoja casi vacía (#384).
- Una línea horizontal con aviso se puede elegir, mover y borrar; al moverla, el aviso va con ella (#375).
- La repetición ya no enseña compras, ventas ni avisos posteriores, y su imagen lleva la fecha de la vela (#375).
- En valores recién salidos a bolsa, las líneas hacia el futuro van al ritmo correcto (#375).

### Sin conexión

- Con dos personas en la misma cuenta, guardar los datos de un valor, una operación, un aviso o las tarjetas del Resumen ya no deshace lo que ha cambiado la otra (#411).
- Los datos de un valor abiertos en Cartera se ponen al día con lo guardado en otro dispositivo (#411).
- Apuntar una compra o un split justo después de publicarse una versión ya no pierde el ajuste de tus precios de Vigilar (#411).
- Si «Deshacer» un cambio de bróker falla, se dice y se puede reintentar; igual con el efectivo al recuperar una operación borrada (#411).
- Con la red colgada, el aviso de que no se pudo guardar sale antes (#389).
- Con el reloj del móvil o del ordenador cambiado, la app ya no dice que los precios recién llegados son de hace rato, ni pide la cartera cada diez segundos (#379).
- Si se corta la conexión al cambiar o borrar algo, la pantalla se pone al día con lo que de verdad quedó guardado (#379).
- Si al abrir no se puede comprobar si hay una versión nueva, se vuelve a mirar más tarde (#379).
- Sin conexión y con la app guardada incompleta, sale el aviso con «Reintentar» en vez de una pantalla en blanco (#379).
- Con mala cobertura la app se abre a los cinco segundos con lo último guardado, y ya no se recarga sola (#370).
- Lo que falló al cargar se actualiza en cuanto vuelve la red (#370).
- Si los precios tardan en llegar, se dice de cuándo son los que se ven (#370).

### Acceso y ajustes

- Con las cookies del navegador bloqueadas, la pantalla de entrar lo dice (#416).
- La guía de Cartera ya no se abre a la vez que «Precios de compra» (#388).
- Al corregir el correo o la contraseña, el error desaparece (#388).
- Si falla cerrar todas las sesiones o borrar la cuenta, el aviso dice qué ha fallado, y no queda un error viejo tras volver a entrar (#388).
- Un umbral a medio escribir ya no se pierde al salir de Ajustes sin avisar (#388).
- Un importe que se lee igual que se ha escrito ya no se repite debajo (#388).
- En los importes, «1.500» son mil quinientos también en Ajustes, Vigilar y operaciones (#376).
- Al borrar la cuenta o cambiar la contraseña con el enlace, el móvil deja de pedir una huella que ya no vale (#376).
- Recuperar la contraseña conserva el correo y la pantalla a la que ibas (#376).
- Ajustes: el error se va al corregirlo, el foco vuelve a la contraseña equivocada, y los textos de copias y llaves dicen lo que hay (#376).
- Modo privado: tampoco se ve la aclaración del importe que escribes (#376).

## 2026-12-28

### Avisos

- Campanita en la ficha, en Cartera y en Vigilar, también en el ordenador: crea y enseña los avisos del valor.
- Desde ella se elige qué vigilar: el precio, el cruce con una media o una banda de Bollinger, el cruce de dos indicadores o un indicador que pasa de un nivel (medias, Bollinger, RSI y MACD).
- Los avisos se pueden editar con el lápiz, sin borrarlos y crearlos de nuevo.

## 2026-12-24

### Cartera

- Importar: si no se puede consultar el cambio de hoy se usa el último cierre o, si no hay, sale «Reintentar» (#356).
- Al entrar con la huella, si el servidor o la red fallan, ahora se dice (#356).
- «Cerrar sesión» desde la app bloqueada avisa antes de perder lo que estabas escribiendo (#356).
- Cambiar la contraseña con el enlace del correo confirma el cambio también con la sesión abierta (#356).
- Gráfico: en tabletas y pantallas estrechas el intervalo puesto se ve siempre, y «Rehacer» ya no queda tapado por «Más opciones» (#356).
- Gráfico: en el móvil, la barra de la repetición cabe entera y sus botones son más fáciles de tocar (#356).
- Los avisos que se reactivan al volver a entrar son solo los de tu cuenta, y si los quitas no vuelven (#356).
- Pesos objetivo reconoce «Coca-Cola» aunque tengas otro valor con ese nombre dentro (#356).
- Al apuntar una operación, «Vender todas» y los demás atajos quitan el error que corrigen (#356).
- El aviso flotante ya no sale en el PDF (#356).
- Si no se puede cerrar la sesión desde la app bloqueada, se dice (#356).
- Importar: en el estado de cuenta de DEGIRO en inglés, «1,200 a 1.234» ya no se lee como 1,2 títulos (#355).
- Importar: reconoce los extractos nuevos de Trading 212, XTB y eToro, el de actividad de Interactive Brokers en español y las transacciones de DEGIRO en alemán (#355).
- Importar: eToro suma sus comisiones, Fidelity respeta la divisa de cada fila y Revolut avisa si su cambio no parece el del euro (#355).
- Importar: si la cuenta de eToro puede ir en euros, sus operaciones quedan en duda en vez de tomarse por dólares (#355).
- Con la app bloqueada, «Atrás» ya no toca lo que hay debajo ni abre una pregunta encima del bloqueo (#355).
- Los dibujos del gráfico sin guardar se conservan al cerrar la app y se envían al reabrirla (#355).
- Sin conexión, el gráfico avisa y se abre solo al volver la red, y la app ya no se recarga si falla una descarga de fondo (#355).
- Efectivo y pesos objetivo: al guardar no se deshace lo que hayas cambiado mientras tanto en otro dispositivo (#355).
- Con la app bloqueada y la sesión caducada se puede desbloquear; el aviso de la sesión sale después (#355).
- En la ficha abierta desde «Visitados» o el buscador, lo que estás editando ya no se pierde al pasar a otro valor o cerrarla (#355).
- El filtro «Acciones» incluye los valores marcados como «BME Growth o similar» (#355).
- La nota «Regla de recompra» de la Renta ya no cuenta dos veces una pérdida que se vuelve a aplazar (#355).
- Con la app bloqueada ya no se ven los avisos con «Deshacer» ni se pueden tocar (#355).
- El resumen de Vigilar usa el nombre que pones en Ajustes al estado «Muy cerca» (#355).
- Valores de BME Growth y similares: en «Tipo» puedes elegir «BME Growth o similar» para que la Renta use el plazo de recompra de un año (#354).
- Renta: si vendes lo recomprado y vuelves a comprar dentro del plazo, la pérdida aplazada sigue aplazada, como indica la Agencia Tributaria (#353).
- Renta: la pérdida aplazada ya no sale de menos cuando la venta incluye acciones vendidas al precio de compra (#353).
- Renta: las cifras cuadran al céntimo, también con primas de emisión que tributan en parte (#353).
- Fondos: tras un traspaso parcial se calcula bien qué pérdidas quedan aplazadas (#353).
- «¿Y si vendo?»: cuenta bien los traspasos recibidos hoy y avisa del plazo de recompra si alguna de las compras pierde (#353).
- Widget: la variación del día es correcta al comprar y vender en la misma sesión (#353).
- Con un traspaso entre fondos en camino, la ganancia y el valor cuadran en toda la Cartera: sale como «Traspaso en camino» en En cartera, Reparto, Patrimonio y Exposición, y el fondo no aparece como cerrado hasta que llega (#352).
- Pesos objetivo: basta con escribir «Santander» para que reconozca Banco Santander, si no hay otro valor con ese nombre (#352).
- Pesos objetivo: al quitar un valor con el teclado, el foco sigue en la lista (#352).
- «Actualizar» ya no vuelve a enseñar por unos segundos lo que acabas de borrar o cambiar mientras estaba en marcha (#352).
- Pesos objetivo reconoce un valor que ya tienes aunque escribas su nombre corto («Apple») (#351).
- Dividendos: lo que tus valores ya han repartido y no has apuntado sale en el Calendario, en «Por apuntar». Al tocarlo se abre la operación con el valor, el bróker y el bruto en euros; solo faltan la fecha de cobro y las retenciones (#350).
- Evolución tiene el periodo de una semana, «1S» (#350).
- El PDF del Resumen ya no sale con una última hoja en blanco (#350).
- «vs índice» ya no da al índice la subida de todos sus años cuando el periodo empieza después de su último cierre (#349).
- Evolución ya no dice «histórico parcial» si el mismo valor está en dos bolsas y solo falta el histórico de la que no se usa (#349).
- El precio medio de un valor comprado en dos bolsas de distinta divisa sale en la divisa correcta (#349).
- Con letra grande en el móvil, Evolución, Pesos objetivo, Patrimonio y Reparto caben en su tarjeta (#349).
- Con una divisa base distinta del euro, la cabecera de Cartera enseña los cambios correctos (#349).
- Lista y Cartera se abren por donde las dejaste al pasar de una a otra (#348).
- Evolución recuerda la gráfica elegida y, mientras la app está abierta, también el periodo y «vs índice» (#348).
- En Reparto por valor, tocar un valor abre su ficha (#348).
- Al abrir una ficha desde Reparto, Exposición, Dividendos o Renta, el foco va a ella, y se conserva el filtro si ya deja ver ese valor (#348).
- El eje de Evolución ya no repite cifras cuando la ganancia es de céntimos (#348).

### Vigilar y ficha

- En el móvil, la ficha enseña el nombre completo también cuando hay precio de fuera de la sesión (#354).
- Al abrir desde «Visitados» o el buscador un valor que ya vigilas, la ficha enseña tus precios y deja editarlos; «Otra lista» marca las listas que ya lo tienen (#353).
- Una orden tocada justo durante una actualización del servidor sale en «Orden completada» enseguida (#353).
- La ficha que abre el buscador ofrece lo mismo que la de su fila: apuntar una compra, una venta o un dividendo de lo que tienes, sin salir de ella (#352).
- Si se corta la conexión al deshacer una compra o una venta, «Reintentar» termina de devolver la orden y los precios de Vigilar (#352).
- «Orden completada» sale nada más abrir la lista o al deshacer una operación, sin esperar un minuto (#352).
- Los avisos de indicador ya no saltan sin que haya cruce cuando falta la vela del último día (#352).
- En el móvil, los botones de «Orden completada» ya no salen uno encima de otro (#351).
- «Deshacer» una compra o una venta devuelve también la orden y los precios de Vigilar que había quitado (#351).
- Si la operación se guarda pero falla cerrar la orden o ajustar los precios tras un split, el aviso lo dice y «Reintentar» hace solo lo que falta (#351).
- En tableta, y con la letra grande, el aviso de orden completada ya no tapa el menú de listas (#351).
- Los avisos de línea de tendencia en días ya no saltan con la bolsa cerrada ni callan la rotura de verdad (#350).
- Fráncfort, Stuttgart, Múnich, Hamburgo y Düsseldorf llevan su horario (8:00-22:00) en la cuenta atrás y en los avisos de línea (#350).
- La primera ficha que abres sube a su sitio, también con pocos valores en la lista (#350).
- Con letra grande, «Sin avisos» ya no tapa la variación del día, y un resultado del buscador sin nombre ya no bloquea la app (#350).
- La ficha de un valor ya no se sale de la pantalla con la letra grande en tableta y portátil, en Vigilar y en Cartera (#349).
- «Deshacer» un precio ya no borra otro cambio hecho después, aunque hayas cambiado de lista (#349).
- Al borrar avisos de precio se dice de qué valor eran, y varios seguidos se recuperan de una vez; uno nuevo empieza con el cursor en el precio (#349).
- Los avisos de línea de tendencia cuentan las horas de sesión también en Dublín, Viena, Copenhague, Estocolmo, Helsinki, Oslo, Varsovia, Bombay y Sídney (#349).
- «Añadir valor» calcula con el cambio actual tras cambiar la divisa base (#349).
- En pantallas muy estrechas la etiqueta del nivel ya no tapa el cambio de hoy, las notas largas caben en su globo y los campos no dejan pasar de su límite (#349).
- Añadir un valor a una lista que se acaba de borrar en otro dispositivo lo dice, en vez de «ya está en la lista» (#349).

### Importar, exportar y copias

- Restaurar una copia ya no descuadra el efectivo por bróker, y cada lista conserva su orden y sus filtros (#354).
- Las preferencias quedan como en la copia restaurada: lo que no traía ya no vuelve desde el navegador (#354).
- Una copia guardada con otra codificación conserva las tildes, y una con partes mal formadas se rechaza sin tocar nada (#354).
- Al importar un extracto conocido, el bróker ya sale puesto. Se puede cambiar o quitar (#354).
- Importar operaciones reconoce los extractos de DEGIRO, Interactive Brokers, Trading 212, Trade Republic, Schwab, Fidelity, XTB, eToro, Revolut y MyInvestor sin tener que asignar columnas. Los splits ya no entran como una venta y una compra, las posiciones cerradas dan sus dos operaciones, y lo que el archivo no aclara queda en duda (#353).
- Si la fuente de precios falla al buscar el cambio de un día, al importar sale «Reintentar» en vez de dar las filas por erróneas (#353).
- Importar operaciones: la divisa se reconoce por su columna, por el símbolo del precio o por el título, y si el archivo no la deja clara se pregunta en vez de suponer euros (#352).
- Importar operaciones: las cifras que no cuadran, las órdenes anuladas y los lotes cerrados de Interactive Brokers ya no entran solos. Las filas dudosas enseñan con qué datos se añadirían, y las que llevan el mismo aviso se marcan de una vez (#352).
- Importar operaciones: si el archivo no trae el cambio de divisa (Interactive Brokers, Schwab), se usa el del día de cada operación, y se ve en el detalle de la fila (#352).
- Importar operaciones: si solo el signo del importe distingue compras de ventas, se pregunta qué es un importe negativo en vez de suponerlo (#352).
- Importar operaciones: los cobros, las anulaciones y las órdenes rechazadas o canceladas ya no entran como compras o ventas. Quedan sin marcar, con el motivo, y puedes añadirlas (#351).
- El tipo elegido para todas las filas ya no se recuerda de un mes a otro, DEGIRO entra con la divisa de cada valor y los importes brutos o netos se reconocen solos (#351).
- Importar operaciones: un fondo con «Dividendo» en el nombre o una nota ya no impide importar compras y ventas ni las cambia. Las filas que parecen otra cosa salen sin marcar y se pueden añadir (#350).
- Los cobros en euros de un valor en euros entran aunque el archivo traiga el cambio, y uno parecido a otro ya apuntado se marca como posible duplicado (#350).
- Importar operaciones: un dividendo, una comisión o un traspaso ya no puede entrar como compra o venta por el signo; la columna de tipo se reconoce por su contenido (#349).
- El Excel del Registro incluye el tipo de valor, y los traspasos entre fondos vuelven a entrar en una cuenta vacía (#349).
- Si se corta la conexión al importar o restaurar, se vuelven a pedir los datos y repetir no duplica (#349).
- Vista previa de listas ordenada en móvil y tableta, y mensaje claro con un Excel protegido con contraseña (#349).
- Importar operaciones: si el archivo no trae el tipo, las cantidades negativas entran como ventas. Se leen más formatos de fecha y cifras con divisa, y se avisa de la posible duplicada aunque el bróker se asignara después (#348).
- El Excel del Registro guarda la cotización de cada valor y la recupera al importarlo (#348).
- Importar listas: funcionan las listas largas, se puede reintentar si fallan las cotizaciones y el Excel propio conserva sus tickers (#348).
- Copias: se ven todas con «Ver más», con los botones alineados, y el resultado de restaurar o importar sale en un aviso a la vista (#348).

### Gráfico

- Las líneas dibujadas hacia el futuro en intradía, y sus avisos, cuentan las velas que el valor tiene de verdad: también en Corea, Brasil o Taiwán, con pausa de mediodía, en futuros y en valores con poca negociación (#353).
- En semanas y en velas de varios días, el aviso de una línea avanza a la vez que el dibujo (#353).
- El gráfico de 2 h y 3 h con horario ampliado y toda la historia ya no se atasca con cada precio (#353).
- En la repetición se puede elegir una vela que esté debajo de un dibujo, y la fecha sale en español y en tu hora (#353).
- Los ajustes de un indicador caben en móviles estrechos con letra grande (#353).
- El aviso de una línea de tendencia usa siempre el precio que se ve en el gráfico: también con puntos a la derecha de la última vela, al comparar en % con escala logarítmica y con líneas dibujadas en diario y vistas en intradía (#352).
- Una línea dibujada hacia el futuro ya no cambia de inclinación al empezar la sesión siguiente (#352).
- El aviso de una línea de tendencia vale lo mismo que la línea del gráfico también con «Horario ampliado» y con escala logarítmica, y en los fondos no avanza hasta que hay precio nuevo (#351).
- El aviso sobre una media con desplazamiento vigila la media desplazada (#351).
- «Volatilidad histórica» se anualiza según el intervalo del gráfico, y Fisher da los extremos de TradingView (#351).
- La bolsa de Nueva Zelanda tiene su horario (#351).
- Con el gráfico a pantalla completa ya se puede pulsar «Deshacer» en los avisos, y la plantilla «Tendencia» pone siempre sus dos medias (#350).
- En el móvil, las acciones de «Objetos» salen con «···» y un toque en la fila ya no borra nada; «Aceptar» cabe en los ajustes de un indicador (#349).
- Ocultar un indicador no cambia al que va encima; al quitarlo se van los dos, con «Deshacer». «Sobre MACD» y «Sobre PPO» usan su línea (#349).
- Cuenta atrás y zona correctas en nueve bolsas más, en cripto y en velas de varios días, semanas o meses (#349).
- La media del Volumen se puede encender en «Estilo», y el reloj ya no crece con la letra grande (#349).
- La cuenta atrás de las velas de 1h y 4h es la buena en valores de Estados Unidos (#348).
- Un toque con algo de temblor ya pone y elige dibujos (#348).
- «Cierre anterior» no usa el precio de fuera de horario, y las zonas de Fibonacci conservan número y color al desplazarse (#348).
- Clonar y pegar apartan la copia, y el texto anclado no se sale y se mueve con la selección (#348).
- Las etiquetas de la regla y los rangos no se cortan, el emoji se ve al elegirlo y los campos tienen el estilo de la app (#348).
- En las velas de minutos y horas, el último precio entra en la vela en curso en vez de salir como otra suelta (#348).

### Ajustes y acceso

- Si la sesión caduca con cambios sin guardar, vuelves a entrar sin salir de la pantalla y se guardan (#354).
- Al cerrar sesión, también desde el bloqueo, se guarda lo pendiente y, si no se puede, se avisa (#354).
- Con dos cuentas en el mismo navegador, un cambio no puede acabar en la otra, ni pasan a ella los dividendos y splits ocultados (#354).
- En la demo, la ficha abierta desde el buscador trae sus datos, e importar una lista con un valor que no lleva lo dice (#351).
- Si la app se actualiza sola en segundo plano, al volver pide la huella igualmente (#350).
- En el iPad, Ajustes explica cómo activar las notificaciones en vez de decir que Safari no las admite (#350).
- Salir de la demo ya no quita el bloqueo con huella ni los avisos de tu cuenta en ese navegador (#350).
- Con la app bloqueada, «Cerrar sesión» ya no puede dejar tu cartera a la vista. Si no se puede cerrar, este dispositivo sigue recibiendo los avisos (#350).
- Los ajustes guardados ya no vuelven atrás si después falla la conexión, y no se pregunta por cambios que no has hecho (#350).
- En tableta y con letra grande, las llaves de acceso y los umbrales se leen sin apretarse (#350).
- En la demo, buscar un valor que no lleva lo dice, en vez de «Sin resultados» (#350).
- Guardar Ajustes ya no deshace lo que hayas cambiado en otro dispositivo, y al abrirlos se ven los de ahora (#349).
- El modo privado se aplica a la vez en todas las pestañas abiertas y tapa también los importes al editar valores y operaciones, el efectivo y los archivos que importas (#349).
- Si falta una hora o el importe es 0, Ajustes te lleva al campo y lo dice claro; «Ver la guía» pregunta antes de perder cambios (#349).
- Umbrales y etiquetas se ven bien con letra grande, y los botones repetidos dicen de qué son al lector de pantalla (#349).
- Al borrar la cuenta, el widget deja de mostrar el valor (#349).
- Si falla el acceso o la recuperación de la contraseña, el cursor vuelve al campo; el diálogo de sesión caducada y la guía respetan la letra «Muy grande» (#349).
- En la portada, el aviso de «Marca tu precio» sale siempre a la vista (#349).

### Velocidad y móvil

- Lo que guardas mientras la app termina de cargar ya no se deshace en pantalla (#354).
- El orden, los filtros y los indicadores elegidos sin conexión se conservan al cerrar la app y se guardan al volver la red (#354).
- La app abre aunque el almacenamiento del navegador esté lleno o bloqueado, y sin conexión tras una versión nueva (#354).
- Si se corta la conexión al crear una lista, aparece sin tener que repetirla (#354).
- En tableta, sin conexión, la cabecera ya no monta textos ni corta la divisa, y el icono de la app se ve (#354).
- Sin conexión, el orden, los filtros y los indicadores que cambias ya no se deshacen: se guardan solos al volver la red. La app se abre sin conexión aunque la última lista elegida no se hubiera cargado, y no se actualiza sola mientras quede algo por guardar (#352).
- Si abres la app sin conexión, al volver la red el gráfico, la composición y las cotizaciones se ponen al día solos (#351).
- Si quitas este navegador desde otro dispositivo, o lo usó otra cuenta, la app dice que ya no recibe avisos y te deja activarlo otra vez; los dispositivos caducados desaparecen al enviar la prueba (#349).
- Si se publica una versión nueva mientras escribes, ya no se pierde lo escrito: la app avisa y recargas cuando quieras (#349).
- En el móvil, los avisos de arriba ocupan menos líneas, con los botones debajo (#349).
- Cerrar sesión desde el bloqueo o borrar la cuenta quita también las notificaciones ya recibidas (#349).
- La primera pantalla sale al momento con los últimos precios y se ponen al día enseguida (#348).
- La composición de un fondo ya no se queda una semana con solo diez empresas si la fuente principal falla un momento (#348).
- Abrir un fondo grande no espera varias veces a los tickers, y se completan antes las empresas de más peso (#348).
- App de Android: con la sesión caducada, entrar con Google no pierde lo que estabas escribiendo (#348).
- Tocar un aviso con la demo o una página legal abierta lleva a la app, y no deja esa pestaña en blanco (#348).

## 2026-12-23

### Cartera

- Deshacer el borrado de una operación la devuelve a su puesto del día: no cambian los lotes, la ganancia ni la Renta (#347).
- Un precio caducado ya no dice «Sin conexión»: dice cuántos están sin actualizar (#347).
- Si falta algún precio, En cartera y Exposición lo avisan junto al total (#347).
- Con letra grande en tableta, el Registro se lee y las tarjetas de la ficha no se salen (#347).
- Los fondos hablan de participaciones y los splits enseñan su proporción (#347).

### Vigilar y avisos

- Tocar un aviso abre siempre su ficha, también desde Cartera o con la lista filtrada (#347).
- Visitados abre la ficha con «Añadir a…» y ya no ofrece precios que no se guardaban (#347).
- El aviso de línea de tendencia avanza como el gráfico, también en intradía y en criptomonedas (#347).
- La compra prevista de criptomonedas lleva decimales; los índices y las divisas ya no la calculan (#347).
- Sin cotización no se puede crear un aviso de precio, que antes salía siempre «a la baja» (#347).
- Buscador: la opción elegida con el teclado siempre se ve y tus valores no salen repetidos (#347).
- Los avisos de valores en peniques se escriben «80,00 p», como en el resto de la app (#347).
- La cabecera ya no aplasta el nombre de la lista cuando hay varias divisas (#347).
- Detalles: el guion de «Nivel 2», la sección «Empresa» vacía y el texto al borrar una lista con un valor (#347).

### Acceso

- Volver a entrar en una pestaña ya no borra lo que estabas escribiendo en otra, ni el enlace para cambiar la contraseña (#347).
- Con la sesión caducada, «¿Has olvidado tu contraseña?» se abre aparte y lo escrito sigue (#347).
- Si una llave de acceso ya no vale, se dice y deja de pedirse en cada visita. La del campo de email ya no caduca a los 5 minutos (#347).
- En iPhone, cancelar Face ID una vez cuenta como una, no como varias (#347).
- Si Google no carga, el botón se apaga y se explica (#347).
- El error del aviso de sesión caducada se lee bien en el tema oscuro (#347).

### Gráfico

- Vuelve «Centrar»: deja el gráfico y la ficha como recién abiertos, también en Cartera y en el móvil (#346).
- Al pasar a semanal o mensual siguen a la vista las compras, las ventas y los dividendos, cada uno en su vela (#345).
- Arrastrar un texto recién escrito no lo pierde (#345).
- La repetición de barras empieza en la vela elegida y no salta de fecha al llegar historia antigua (#345).
- Escape y Ctrl+Z siguen siendo del gráfico tras elegir una herramienta, comparar o borrar un dibujo (#345).
- Los dibujos salen en su fecha con velas de varios días (#345).
- La «Línea de información» dice variación, porcentaje, velas y días (#345).
- Varios gráficos a la vez se ven también al abrir un valor por su enlace (#345).
- Periodos de indicadores siempre enteros, volumen en español en el eje, y un dibujo oculto no deja su etiqueta (#345).

### Detalles y avisos

- Cerrar todas las sesiones, o cambiar o restablecer la contraseña, quita los avisos de los demás móviles con la app; se activan solos al volver a entrar (#344).
- Ajustes dice si el móvil no está registrado para los avisos y deja activarlo (#344).
- Los avisos de índices y divisas ya no se sustituyen entre sí en Android (#344).
- Los avisos de RSI y MACD no ofrecen cruzar el precio, y un silencio pasado ya no sale como vigente (#344).
- Excel: euros con céntimos, participaciones con todos sus decimales y la fecha de ejemplo al importar en español (#344).
- La letra «Muy grande» no pisa textos en móviles pequeños, y los fondos hablan de participaciones (#344).
- Gráfico: Escape deja la repetición de barras sin cerrar la ficha (#344).

### Backend

- Una copia mal formada se rechaza sin tocar la cartera (#344).
- Los datos mal formados y las fechas u horas imposibles dan un 400 con su motivo (#344).

### Tablas y gráfico

- Las columnas de «En cartera» y de Vigilar no se mueven al cambiar los precios (#343).
- Gráfico: «Div.» vuelve a la barra, los periodos son siempre los mismos y el que no se lee con la vela elegida la cambia solo (#343).
- Gráfico: la vela personalizada y «Ir a una fecha» usan los controles de la app (#343).
- La ventana de borrar la cuenta no se cierra con Escape mientras se borra (#343).
- Renta no da por pendientes las pérdidas que caducan ese ejercicio (#343).

### Cálculos y renta

- Al cambiar de valor en una operación nueva, el precio y el bróker son los del nuevo (#342).
- Una venta simulada de un ETF comprado en dos bolsas se apunta en la bolsa y la divisa de su precio (#342).
- Borrar una operación y deshacerlo no vuelve a mover el efectivo de Patrimonio (#342).
- Repartir una aportación trata como fondo al que lo es aunque su tipo esté en automático (#342).
- Las operaciones enseñan su precio en la divisa en que se apuntaron, y un contrasplit grande se lee entero (#342).
- Renta se rellena al apuntar la primera venta desde ella (#342).
- La comisión de «¿Y si vendo?» pasa a la operación (#342).
- Buscar o filtrar en Cartera no cambia la posición de un fondo traspasado ni la de un valor comprado en dos bolsas (#342).
- El reparto por bróker suma lo que se tiene aunque se vendiera desde otro (#342).
- Renta descuenta la retención de una prima de emisión que solo baja el coste (#342).
- Pesos objetivo reparte acciones enteras y dice el peso al que llega de verdad (#342).
- El total de la hoja «Cartera» del Excel suma lo que hay en ella (#342).
- Renta: el total de retenciones de «Dividendos y primas» ya no suma la de los reembolsos de fondos (#342).
- Exposición respeta el tipo «Fondo» puesto a mano en un valor (#342).

### Importar y guardar

- Comprar desde Vigilar un valor con el mismo ticker que otro de la cartera crea un valor aparte en vez de sumarse a él (#342).
- Importar en Vigilar: una celda «Orden» vacía no toca la orden, y si el servidor rechaza el archivo no queda una lista vacía (#342).
- Restaurar una copia con Ajustes abierto deja el formulario con lo restaurado (#342).
- Importar: un ticker que ya es de otro valor se resuelve cambiándole el identificador, y el Excel propio conserva lo apuntado a mano (#342).
- El orden y los filtros elegidos aguantan un fallo puntual del servidor (#342).
- Apuntar una operación con doble toque la guarda una sola vez (#342).
- Importar: un archivo que usa el mismo ticker para dos empresas no se puede importar juntándolas (#342).

### Vigilar y avisos

- Una orden caducada deja de contar como puesta: ni avisa de que el precio ha llegado ni cambia la compra prevista (#342).
- El resumen diario no incluye los valores silenciados (#342).
- El aviso de un indicador usa los parámetros recién escritos, y los umbrales de estado no se recortan (#342).
- Si un aviso no se puede guardar, la lista vuelve a como estaba, y reintentar no crea otro igual (#342).

### Web

- Se retira el estilo Papel con su letra, y el selector de icono (los que quedaban eran iguales); quien los tuviera guardado, también en una copia, pasa a lo normal sin perder otros ajustes (#342).
- El modo privado también tapa las acciones y los importes en los formularios (#342).
- Las acciones previstas de un valor avisan si llevan decimales en vez de redondearse (#342).
- Deshacer un split devuelve también los precios de Vigilar que ajustó (#342).
- Escape cierra solo la ventana de arriba (#342).
- Renta cabe entera en tableta, con la columna de resultado (#342).
- Al imprimir, los títulos se repiten en cada página, el total sale solo al final y no quedan páginas en blanco (#342).
- Dividendos: lo cobrado se ve aunque no haya previsión, y los meses no se montan con letra grande (#342).
- La cabecera no se rompe en tableta y portátil con varias divisas en la lista (#342).
- Con un filtro puesto en Cartera, la gráfica de Evolución también sale al momento con la última guardada (#342).

### Gráfico

- El periodo del gráfico va con el tamaño de la vela: dos horas o un día en 1 minuto, un mes en 1 hora, seis meses en diario. El que se elija se recuerda solo para esa vela (#342).

### Rapidez

- La gráfica de Evolución sale al momento con la de la última visita y se pone al día sola; antes quedaba en blanco unos segundos (#338).
- Al apuntar una operación, la gráfica se vuelve a calcular con ella; mientras llega no la enseña como ganancia (#338).
- Los logos están listos desde que arranca el servidor y los splits se miran después de la gráfica, sin descargar dos veces los mismos cierres (#338).
- Abrir y cerrar la ficha de un valor responde antes, sobre todo en el móvil y con listas largas (#338).
- El gráfico de un valor ya visto sale al momento con las velas de la última vez, y los logos enseñan las iniciales mientras llegan (#338).
- Con el servidor caído, los datos guardados siguen a la vista en vez de una pantalla de error (#338).
- Los logos de una lista llegan en una sola petición y se guardan una semana en el navegador (#338).
- El buscador ofrece al instante los valores que ya tienes o sigues, y las filas llevan logo (#338).
- «Variación de hoy» del Resumen se puede tocar: abre «En cartera» ordenada por lo que más ha movido el día (#338).
- Si una gráfica del Resumen falla, el resto de la cartera sigue; y volver a entrar tras caducar la sesión cierra siempre el aviso (#338).
- La página ya no da un salto al llegar la letra en la primera visita (#338).
- La gráfica de Evolución se pide por adelantado: al pasar de Vigilar a Cartera ya está (#339).
- La portada y la pantalla de acceso salen sin esperar al servidor; la portada, además, sin preparar lo que queda más abajo (#339).
- Abrir una ficha justo al cargar una lista larga ya no se atasca con el parpadeo de los valores en su precio (#339).
- La primera gráfica de Evolución tras publicar ya no espera a que el servidor la calcule: la prepara al arrancar (#340).
- Volver a la app tras un rato pide la pantalla de una sola vez: la lista y la cartera se ponen al día antes (#341).
- La búsqueda de splits usa los cierres guardados y ya no ocupa el servidor en cada visita (#341).
- Dividendos y Exposición enseñan lo último recibido al instante y también sin conexión (#341).
- Tras cambiar de lista, la app arranca con la última pantalla ya pintada (#341).
- El gráfico de un valor sale con las velas que ya tiene el servidor y se pone al día a continuación; antes esperaba a la fuente (#341).
- Con la bolsa abierta, las velas del gráfico se renuevan cada minuto, con su volumen; el precio en directo lo impedía (#341).
- La primera entrada con huella tras publicar ya no espera (#341).
- Entrar directamente en Cartera enseña antes sus cifras: su pantalla se descarga mientras contesta la sesión (#340).
- Con una orden de venta y la cotización antigua, Cartera ya no propone precio; y los precios ínfimos se leen enteros en la app, el gráfico y los avisos (#340).
- El servidor pide de una vez los precios de todas las listas al revisar los avisos (#340).

### Nuevo

- Sin conexión, la app se abre con los últimos datos guardados en el dispositivo; con red, todo sigue viniendo del servidor (#341).
- El historial de avisos lleva logos, va por días y cada fila se toca entera (#341).
- Tocar una notificación abre la ficha del valor, no solo su lista; si no está en ninguna, su ficha previa (#340).
- Al añadir un valor a Vigilar, los precios de compra se ponen en un toque: «-5 %», «-10 %» y «-15 %» (#340).
- «Patrimonio» y «Pesos objetivo» del Resumen se activan en Ajustes → General, cada uno por separado; de serie están apagados. Lo que hubiera apuntado se conserva (#340).
- Al apuntar una orden, el precio sale ya puesto con el nivel que toca según la cotización (#340).
- Una orden caducada, o a 3 días o menos, se renueva o se quita desde la ficha (#340).
- Al apuntar o preparar otra compra de un valor que ya tienes, se ve cómo quedaría tu precio medio (#339).
- El icono de la app enseña cuántos avisos de precio han llegado sin ver (#339).
- Atajos del icono: «Nueva operación» y «Buscar un valor» (#339).
- En el móvil, la ficha marca el precio cuando es el último guardado por falta de conexión (#339).
- Los pesos objetivo se eligen tocando tus valores, con lo que pesan hoy, y un mismo valor no se repite (#339).
- Al pasar de un valor a otro deslizando se mueve la ficha entera; las ventas «Lejos» llevan el punto hueco (#339).
- Al tocar un año en «Ventas y cobros por año» sale su resumen: de dónde viene, los que más contaron, comisiones y retenciones, con imagen para compartir (#338).
- «Nuevo aviso» en la campana: se busca el valor y se pone el precio sin pasar por su ficha (#338).
- En el móvil, deslizar la cabecera de la ficha pasa al valor de al lado, en Vigilar y en Cartera (#338).
- «Repetir» en una compra, venta o dividendo ya apuntado: abre una operación nueva con el mismo valor, cantidad y bróker, la fecha de hoy y el precio de ahora (#338).
- La Renta del año en curso enseña qué posiciones están en pérdidas; en noviembre y diciembre se abre en ese año (#338).
- El calendario de dividendos, los fondos sin desglosar y el Registro en el ordenador llevan los logos del resto de la Cartera (#338).

### Corregido

- Guardar la ficha ya no pisa lo que se haya cambiado mientras tanto en otro dispositivo: solo se envía lo que se ha tocado (#340).
- Los enlaces de la portada llegan justo a su sección aunque se pulsen nada más cargar (#340).
- Los avisos de precio funcionan en valores de menos de un céntimo: se guardaban a 0 (#340).
- El calendario no se sale de la pantalla en móviles pequeños, y el globo de un botón no tapa su menú abierto (#340).
- Accesibilidad: contraste, títulos y el lector de pantalla dice cuánto falta para cada precio (#340).
- Con la letra «Muy grande» en un móvil estrecho ya no se pisan los meses de Dividendos ni se corta la Renta, los filtros de Vigilar o la cabecera de Evolución (#338).
- Un cobro sin importe ya no se guarda como 0 €: lo pide (#338).
- Al volver el servidor, el aviso de «Sin conexión» se quita en cuanto llegan los precios (#338).
- Pulsar Escape varias veces mientras se guarda ya no esconde el formulario (#338).

### Operación

- Construir la imagen ya no depende solo de Maven Central: si limita las descargas, prueba con la copia que mantiene Google (#338).

## 2026-12-22

Arreglos de la auditoría integral del 21 de diciembre de 2026 y funciones nuevas de cartera.

**Al desplegar:** migraciones V15 (identificador de cada alta de operación), V16 (sucesor de cada token de sesión) y V17 (permiso del widget de Android), automáticas y compatibles con la versión anterior. Ninguna variable nueva obligatoria.

### Cartera

- «¿Y si vendo?» en la ficha de cada valor: ganancia, impuesto del año, lo que te queda y la regla de los dos meses, sin apuntar nada (#321).
- Con un filtro puesto, la gráfica de Evolución es solo de esos valores: antes la línea era de toda la cartera y el último día se desplomaba (#336).
- Los splits y contrasplits de lo que tienes se detectan, aunque la fuente no los publique, y se aplican en dos toques; tus precios de Vigilar y el ISIN se ajustan solos (#336).
- El histórico no se hunde si la fuente no ha corregido los precios anteriores a un split, y el Excel del bróker entra con el ISIN nuevo (#336).
- La ficha de un valor es la misma en Cartera y en Vigilar: el gráfico ocupa lo mismo y solo cambia el panel. Lo que lleva dentro un fondo va en ese panel, sin tapar el gráfico (#337).
- Pestaña Dividendos: lo que se espera cobrar en doce meses, por mes y por valor, con calendario y las fechas ya anunciadas aparte de las estimadas (#322).
- Resumen: patrimonio con el efectivo de cada bróker (las operaciones que apuntes lo mueven solas), pesos objetivo y cómo repartir una aportación para acercarse sin vender (#323).

### Móvil y Android

- La lista enseña los precios que tenga cada valor: de venta si solo tiene de venta, de compra si solo tiene de compra (#320).
- «En cartera» en dos líneas por valor, Resumen con el valor de hoy y la gráfica primero, secciones que se deslizan y Registro por meses, con casillas solo al mantener pulsado (#320).
- Vigilar separa Compra y Venta: cada una enseña sus valores y sus precios, ordenados por lo que les falta. La búsqueda y los filtros pasan a iconos y todo cabe en una línea (#331).
- Nombres sin la forma jurídica y en dos líneas como mucho en Vigilar y En cartera, y repaso de toda la app: formularios, Ajustes, Exposición, desglose de la ganancia y portada (#331).
- La ficha de un valor, rediseñada: una sola cabecera, las acciones (Compra, Venta, Cobro, Aviso) y los periodos del gráfico en una línea, etiquetas cortas que no tapan las velas, y escala y fecha en un menú (#325).
- Bloqueo de la app con la huella, la cara o el PIN del dispositivo, en Ajustes → Cuenta (#324).
- Widget de Android con el valor de la cartera, en la versión 1.2.0 de la app, ya en Play; las versiones anteriores ven el aviso para actualizar (#324, #326).

- Repaso completo de la web y el móvil: fichas y diálogos a pantalla completa en el móvil, tablas de tableta, menos textos, y Compra y Venta en la ficha de la cartera (#332).
- Importar operaciones, más corto y con errores de una línea que se omiten con un botón (#332).
- Borrar o guardar dos operaciones seguidas ya no tumba la app, «+» funciona aunque la pantalla esté cargando y cerrar mientras guarda no pregunta de más (#332).
- Con teclado, el foco entra en la ficha y vuelve al valor; con letra muy grande ya no se pisan ni se cortan textos (#332).

- La misma ficha en toda la cartera, y en el móvil Exposición enseña de dónde sale cada empresa al tocarla (#332).
- Cambiar un precio en la tabla de Vigilar sustituye el que había y se puede deshacer (#332).
- Fallos de red y del servidor: volver a entrar sin perder lo escrito, buscar y «Deshacer» se pueden reintentar, y si otro dispositivo cambió una operación se elige con qué quedarse (#333).
- La app arranca con un 11 % menos de código (#333).
- «Deshacer» recupera todas las operaciones o valores borrados seguidos, no solo el último, y deshacer una compra cierra también la propuesta de precios (#334).
- Sin conexión, Dividendos, Evolución, Exposición y el gráfico lo dicen y dejan reintentar en vez de quedarse cargando (#334).
- Guardar y borrar se cierran en cuanto está hecho, aunque la red vaya lenta (#334).
- Arranque con la forma de la pantalla que llega, tabla de Vigilar sin columnas cortadas en tableta y con letra muy grande, y menos textos (#334).
- Un aviso de precio que no se guarda lo dice en su diálogo; antes decía que sí. Borrarlo o recuperarlo también avisa si falla (#335).
- «Deshacer» un precio de la tabla devuelve solo ese, y los cambios de una operación también se pueden deshacer (#335).
- Al editar una venta ya no se ofrece «Vender todas», que cambiaba las acciones y no lo cobrado (#335).
- Al importar, las filas con errores se apartan solas y las correctas se añaden (#335).
- Con filtros que no dan nada, «Ver todos»; en tableta, Notas y la portada completas; y la gráfica de Evolución llena su tarjeta (#335).

### Cálculos y renta

- «Última sesión» compara con el día del precio y no con hoy; precio medio e importación de valores en peniques (#311).
- Importar una lista decide el separador decimal y el orden de las fechas por columna, y pregunta si hay duda. El Excel del Registro vuelve entero al reimportarlo (#311).
- Renta: retención estimada sobre el bruto y sin primas de emisión, y las acciones liberadas no cuentan como recompra. Pueden cambiar cifras en cuentas con comisiones o primas en los cobros importados, o con scrip en lotes recientes (#311).

### Guardar con mala red

- Repetir una operación tras perder la respuesta ya no la duplica; sin conexión, guardar falla al momento con un mensaje claro y lo descartado no se envía después (#312).
- Volver a la app con mala red no borra la pantalla; si la sesión caduca, se vuelve a entrar encima del formulario sin perder lo escrito; «Atrás» pregunta antes de descartar (#312, #317).
- Ajustes → Cuenta: cambiar la contraseña y cerrar la sesión en todos los dispositivos (#312).

### Vigilar y avisos

- Un precio mal escrito en la tabla ya no borra el nivel y dos precios seguidos se suman; los avisos de precio entienden el punto decimal y se guardan de uno en uno, sin pisar los de otro dispositivo (#317).
- «En zona» parpadea tres veces y para, en vez de gastar CPU sin fin; la lista larga pinta primero lo que se ve (#317).
- Una cuenta lenta no deja sin avisos a las demás; el resumen del día sale al acabar las horas de silencio si su hora cae dentro; quitar un nivel no repite avisos; las órdenes caducan con aviso aunque falte el precio (#313).
- Tras un split se avisa de que hay que revisar los precios en vez de decir que el valor está en zona de compra (#313).

### Gráfico

- Deslizar la página sobre un dibujo ya no lo mueve: con el dedo, el primer toque selecciona y el segundo arrastra (#316).
- Los dibujos de dos dispositivos no se pisan y, sin conexión, se quedan en pantalla y se reintentan (#316).
- Comparar con un valor de otra bolsa no corre las fechas, la hora repetida de octubre no deja en blanco las velas intradía, y MFI y VWMA no dan cifra sin volumen (#316).

### Seguridad y sesiones

- El límite de intentos por IP cuenta a cada visitante por separado: en Render los contaba a todos como uno, y los fallos de cualquiera dejaban fuera al resto (#315).
- Perder la respuesta al renovar la sesión ya no la cierra, y cerrar todas las sesiones no deja escapar una renovación en curso (#314).
- Los avisos del móvil siguen a la cuenta abierta; la parte de Android entra en la próxima versión de Play (#314).
- Una dirección larguísima ya no puede ocupar la CPU del servidor (#318).

### Web, backend y operación

- Las direcciones que no existen responden 404 con la app dentro; dos cambios a la vez del mismo valor vigilado no se pisan; límites de fecha e importe en operaciones (#314).
- La demo se abre sin quedarse bloqueada varios segundos; nombres y ARIA de la cartera, y foco en la visita guiada (#317).
- La política de privacidad explica la copia cifrada diaria; el registro del servidor guarda cada 6 horas los tiempos de las visitas reales (percentil 75, sin cuenta ni ruta); `scripts/traza.mjs` traduce los errores del navegador (#309).

## 2026-12-21

Arreglos de la auditoría general del 20 de diciembre de 2026.

### Vigilar

- Venta en espejo de la compra: hasta tres precios de venta por valor (en zona cuando la cotización sube hasta ellos), orden de venta propia en el banco y avisos de zona de venta, muy cerca, orden de venta tocada y por caducar. Se ve en la ficha, la hoja del móvil, la tabla, el filtro de venta, el gráfico y el Excel; la orden de venta tocada abre una venta en la cartera (#305).
- «En cartera» enseña el precio de hoy bajo el nombre en el móvil (#304).
- Fuera el mapa de precios: la columna de Vigilar y el grande que quedaba en la portada, con sus textos en la guía y en Ajustes. La lista se ordena por lo más cercano a uno de tus precios, de compra o de venta, y la tercera pulsación en una columna vuelve a ese orden (#307).
- Arreglos de la venta: el precio de venta escrito en la tabla se guardaba como precio de compra (y el siguiente daba «Revisa los datos enviados»); las columnas de venta ordenan con lo que está en zona arriba y se llaman «Venta 1/2/3» en Ajustes; al cambiar los tramos ya no llega un falso «muy cerca de tu venta»; tras apuntar una orden de venta se proponen los precios de venta siguientes; los avisos de Ajustes dicen que cubren compra y venta; el Excel marca también las filas con orden de venta (#306).
- Los precios y la orden de venta se ponen también desde Cartera, en la ficha de cada valor: son los mismos que en Vigilar y, si el valor no estaba en ninguna lista, se añade a «En cartera». La fila avisa si está en zona de venta o cerca, y cada ficha lleva a la otra (#308).
- «Lo he vendido» y «Cobro» en la ficha de Vigilar abren la operación ya rellenada. Tras apuntar una compra o una venta que cumple un precio o una orden, la app propone ponerlos al día en todas las listas donde esté el valor (#308).
- Avisos de venta con sus propios interruptores (zona, muy cerca y órdenes); hasta que se toquen, siguen a los de compra. El resumen diario incluye lo que está cerca de tu precio de venta y los avisos dicen si la orden es de compra o de venta (#308).
- Un valor que solo tiene precios de venta ya no sale vacío en la tabla del móvil y la tableta; el resumen y el filtro «Venta» cuentan también lo que está muy cerca; el color de venta se puede cambiar en Estados y umbrales; «Orden» empieza por la que caduca antes; y en un portátil la tabla cabe entera, con el lápiz siempre a la vista (#308).
- Móvil: la ficha abierta desde el buscador recupera el selector Datos · Gráfico (quedaba aplastado y no se podía ver el gráfico), los botones de la ficha ya no se salen y la tabla de la portada no sale cortada (#308).

**Al desplegar:** migración V14 (columnas de venta en `watch_items` y `touched_orders.side`), automática y compatible con la versión anterior.

### Cálculos y renta

- «Total %» correcto en fondos recibidos por traspaso (base: compras más el coste traspasado), TIR sin anualizar en periodos cortos y de la ficha con todos los tickers del mismo ISIN, curva de rentabilidad sin exagerar los días con compras, convenio con Japón por años, «hoy» en hora local y contrasplit «1:3» en la importación (#289).
- El tipo de valor (acción, ETF, fondo u otro) se guarda en el valor y se corrige en su ficha; decide el plazo de la regla de recompra y si se puede traspasar. El servidor rechaza los traspasos de lo que no es un fondo (#295).
- Regla de recompra lote a lote, retención española de los reembolsos de fondos, orden de compensación de saldos pendientes según el Manual de Renta, histórico que pide el precio del ticker canónico y bloqueo optimista al editar operaciones (409 si otra pestaña la cambió) (#295).
- Excepción de la compra única en la regla de recompra de los dos meses (DGT V0279-25) (#297).

### Seguridad

- Recuperar la contraseña quita llaves de acceso y vínculo con Google; añadir una llave o vincular Google pide confirmar identidad y avisa por correo; topes de peticiones por cuenta y de dibujos guardados; bloqueos que no dejan fuera a las IP habituales; refresco de sesión más estricto (#292).
- `/api/health` sin credenciales solo da `ok` y versión; el detalle exige la cuenta propietaria o `X-Health-Key` (#290). ISIN validados antes de salir a una fuente y CSP propia para los logos SVG (#291).
- `.gitignore` cubre las bases locales y los informes con posiciones personales (#287). `minimatch` actualizado por una vulnerabilidad (#288).

### Backend

- Avisos: las órdenes tocadas se apuntan también en horas de silencio, los avisos que no llegan se reintentan (3 veces), cada aviso abre la lista de su valor y una sola instancia avisa durante un despliegue (fila `alert_lease`) (#290).
- Copias de cada cuenta en formato 2, con preferencias y dibujos; la diaria solo se guarda si algo cambió; restaurar es más rápido (#290).
- Llamadas a las fuentes con plazo total de 20 s y tope de 8 MB, pausa de una fuente según el código HTTP, cachés de velas con tope de memoria, sin hilos para lo que ya está en caché, consenso caducado renovado por detrás y limpieza nocturna de `market_cache` (#291).

### Web

- Un refresco fallido no desmonta la cartera; mensajes de error legibles; sondeo cada minuto con las bolsas cerradas; cada guardado refresca solo lo suyo; página «Sin conexión» del service worker; demo más ligera al arrancar; `OperationDialog` enseña cómo ha entendido cada cifra (#294).
- Accesibilidad fuera del gráfico: errores de «Nueva operación» junto a su campo, ayudas también con el teclado, colores forzados, letra que sigue la del navegador, lista vacía que explica qué hacer, reparto por divisa, exportar el registro filtrado y «Cerrar sesión» fuera del pie de Ajustes (#300).

### Gráfico

- Sin temporizadores ni primitivas sueltas al cerrar, indicadores que se actualizan solo en lo que cambia y cálculos en tiempo lineal; ventanas accesibles con teclado y foco, contraste y zonas táctiles de 44 px; estilos del gráfico fuera de la carga inicial (CSS inicial de 35,6 a 28,0 KB) (#296).
- `CandleChart.tsx` troceado en `features/watchlist/chart/` (pasos 1-3, de 4.711 a 3.287 líneas), sin cambios de comportamiento (#298).

### Operación

- Render despliega con `autoDeployTrigger: checksPass` y el flujo «Comprobar despliegue» avisa si producción se queda atrás; fuera el Deploy Hook y `despertar.yml` (#293).
- La CI usa Java 25 y Node 26, como la imagen; Trivy sobre la imagen, SpotBugs, cobertura de la web y suelos de cobertura reales; estáticos precomprimidos en brotli y gzip; `robots.txt` y `security.txt` (#293).
- `/api/health` responde 503 (`avisos-atascados`) si la vuelta de avisos se atasca (#290).
- Copia diaria cifrada de la base en el repositorio privado `RaclosDev/portfolio-tracker-copias` (fuera de este repositorio; ver [operación](docs/operacion.md#copias)).
- Documentación al día: README, guía (todas las variables de entorno), arquitectura, `CONTRIBUTING.md`, este registro y el [manual de operación](docs/operacion.md).

### Tests

- Paridad Java/TypeScript con casos comunes (`paridad.json`), fuentes de mercado con respuestas grabadas, acceso con Google, refresco de sesión del cliente y un E2E contra la API y PostgreSQL reales en la CI; suelos de cobertura de la API al 74 % de líneas y 54 % de ramas (#301).

### Al desplegar

- Migraciones V12 (restricciones `NOT VALID` y tabla `alert_lease`) y V13 (`instruments.kind` y `operations.version`); se aplican solas al arrancar.
- Variables nuevas, opcionales: `HEALTH_DETAIL_KEY`, `ALERTS_STALLED_MINUTES` (5) y `MARKET_CACHE_PURGE_DAYS` (90). Ver la [guía](docs/guia.md#variables-de-entorno).
