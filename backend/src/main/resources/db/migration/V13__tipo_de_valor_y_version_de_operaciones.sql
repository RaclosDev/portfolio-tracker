-- Tipo de cada valor de la cartera (auditoría del 20-dic, C2 y C3) y versión de cada operación (B14).
--
-- instruments.kind: EQUITY (acción), ETF, FUND (fondo de inversión no cotizado) u OTHER. Decide la regla de recompra
-- (dos meses para lo que cotiza, un año para los fondos; art. 33.5.f y g LIRPF) y si un traspaso con diferimiento vale
-- (solo entre fondos). Hasta ahora el navegador lo deducía cada vez de la cotización del día o, sin ella, del símbolo:
-- la Renta dependía de que la fuente respondiera. NULL significa «sin saber»: el navegador lo sigue deduciendo como
-- antes y el servidor no rechaza nada por él. Se rellena aquí solo lo que no deja dudas (ver abajo); el resto lo rellena
-- la aplicación con la cotización la próxima vez que la tenga, y el usuario lo puede corregir en la ficha del valor.
--
-- operations.version: bloqueo optimista, como chart_drawings.version (V4). Una pestaña que abrió una operación antes de
-- que otra la cambiara ya no la pisa en silencio.
--
-- Igual que V12, se aplica sola al desplegar, sobre datos reales y con la versión anterior aún atendiendo peticiones:
--   · Las dos columnas son nuevas, sin reescribir las tablas: kind admite NULL y version tiene un DEFAULT constante
--     (en PostgreSQL 11 o posterior, añadirla es solo un cambio del catálogo). La versión anterior sigue insertando
--     sin conocerlas: kind queda NULL y version, 0.
--   · El CHECK del tipo es NOT VALID: no repasa las filas (todas son NULL o salen del UPDATE de abajo, que solo pone
--     valores permitidos) y se exige en cada fila nueva o modificada.
--   · Todo comprueba antes si ya existe, y el UPDATE solo toca filas con kind NULL: aplicarla dos veces no falla ni
--     cambia nada.
--   · Los cerrojos se piden con espera corta y se reintentan, como en V12.
--   · No hay tipos de operación nuevos: el CHECK operations_type_check de V12 no cambia.

DO $$
DECLARE
    intento  INT  := 0;
    anterior TEXT := current_setting('lock_timeout');
BEGIN
    LOOP
        intento := intento + 1;
        BEGIN
            -- Los veinte primeros intentos esperan 3 s por el cerrojo y lo sueltan; después se espera lo que haga falta.
            PERFORM set_config('lock_timeout', CASE WHEN intento <= 20 THEN '3s' ELSE '0' END, true);

            ALTER TABLE instruments ADD COLUMN IF NOT EXISTS kind VARCHAR(10);
            IF NOT EXISTS (SELECT 1 FROM pg_constraint
                           WHERE conname = 'instruments_kind_check' AND conrelid = 'instruments'::regclass) THEN
                ALTER TABLE instruments ADD CONSTRAINT instruments_kind_check
                    CHECK (kind IN ('EQUITY', 'ETF', 'FUND', 'OTHER')) NOT VALID;
            END IF;

            ALTER TABLE operations ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

            -- Tipo de los valores cuya cotización ya se tuvo alguna vez: el último tipo que dio la fuente, que es el dato
            -- con el que el navegador ya decidía mientras la había. Solo lo que no deja dudas:
            --   · acción (EQUITY), ETF o fondo (MUTUALFUND o FUND); ningún otro tipo de cotización;
            --   · nada de símbolos de Stuttgart (.SG): Yahoo marca allí como fondo casi todo;
            --   · en un valor con traspasos, solo FUND: otro tipo haría que el servidor rechazara un registro que ya está
            --     guardado (el navegador ya lo marca con la cotización).
            -- Los demás (sin cotización guardada, como lo importado con el ISIN como ticker y sin símbolo) se quedan en NULL.
            UPDATE instruments i
               SET kind = CASE upper(c.data ->> 'quoteType')
                              WHEN 'EQUITY' THEN 'EQUITY'
                              WHEN 'ETF' THEN 'ETF'
                              ELSE 'FUND'
                          END
              FROM market_cache c
             WHERE c.kind = 'quote'
               AND c.symbol = i.symbol
               AND i.kind IS NULL
               AND jsonb_typeof(c.data) = 'object'
               AND upper(c.data ->> 'quoteType') IN ('EQUITY', 'ETF', 'MUTUALFUND', 'FUND')
               AND upper(i.symbol) NOT LIKE '%.SG'
               AND (upper(c.data ->> 'quoteType') IN ('MUTUALFUND', 'FUND')
                    OR NOT EXISTS (SELECT 1 FROM operations o
                                    WHERE o.user_id = i.user_id AND o.ticker = i.ticker
                                      AND o.transfer_ref IS NOT NULL));

            EXIT;
        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
            -- Al salir por aquí se deshace lo de este intento y se sueltan sus cerrojos. Tras 200 intentos (varios
            -- minutos con la tabla siempre ocupada, algo que no debería pasar) se deja ver el error.
            IF intento >= 200 THEN
                RAISE;
            END IF;
            PERFORM pg_sleep(0.5);
        END;
    END LOOP;
    -- Lo que quede de la migración (el apunte de Flyway) sigue con la espera que hubiera antes.
    PERFORM set_config('lock_timeout', anterior, true);
END $$;
