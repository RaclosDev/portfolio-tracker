-- instruments.kind admite GROWTH: acción de un mercado que no es regulado (BME Growth y similares), con un año de plazo en
-- la regla de recompra (art. 33.5.g LIRPF). Solo lo elige el usuario: ninguna fila cambia.
--
-- Como V13: el CHECK nuevo es NOT VALID (todas las filas cumplían ya el anterior, más estrecho), los cerrojos se piden con
-- espera corta y se reintentan, y aplicarla dos veces no cambia nada.
DO $$
DECLARE
    intento  INT  := 0;
    anterior TEXT := current_setting('lock_timeout');
BEGIN
    LOOP
        intento := intento + 1;
        BEGIN
            PERFORM set_config('lock_timeout', CASE WHEN intento <= 20 THEN '3s' ELSE '0' END, true);
            ALTER TABLE instruments DROP CONSTRAINT IF EXISTS instruments_kind_check;
            ALTER TABLE instruments ADD CONSTRAINT instruments_kind_check
                CHECK (kind IN ('EQUITY', 'GROWTH', 'ETF', 'FUND', 'OTHER')) NOT VALID;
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
