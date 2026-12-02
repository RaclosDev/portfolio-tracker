-- Versión de la app de Android de Google Play (versionCode) con la que se usa cada cuenta y cuándo se vio por
-- última vez: para saber quién tiene la app y quién no la ha actualizado. Null si nunca ha entrado desde la app.
ALTER TABLE users ADD COLUMN android_app_version INTEGER;
ALTER TABLE users ADD COLUMN android_app_seen_at TIMESTAMPTZ;
