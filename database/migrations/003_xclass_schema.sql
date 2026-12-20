PRAGMA foreign_keys=ON;
CREATE TABLE challenge (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('truth','dare')),
 category TEXT NOT NULL, tone TEXT NOT NULL, family TEXT NOT NULL,
 prompt TEXT NOT NULL UNIQUE, celebrity_name TEXT, celebrity_card_id TEXT,
 language TEXT NOT NULL DEFAULT 'en-IN', active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 CHECK((celebrity_name IS NULL)=(celebrity_card_id IS NULL))
);
CREATE INDEX challenge_filter ON challenge(kind,tone,category,active);
CREATE INDEX challenge_family ON challenge(family);
CREATE TABLE catalog_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
INSERT INTO catalog_meta VALUES('version','xclass-v1'),('count','950'),('scope','950 distinct authored-template prompt combinations; use family+celebrity cooldowns');
