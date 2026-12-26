// Made from src/schema.sql by "npm run build". The tables of a new database.
window.tcgSchema = `-- TCG tracker: decks, deck versions, events, matches and games, side plans.
-- A match has 1 (Bo1) or up to 3 (Bo3) games; its result is worked out from the games.
CREATE TABLE tcg_tracker__decks (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  game       TEXT NOT NULL,
  format     TEXT NOT NULL DEFAULT '',
  archetype  TEXT NOT NULL DEFAULT '',
  active     INTEGER NOT NULL DEFAULT 1,
  notes      TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE tcg_tracker__versions (
  id          INTEGER PRIMARY KEY,
  deck_id     INTEGER NOT NULL,
  label       TEXT NOT NULL,
  list        TEXT NOT NULL DEFAULT '[]',
  change_note TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tcg_tracker__versions_deck ON tcg_tracker__versions (deck_id);
CREATE TABLE tcg_tracker__events (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL,
  day     TEXT NOT NULL DEFAULT '',
  type    TEXT NOT NULL DEFAULT 'testing',
  format  TEXT NOT NULL DEFAULT '',
  record  TEXT NOT NULL DEFAULT '',
  placing TEXT NOT NULL DEFAULT ''
);
CREATE TABLE tcg_tracker__matches (
  id         INTEGER PRIMARY KEY,
  day        TEXT NOT NULL,
  game       TEXT NOT NULL,
  format     TEXT NOT NULL DEFAULT '',
  deck_id    INTEGER,
  version_id INTEGER,
  event_id   INTEGER,
  opp        TEXT NOT NULL DEFAULT '',
  opp_name   TEXT NOT NULL DEFAULT '',
  roll       TEXT NOT NULL DEFAULT '',
  chose      TEXT NOT NULL DEFAULT '',
  best_of    INTEGER NOT NULL DEFAULT 3,
  result     TEXT NOT NULL DEFAULT '',
  score      TEXT NOT NULL DEFAULT '',
  done       INTEGER NOT NULL DEFAULT 0,
  notes      TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '',
  flag       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tcg_tracker__matches_day ON tcg_tracker__matches (day);
CREATE INDEX tcg_tracker__matches_deck ON tcg_tracker__matches (deck_id);
CREATE TABLE tcg_tracker__games (
  id       INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL,
  n        INTEGER NOT NULL,
  went     TEXT NOT NULL DEFAULT '',
  result   TEXT NOT NULL DEFAULT '',
  notes    TEXT NOT NULL DEFAULT '',
  tags     TEXT NOT NULL DEFAULT '',
  UNIQUE (match_id, n)
);
CREATE TABLE tcg_tracker__side_plans (
  id         INTEGER PRIMARY KEY,
  version_id INTEGER NOT NULL,
  opp        TEXT NOT NULL,
  cards_in   TEXT NOT NULL DEFAULT '',
  cards_out  TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT '',
  UNIQUE (version_id, opp)
);
`;
