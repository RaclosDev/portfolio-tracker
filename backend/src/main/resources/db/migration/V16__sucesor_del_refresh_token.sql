-- A qué token sustituye cada refresh token. Permite aceptar otra vez el anterior mientras el nuevo no se haya usado: si
-- la respuesta del refresco se pierde dos veces seguidas, el navegador se quedaba fuera y había que volver a entrar.
--
-- NULL en el primero de cada sesión y en los que ya hay: con ellos se sigue como hasta ahora (30 s de margen).
--
-- Como V12 a V14, se aplica sola al desplegar con la versión anterior aún atendiendo peticiones: la columna admite NULL
-- (solo cambia el catálogo) y la versión anterior sigue insertando y borrando sin conocerla. Por eso no hay clave ajena:
-- los tokens gastados se purgan antes que los que los sustituyeron.
--
-- El índice es para esa comprobación (solo tienen fila los que sustituyen a otro). La tabla es pequeña: se purga cada noche.

ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS parent_id BIGINT;
CREATE INDEX IF NOT EXISTS refresh_tokens_parent ON refresh_tokens (parent_id) WHERE parent_id IS NOT NULL;
