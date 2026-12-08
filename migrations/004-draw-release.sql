CREATE TABLE guest_draw_release (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  released_at INTEGER NOT NULL,
  actor TEXT NOT NULL REFERENCES admins(id)
) STRICT;
