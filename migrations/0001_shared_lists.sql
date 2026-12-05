-- Shared grocery lists (lib/lists/lists.js): one list per household, its members, open invitations and items.
CREATE TABLE lists (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, -- goes up on every change, so open pages can poll cheaply
  created TEXT NOT NULL
);

CREATE TABLE members (
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE, -- each person is on exactly one list
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  PRIMARY KEY (list_id, username)
);

CREATE TABLE invitations (
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  created TEXT NOT NULL,
  PRIMARY KEY (list_id, username)
);
CREATE INDEX invitations_by_username ON invitations(username);

CREATE TABLE items (
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  text TEXT NOT NULL,
  store TEXT,
  price REAL,
  detail TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL,
  PRIMARY KEY (list_id, id)
);
