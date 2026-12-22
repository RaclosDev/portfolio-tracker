-- Permiso de solo lectura del widget de la app de Android (WidgetService): con él solo se lee el valor de la cartera.
-- En la base solo está su SHA-256. Es de una sesión (family_id, el de refresh_tokens): deja de valer al cerrarla o al
-- cambiar la contraseña, sin tener que borrarlo aparte. Uno por sesión: pedir otro sustituye al anterior.
--
-- Solo añade una tabla: la versión anterior sigue funcionando sin conocerla mientras se despliega.
CREATE TABLE widget_tokens (
    family_id  UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX widget_tokens_user ON widget_tokens(user_id);
