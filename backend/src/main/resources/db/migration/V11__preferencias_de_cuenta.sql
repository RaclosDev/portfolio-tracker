-- Preferencias de uso de la interfaz (indicadores del gráfico, orden y filtros de las tablas…): un mapa clave → valor
-- que guarda el navegador. Van aparte de los ajustes porque estos viajan en cada refresco de la lista.
ALTER TABLE user_settings ADD COLUMN prefs JSONB NOT NULL DEFAULT '{}'::jsonb;
