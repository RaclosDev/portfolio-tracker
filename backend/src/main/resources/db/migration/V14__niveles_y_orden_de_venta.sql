-- Venta, como la compra: hasta tres precios de venta por valor (en zona cuando la cotización SUBE hasta ellos) y una
-- orden de venta propia en el bróker, que puede convivir con la de compra.
--
-- touched_orders.side: una orden tocada puede ser de compra o de venta (la de venta propone apuntar una venta en la
-- cartera). Las que ya hay son todas de compra. La unicidad pasa a ser por valor, lado y precio.
--
-- Como V12 y V13, se aplica sola al desplegar con la versión anterior aún atendiendo peticiones: columnas nuevas con
-- DEFAULT constante (solo cambia el catálogo) y todo comprueba antes si ya existe, para poder aplicarla dos veces.

ALTER TABLE watch_items ADD COLUMN IF NOT EXISTS sell_prices DOUBLE PRECISION[] NOT NULL DEFAULT '{}';
ALTER TABLE watch_items ADD COLUMN IF NOT EXISTS sell_order_active BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE watch_items ADD COLUMN IF NOT EXISTS sell_order_price DOUBLE PRECISION;
ALTER TABLE watch_items ADD COLUMN IF NOT EXISTS sell_order_until DATE;

ALTER TABLE touched_orders ADD COLUMN IF NOT EXISTS side VARCHAR(4) NOT NULL DEFAULT 'buy';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'touched_orders_side_check' AND conrelid = 'touched_orders'::regclass) THEN
        ALTER TABLE touched_orders ADD CONSTRAINT touched_orders_side_check CHECK (side IN ('buy', 'sell'));
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'touched_orders_item_id_order_price_key' AND conrelid = 'touched_orders'::regclass) THEN
        ALTER TABLE touched_orders DROP CONSTRAINT touched_orders_item_id_order_price_key;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'touched_orders_item_side_price_key' AND conrelid = 'touched_orders'::regclass) THEN
        ALTER TABLE touched_orders ADD CONSTRAINT touched_orders_item_side_price_key UNIQUE (item_id, side, order_price);
    END IF;
END $$;
