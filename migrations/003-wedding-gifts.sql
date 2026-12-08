CREATE TABLE gift_orders (
  id TEXT PRIMARY KEY,
  request_key TEXT NOT NULL UNIQUE,
  request_digest TEXT NOT NULL,
  refund_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount BETWEEN 2000 AND 100000 AND amount % 2000 = 0),
  status TEXT NOT NULL CHECK (status IN ('creating', 'pending', 'confirmed', 'closed', 'review', 'refund_pending', 'refunded')),
  provider_id TEXT UNIQUE,
  provider_updated_at INTEGER NOT NULL DEFAULT 0,
  ticket_url TEXT,
  pix_code TEXT,
  qr_base64 TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER
) STRICT;

CREATE TABLE gift_order_numbers (
  order_id TEXT NOT NULL REFERENCES gift_orders(id),
  number INTEGER NOT NULL REFERENCES numbers(number),
  PRIMARY KEY (order_id, number)
) STRICT;

CREATE TABLE gift_assignments (
  number INTEGER PRIMARY KEY REFERENCES numbers(number),
  order_id TEXT NOT NULL REFERENCES gift_orders(id)
) STRICT;

CREATE TABLE guest_invitations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT,
  entered_at INTEGER,
  CHECK ((name IS NULL) = (entered_at IS NULL))
) STRICT;

CREATE TABLE guest_draw (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  winner TEXT NOT NULL REFERENCES guest_invitations(id),
  entries TEXT NOT NULL CHECK (json_valid(entries) AND json_array_length(entries) > 0),
  drawn_at INTEGER NOT NULL,
  actor TEXT NOT NULL REFERENCES admins(id),
  published_at INTEGER
) STRICT;

CREATE TRIGGER keep_guest_draw BEFORE UPDATE OF winner, entries, drawn_at, actor ON guest_draw
BEGIN
  SELECT RAISE(ABORT, 'draw result is immutable');
END;

CREATE TRIGGER keep_guest_draw_history BEFORE DELETE ON guest_draw
BEGIN
  SELECT RAISE(ABORT, 'draw result is immutable');
END;
