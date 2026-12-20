-- Restricciones que faltaban en el esquema (auditoría del 20-dic, B16) y la fila del relevo del vigilante de avisos (O12).
--
-- Esta migración se aplica sola al desplegar, sobre datos reales que no se han podido revisar y con la versión anterior
-- todavía atendiendo peticiones. Por eso está escrita para no fallar ni dejar a nadie esperando:
--   · Las restricciones nuevas son NOT VALID: PostgreSQL no repasa las filas que ya existen (un dato antiguo que no las
--     cumpla no hace fallar la migración, y la tabla no se recorre ni se reescribe). Sí se exigen desde ahora en cada
--     fila nueva o modificada. Validarlas (VALIDATE CONSTRAINT) queda para cuando se hayan revisado los datos a mano.
--   · Todo comprueba antes si ya existe: aplicarla dos veces no falla.
--   · Los ALTER TABLE necesitan un cerrojo sobre la tabla. Se pide con espera corta y se reintenta: así una transacción
--     larga de la versión anterior (restaurar una copia) no deja en cola a todas las demás peticiones detrás de la
--     migración, y un interbloqueo con ella se reintenta en vez de tumbar el despliegue.
--
-- Los importes siguen en DOUBLE PRECISION a propósito: pasarlos a NUMERIC reescribe las tablas y no compensa.

-- Relevo del vigilante de avisos: durante un despliegue conviven unos segundos la instancia vieja y la nueva, las dos
-- con el vigilante en marcha. Esta fila dice cuál de las dos avisa (ver AlertLease). No es un cerrojo de sesión
-- (pg_advisory_lock) porque la aplicación se conecta por el pooler de Neon en modo transacción, donde no sirven.
CREATE TABLE IF NOT EXISTS alert_lease (
    name    VARCHAR(40) PRIMARY KEY,
    holder  UUID        NOT NULL,
    seen_at TIMESTAMPTZ NOT NULL
);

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

            -- Cada operación es de un valor de la cartera de su usuario. El código los relaciona por (usuario, ticker),
            -- no por id, así que la clave foránea es compuesta. DEFERRABLE INITIALLY DEFERRED: se comprueba al
            -- confirmar la transacción, porque el alta guarda la operación y crea el valor en la misma transacción,
            -- en el orden que decida Hibernate.
            IF NOT EXISTS (SELECT 1 FROM pg_constraint
                           WHERE conname = 'operations_instrument_fk' AND conrelid = 'operations'::regclass) THEN
                ALTER TABLE operations ADD CONSTRAINT operations_instrument_fk
                    FOREIGN KEY (user_id, ticker) REFERENCES instruments (user_id, ticker)
                    DEFERRABLE INITIALLY DEFERRED NOT VALID;
            END IF;

            -- Los tipos de OperationType. Un tipo nuevo en el código necesita su migración (hay un test que lo recuerda).
            IF NOT EXISTS (SELECT 1 FROM pg_constraint
                           WHERE conname = 'operations_type_check' AND conrelid = 'operations'::regclass) THEN
                ALTER TABLE operations ADD CONSTRAINT operations_type_check
                    CHECK (type IN ('buy', 'sell', 'transfer_out', 'transfer_in', 'dividend', 'scrip', 'rights_sale',
                                    'issue_premium', 'attendance_premium', 'split')) NOT VALID;
            END IF;

            -- La divisa de un valor: tres letras mayúsculas, lo mismo que valida InstrumentRequest.
            IF NOT EXISTS (SELECT 1 FROM pg_constraint
                           WHERE conname = 'instruments_currency_check' AND conrelid = 'instruments'::regclass) THEN
                ALTER TABLE instruments ADD CONSTRAINT instruments_currency_check
                    CHECK (currency ~ '^[A-Z]{3}$') NOT VALID;
            END IF;

            -- Borrar una cuenta borra sus retos (ON DELETE CASCADE): sin índice, recorría la tabla entera. La tabla
            -- es mínima (los retos caducan a los 5 minutos y se purgan cada noche), así que crearlo es inmediato.
            CREATE INDEX IF NOT EXISTS passkey_challenges_user ON passkey_challenges (user_id);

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
