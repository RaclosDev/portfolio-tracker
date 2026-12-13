-- Recuperar la contraseña por correo (PasswordResetService). Del enlace solo se guarda el SHA-256 del token:
-- de un solo uso (used_at), caduca a los 30 minutos y pedir otro borra los anteriores de la cuenta.
CREATE TABLE password_reset_tokens (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_at    TIMESTAMPTZ
);
CREATE INDEX password_reset_tokens_user ON password_reset_tokens(user_id);
CREATE INDEX password_reset_tokens_expires ON password_reset_tokens(expires_at);
