-- Fotos guardadas dentro de PostgreSQL (STORAGE=db), para plataformas sin disco persistente.
CREATE TABLE IF NOT EXISTS photo_blobs (
  key        text PRIMARY KEY CHECK (key ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'),
  mime       text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
