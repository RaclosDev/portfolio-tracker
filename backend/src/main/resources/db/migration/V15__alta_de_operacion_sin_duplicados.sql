-- operations.client_id: identificador que el navegador pone a cada alta (un UUID por formulario abierto) para poder
-- repetirla sin duplicarla (auditoría del 21-dic, P1-1). Si el servidor guarda pero la respuesta se pierde, el segundo
-- «Guardar» llega con el mismo identificador y recibe la operación que ya está.
--
-- NULL es «sin identificador»: lo que ya había, lo importado, lo restaurado de una copia y lo que mande un cliente
-- anterior. Por eso el índice único es parcial.
--
-- Como V13, se aplica sola al desplegar con la versión anterior aún atendiendo peticiones: la columna admite NULL (solo
-- cambia el catálogo) y la versión anterior sigue leyendo e insertando sin conocerla. Todo comprueba antes si ya existe,
-- para poder aplicarla dos veces, y los cerrojos se piden con espera corta y se reintentan.

DO $$
DECLARE
    intento  INT  := 0;
    anterior TEXT := current_setting('lock_timeout');
BEGIN
    LOOP
        intento := intento + 1;
        BEGIN
            PERFORM set_config('lock_timeout', CASE WHEN intento <= 20 THEN '3s' ELSE '0' END, true);
            ALTER TABLE operations ADD COLUMN IF NOT EXISTS client_id UUID;
            CREATE UNIQUE INDEX IF NOT EXISTS operations_user_client_key
                ON operations (user_id, client_id) WHERE client_id IS NOT NULL;
            EXIT;
        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
            IF intento >= 200 THEN
                RAISE;
            END IF;
            PERFORM pg_sleep(0.5);
        END;
    END LOOP;
    PERFORM set_config('lock_timeout', anterior, true);
END $$;
