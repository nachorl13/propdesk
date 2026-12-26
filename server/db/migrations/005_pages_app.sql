-- App de Meta aparte para vincular páginas (META_PAGES_APP_ID). Su id de usuario de Facebook es distinto al de la
-- app de inicio de sesión (ids app-scoped), así que se guarda en otra columna. Una persona que entró con email y
-- contraseña puede vincular páginas sin haber conectado nunca la app de inicio de sesión: fb_user_id queda NULL.
ALTER TABLE facebook_connections ALTER COLUMN fb_user_id DROP NOT NULL;
ALTER TABLE facebook_connections ADD COLUMN IF NOT EXISTS pages_fb_user_id text UNIQUE;
