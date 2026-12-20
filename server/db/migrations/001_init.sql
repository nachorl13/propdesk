-- PropDesk: esquema inicial (PostgreSQL 14+)
-- Modelo multi-inmobiliaria (multi-tenant): toda fila de negocio lleva org_id.

-- ---------- Identidad y organizaciones ----------
CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  email          text,
  picture_url    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email)) WHERE email IS NOT NULL AND email <> '';

CREATE TABLE memberships (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'agent' CHECK (role IN ('owner', 'admin', 'agent')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

-- Un usuario puede tener varias identidades (Google y Facebook) vinculadas.
CREATE TABLE oauth_identities (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider          text NOT NULL CHECK (provider IN ('google', 'facebook')),
  provider_user_id  text NOT NULL,
  email             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);
CREATE INDEX oauth_identities_user_idx ON oauth_identities (user_id);

-- ---------- Integraciones (tokens cifrados con AES-256-GCM) ----------
CREATE TABLE facebook_connections (
  user_id              uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  fb_user_id           text NOT NULL UNIQUE,
  name                 text,
  user_token_enc       text,
  token_expires_at     timestamptz,
  missing_permissions  text[] NOT NULL DEFAULT '{}',
  selected_page_id     text,
  connected_at         timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE facebook_pages (
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id         text NOT NULL,
  name            text NOT NULL,
  page_token_enc  text NOT NULL,
  tasks           text[] NOT NULL DEFAULT '{}',
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, page_id)
);

CREATE TABLE whatsapp_accounts (
  org_id           uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  phone_number_id  text NOT NULL UNIQUE,
  display_phone    text,
  token_enc        text NOT NULL,
  verified_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- ---------- Propiedades ----------
CREATE TABLE properties (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  type          text NOT NULL CHECK (type IN ('Casa', 'Departamento', 'PH', 'Local', 'Oficina', 'Terreno')),
  operation     text NOT NULL CHECK (operation IN ('Venta', 'Alquiler')),
  price         numeric(14, 2) NOT NULL CHECK (price >= 0),
  currency      char(3) NOT NULL CHECK (currency IN ('USD', 'ARS')),
  neighborhood  text NOT NULL,
  address       text NOT NULL DEFAULT '',
  area_m2       numeric(10, 2) NOT NULL DEFAULT 0 CHECK (area_m2 >= 0),
  rooms         smallint NOT NULL DEFAULT 0 CHECK (rooms >= 0),
  bathrooms     smallint NOT NULL DEFAULT 0 CHECK (bathrooms >= 0),
  garages       smallint NOT NULL DEFAULT 0 CHECK (garages >= 0),
  description   text NOT NULL DEFAULT '',
  amenities     text[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'Borrador' CHECK (status IN ('Borrador', 'Publicada', 'Reservada', 'Vendida', 'Alquilada')),
  published_at  timestamptz,
  closed_at     timestamptz,
  views         integer NOT NULL DEFAULT 0,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('Vendida', 'Alquilada') OR closed_at IS NOT NULL)
);
CREATE INDEX properties_org_status_idx ON properties (org_id, status);
CREATE INDEX properties_org_search_idx ON properties (org_id, operation, neighborhood);

CREATE TABLE property_photos (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id  bigint NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  storage_key  text NOT NULL UNIQUE,
  mime_type    text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes   integer NOT NULL CHECK (size_bytes > 0),
  position     smallint NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX property_photos_prop_idx ON property_photos (property_id, position);

-- ---------- Contactos, conversaciones y mensajes ----------
CREATE TABLE contacts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        text NOT NULL,
  email       text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  wa_id       text,                       -- número en formato internacional, solo dígitos
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX contacts_org_wa_uq ON contacts (org_id, wa_id) WHERE wa_id IS NOT NULL;
CREATE INDEX contacts_org_email_idx ON contacts (org_id, lower(email));

CREATE TABLE conversations (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  contact_id       bigint NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  property_id      bigint REFERENCES properties(id) ON DELETE SET NULL,
  channel          text NOT NULL CHECK (channel IN ('Web', 'WhatsApp', 'Email', 'Portal', 'Teléfono', 'Facebook')),
  status           text NOT NULL DEFAULT 'Nuevo' CHECK (status IN ('Nuevo', 'Respondido', 'En seguimiento', 'Cerrado')),
  starred          boolean NOT NULL DEFAULT false,
  unread           boolean NOT NULL DEFAULT true,
  follow_up        date,
  notes            text NOT NULL DEFAULT '',
  assigned_to      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_message_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_org_last_idx ON conversations (org_id, last_message_at DESC);
CREATE INDEX conversations_org_updated_idx ON conversations (org_id, updated_at);
CREATE INDEX conversations_followup_idx ON conversations (org_id, follow_up) WHERE follow_up IS NOT NULL AND status <> 'Cerrado';
CREATE INDEX conversations_property_idx ON conversations (property_id);

CREATE TABLE messages (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id  bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  direction        text NOT NULL CHECK (direction IN ('in', 'out')),
  body             text NOT NULL,
  via              text,                   -- 'whatsapp', 'manual', 'web'
  external_id      text UNIQUE,            -- wamid de WhatsApp (deduplicación de webhooks)
  delivery_status  text CHECK (delivery_status IN ('sent', 'delivered', 'read', 'failed')),
  sent_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conv_idx ON messages (conversation_id, created_at);

CREATE TABLE tags (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name    text NOT NULL CHECK (length(name) BETWEEN 1 AND 40)
);
CREATE UNIQUE INDEX tags_org_name_uq ON tags (org_id, lower(name));

CREATE TABLE conversation_tags (
  conversation_id  bigint NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  tag_id           bigint NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, tag_id)
);
CREATE INDEX conversation_tags_tag_idx ON conversation_tags (tag_id);

-- ---------- Difusión ----------
CREATE TABLE social_posts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  property_id  bigint NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  network      text NOT NULL CHECK (network IN ('facebook', 'whatsapp')),
  external_id  text,
  url          text,
  target       text,                       -- nombre de la página o del contacto
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_posts_prop_idx ON social_posts (property_id, created_at);

-- ---------- Sesiones (connect-pg-simple) ----------
CREATE TABLE user_sessions (
  sid     varchar NOT NULL PRIMARY KEY,
  sess    json NOT NULL,
  expire  timestamp(6) NOT NULL
);
CREATE INDEX user_sessions_expire_idx ON user_sessions (expire);

-- ---------- updated_at automático ----------
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER properties_touch BEFORE UPDATE ON properties FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER conversations_touch BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
