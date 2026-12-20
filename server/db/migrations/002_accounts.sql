-- PropDesk: cuentas con email y contraseña, verificación de email, recuperación y equipo.

ALTER TABLE users
  ADD COLUMN password_hash      text,          -- scrypt (N=2^15, r=8, p=1), formato propio versionado
  ADD COLUMN email_verified_at  timestamptz,
  ADD COLUMN current_org_id     uuid REFERENCES organizations(id) ON DELETE SET NULL;

-- Los emails que vinieron de Google/Facebook ya están verificados por el proveedor.
UPDATE users SET email_verified_at = created_at WHERE email IS NOT NULL AND email <> '';

-- Tokens de un solo uso (se guarda solo el hash SHA-256, nunca el token).
CREATE TABLE auth_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens (user_id, purpose);

-- Invitaciones a sumarse a una inmobiliaria.
CREATE TABLE invitations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email        text NOT NULL,
  role         text NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'agent')),
  token_hash   text NOT NULL UNIQUE,
  invited_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX invitations_pending_uq ON invitations (org_id, lower(email)) WHERE accepted_at IS NULL;
