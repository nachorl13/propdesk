-- PropDesk: pedidos de eliminación de datos de usuario (requisito de Meta).
-- Solo se guarda el código y el estado: ningún dato personal del usuario que pidió la eliminación.
CREATE TABLE data_deletion_requests (
  code          text PRIMARY KEY CHECK (code ~ '^[0-9a-f]{20}$'),
  source        text NOT NULL CHECK (source IN ('facebook')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);
