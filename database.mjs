import { DatabaseSync } from 'node:sqlite';

// Starter data for the scissors demo, also used with an empty database.
const scissorsExamples = [['Model A', 57], ['Model B', 38], ['Model C', 47], ['Model D', 65], ['Model E', 52]];

export function openGameDatabase(path, roundId, objectId) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS model_sets (
        id INTEGER PRIMARY KEY,
        round_id TEXT NOT NULL,
        week_start TEXT,
        UNIQUE (round_id, week_start),
        CHECK (week_start IS NULL OR (
          date(week_start, '+0 days') IS week_start AND strftime('%w', week_start) IS '1'
        ))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS demo_set_per_round
        ON model_sets(round_id) WHERE week_start IS NULL;
      CREATE TABLE IF NOT EXISTS model_estimates (
        set_id INTEGER NOT NULL REFERENCES model_sets(id),
        model_name TEXT NOT NULL,
        model_version TEXT NOT NULL,
        grams REAL NOT NULL CHECK (grams > 0),
        PRIMARY KEY (set_id, model_name, model_version)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS scores (
        attempt TEXT PRIMARY KEY, round_id TEXT NOT NULL, nickname TEXT NOT NULL,
        grams REAL NOT NULL, error_pct REAL NOT NULL, submitted_at INTEGER NOT NULL,
        model_set_id INTEGER REFERENCES model_sets(id)
      );
    `);
    const columns = db.prepare('PRAGMA table_info(scores)').all();
    if (!columns.some(column => column.name === 'model_set_id')) {
      db.exec('ALTER TABLE scores ADD COLUMN model_set_id INTEGER REFERENCES model_sets(id)');
    }
    db.exec(`CREATE VIEW IF NOT EXISTS personal_bests AS
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY round_id, nickname ORDER BY error_pct, submitted_at, attempt
      ) AS personal_order FROM scores`);

    if (objectId === 'artisan-scissors-v2') {
      const demo = db.prepare(`INSERT INTO model_sets (round_id, week_start) VALUES (?, NULL)
        ON CONFLICT (round_id) WHERE week_start IS NULL DO NOTHING RETURNING id`).get(roundId);
      if (demo) {
        const insert = db.prepare(`INSERT INTO model_estimates (set_id, model_name, model_version, grams)
          VALUES (?, ?, 'demo', ?)`);
        for (const [name, grams] of scissorsExamples) insert.run(demo.id, name, grams);
      }
    }
    db.exec('COMMIT');
    return db;
  } catch (error) {
    db.close(); // Closing also rolls back an unfinished migration.
    throw error;
  }
}
