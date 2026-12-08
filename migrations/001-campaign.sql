CREATE TABLE campaign (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  size INTEGER NOT NULL CHECK (size = 50),
  unit_cents INTEGER NOT NULL CHECK (unit_cents = 2000),
  prize_cents INTEGER NOT NULL CHECK (prize_cents = 30000)
) STRICT;

INSERT INTO campaign VALUES (1, 50, 2000, 30000);

CREATE TABLE admins (
  id TEXT PRIMARY KEY CHECK (id IN ('jeremias', 'yasmin'))
) STRICT;

INSERT INTO admins VALUES ('jeremias'), ('yasmin');

CREATE TABLE orders (
  ref TEXT PRIMARY KEY,
  request_key TEXT NOT NULL UNIQUE,
  request_digest TEXT NOT NULL,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'expired', 'cancelled', 'refunded')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL CHECK (currency = 'BRL'),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  confirmed_at INTEGER,
  refunded_at INTEGER
) STRICT;

CREATE TABLE numbers (
  number INTEGER PRIMARY KEY CHECK (number BETWEEN 1 AND 50),
  order_ref TEXT REFERENCES orders(ref)
) STRICT;

WITH RECURSIVE sequence(number) AS (
  VALUES (1)
  UNION ALL
  SELECT number + 1 FROM sequence WHERE number < 50
)
INSERT INTO numbers (number) SELECT number FROM sequence;

CREATE TABLE order_numbers (
  order_ref TEXT NOT NULL REFERENCES orders(ref),
  number INTEGER NOT NULL REFERENCES numbers(number),
  PRIMARY KEY (order_ref, number)
) STRICT;

CREATE TRIGGER lock_campaign_update BEFORE UPDATE ON campaign
WHEN EXISTS (SELECT 1 FROM orders)
BEGIN
  SELECT RAISE(ABORT, 'campaign locked');
END;

CREATE TRIGGER lock_campaign_delete BEFORE DELETE ON campaign
BEGIN
  SELECT RAISE(ABORT, 'campaign required');
END;

CREATE TRIGGER lock_numbers_insert BEFORE INSERT ON numbers
BEGIN
  SELECT RAISE(ABORT, 'inventory size fixed');
END;

CREATE TRIGGER lock_numbers_delete BEFORE DELETE ON numbers
BEGIN
  SELECT RAISE(ABORT, 'inventory size fixed');
END;

CREATE TRIGGER lock_numbers_renumber BEFORE UPDATE OF number ON numbers
BEGIN
  SELECT RAISE(ABORT, 'inventory identity fixed');
END;

CREATE TABLE payments (
  ref TEXT PRIMARY KEY,
  order_ref TEXT NOT NULL UNIQUE REFERENCES orders(ref),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL CHECK (currency = 'BRL'),
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'expired', 'cancelled', 'refunded'))
) STRICT;

CREATE TABLE payment_events (
  id TEXT PRIMARY KEY,
  order_ref TEXT NOT NULL,
  payment_ref TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'expired', 'cancelled', 'refunded')),
  occurred_at INTEGER NOT NULL,
  processed_at INTEGER
) STRICT;

CREATE TABLE reviews (
  event_id TEXT PRIMARY KEY REFERENCES payment_events(id),
  order_ref TEXT REFERENCES orders(ref),
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT REFERENCES admins(id),
  resolution TEXT
) STRICT;

CREATE TABLE draws (
  campaign_id INTEGER PRIMARY KEY CHECK (campaign_id = 1) REFERENCES campaign(id),
  id TEXT NOT NULL UNIQUE,
  eligible TEXT NOT NULL CHECK (json_valid(eligible) AND json_array_length(eligible) = 50),
  winner INTEGER NOT NULL REFERENCES numbers(number),
  winner_order TEXT NOT NULL REFERENCES orders(ref),
  actor TEXT NOT NULL REFERENCES admins(id),
  drawn_at INTEGER NOT NULL,
  published_at INTEGER,
  prize_status TEXT NOT NULL DEFAULT 'pending' CHECK (prize_status IN ('pending', 'simulated'))
) STRICT;

CREATE TRIGGER freeze_draw_result BEFORE UPDATE OF id, eligible, winner, winner_order, actor, drawn_at ON draws
BEGIN
  SELECT RAISE(ABORT, 'draw result is immutable');
END;

CREATE TRIGGER preserve_draw BEFORE DELETE ON draws
BEGIN
  SELECT RAISE(ABORT, 'draw result is immutable');
END;

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  actor TEXT NOT NULL REFERENCES admins(id),
  action TEXT NOT NULL,
  subject TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  digest TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('guest', 'admin')),
  admin_id TEXT REFERENCES admins(id),
  expires_at INTEGER NOT NULL,
  CHECK ((role = 'admin') = (admin_id IS NOT NULL))
) STRICT;

CREATE INDEX orders_pending ON orders(expires_at) WHERE status = 'pending';
CREATE INDEX numbers_order ON numbers(order_ref);
CREATE INDEX events_pending ON payment_events(occurred_at) WHERE processed_at IS NULL;
CREATE INDEX reviews_open ON reviews(created_at) WHERE resolved_at IS NULL;
