-- La primera versión descartaba los SVG que empiezan con un comentario (todos los de TradingView) y los guardó
-- como «sin logo». Se borran para que se vuelvan a descargar en la siguiente petición.
DELETE FROM company_logo WHERE svg IS NULL;
