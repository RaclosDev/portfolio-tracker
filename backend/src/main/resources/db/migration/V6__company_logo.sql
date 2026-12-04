-- Logo de cada valor por ISIN: se descarga una vez de la fuente y desde entonces se sirve desde aquí.
-- svg null: se buscó y la fuente no tiene logo (o no era un SVG seguro). source_url: de dónde salió, versionada
-- con su hash, para no volver a descargarlo si no cambia. checked_at: última vez que se comprobó en la fuente.
CREATE TABLE company_logo (
    isin       VARCHAR(12) PRIMARY KEY,
    svg        TEXT,
    source_url VARCHAR(500),
    checked_at TIMESTAMPTZ NOT NULL
);
