CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  component_type text NOT NULL CHECK (
    component_type IN (
      'gpu',
      'cpu',
      'motherboard',
      'psu',
      'case',
      'memory',
      'storage',
      'cooling',
      'modification'
    )
  ),
  socket_type text,
  chipset text,
  memory_type text,
  form_factor text,
  interface_type text,
  vram_gb integer CHECK (vram_gb IS NULL OR vram_gb >= 0),
  pcie_generation numeric(3, 1) CHECK (pcie_generation IS NULL OR pcie_generation > 0),
  slot_width numeric(3, 1) CHECK (slot_width IS NULL OR slot_width > 0),
  length_mm integer CHECK (length_mm IS NULL OR length_mm > 0),
  max_wattage integer NOT NULL DEFAULT 0 CHECK (max_wattage >= 0),
  stock_on_hand integer NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
  reserved_stock integer NOT NULL DEFAULT 0 CHECK (
    reserved_stock >= 0 AND reserved_stock <= stock_on_hand
  ),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  technical_specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS products_component_type_idx
  ON products (component_type);

CREATE INDEX IF NOT EXISTS products_specs_gin_idx
  ON products USING gin (technical_specs jsonb_path_ops);

CREATE TABLE IF NOT EXISTS compatibility_rules (
  id bigserial PRIMARY KEY,
  source_component_type text NOT NULL,
  target_component_type text NOT NULL,
  rule_kind text NOT NULL CHECK (
    rule_kind IN (
      'same_value',
      'numeric_gte',
      'numeric_lte',
      'allowed_pair',
      'forbidden_pair',
      'sum_lte'
    )
  ),
  source_attribute text NOT NULL,
  target_attribute text NOT NULL,
  required_value text,
  max_total numeric,
  message text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS compatibility_rules_lookup_idx
  ON compatibility_rules (
    source_component_type,
    target_component_type,
    is_active
  );

CREATE TABLE IF NOT EXISTS inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'completed', 'cancelled', 'expired')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);

CREATE INDEX IF NOT EXISTS inventory_reservations_user_status_idx
  ON inventory_reservations (user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS inventory_reservation_items (
  reservation_id uuid NOT NULL REFERENCES inventory_reservations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reservation_id, product_id)
);

CREATE TABLE IF NOT EXISTS inventory_ledger (
  id bigserial PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products(id),
  reservation_id uuid REFERENCES inventory_reservations(id),
  user_id uuid,
  movement_type text NOT NULL CHECK (
    movement_type IN (
      'reservation_created',
      'reservation_released',
      'sale_committed',
      'stock_adjustment'
    )
  ),
  quantity_delta integer NOT NULL,
  stock_on_hand_after integer NOT NULL CHECK (stock_on_hand_after >= 0),
  reserved_stock_after integer NOT NULL CHECK (reserved_stock_after >= 0),
  available_stock_after integer NOT NULL CHECK (available_stock_after >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- BRIN is tiny and append-friendly, making it suitable for high-write ledger scans by time.
CREATE INDEX IF NOT EXISTS inventory_ledger_created_at_brin_idx
  ON inventory_ledger USING brin (created_at) WITH (pages_per_range = 64);

-- Narrow btree keeps per-product history fast without adding heavy write amplification.
CREATE INDEX IF NOT EXISTS inventory_ledger_product_created_at_idx
  ON inventory_ledger (product_id, created_at DESC);
