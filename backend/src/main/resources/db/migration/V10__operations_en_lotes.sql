-- Las operaciones se insertan en lotes (importar, restaurar una copia): Hibernate necesita conocer el id antes
-- de enviar la fila, así que lo pide a una secuencia de 50 en 50 en vez de dejar que lo ponga la base de datos
-- fila a fila. La secuencia interna de IDENTITY no le sirve (no aparece en information_schema.sequences), por
-- eso se cambia por una normal. La columna sigue rellenándose sola si un INSERT no trae id.
-- El ALTER TABLE bloquea la tabla hasta el final de la migración: nadie inserta entre el max(id) y el setval.
ALTER TABLE operations ALTER COLUMN id DROP IDENTITY;
CREATE SEQUENCE operations_id_seq INCREMENT BY 50 OWNED BY operations.id;
-- Hibernate usa los 50 ids que terminan en el valor devuelto: el primero tiene que dejar libres los que ya existen.
SELECT setval('operations_id_seq', (SELECT COALESCE(max(id), 0) FROM operations) + 50, false);
ALTER TABLE operations ALTER COLUMN id SET DEFAULT nextval('operations_id_seq');
