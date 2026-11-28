const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dbPath = process.env.PILOT_DB_PATH || path.join(__dirname, 'telemetry.sqlite');
const existed = dbPath !== ':memory:' && fs.existsSync(dbPath);
const db = new sqlite3.Database(dbPath);
const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function (error) {
    if (error) reject(error); else resolve({ id: this.lastID, changes: this.changes });
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => db.get(sql, params, (e, row) => e ? reject(e) : resolve(row)));
const all = (sql, params = []) => new Promise((resolve, reject) => db.all(sql, params, (e, rows) => e ? reject(e) : resolve(rows)));

const ready = (async () => {
  await run('PRAGMA foreign_keys = ON');
  await run('PRAGMA busy_timeout = 5000');
  const version = (await get('PRAGMA user_version')).user_version;
  if (version > 1) throw new Error('Database version is newer than this application.');
  if (version === 0) {
    // SQLite creates a consistent backup, including any committed WAL data.
    if (existed) {
      const backup = `${dbPath}.backup-${Date.now()}`;
      await run(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
      console.log('Created a pre-upgrade database backup.');
    }
    await run('BEGIN IMMEDIATE');
    try {
      await run(`CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, participant_id TEXT, start_time TEXT)`);
      await run(`CREATE TABLE IF NOT EXISTS telemetry_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER, event_type TEXT,
        task_id TEXT, block_id TEXT, timestamp TEXT, details TEXT,
        FOREIGN KEY(session_id) REFERENCES sessions(id))`);
      const sessionColumns = await all('PRAGMA table_info(sessions)');
      if (!sessionColumns.some(c => c.name === 'metadata')) await run("ALTER TABLE sessions ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'");
      for (const name of ['attempt_id', 'client_event_id', 'occurred_at']) {
        if (!(await all('PRAGMA table_info(telemetry_events)')).some(c => c.name === name)) {
          await run(`ALTER TABLE telemetry_events ADD COLUMN ${name} TEXT`);
        }
      }
      await run(`CREATE TABLE attempts (
        id TEXT PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id),
        task_id TEXT NOT NULL, block_id TEXT NOT NULL CHECK(block_id IN ('A','B','C')),
        challenge_snapshot TEXT NOT NULL, catalog_hash TEXT NOT NULL,
        started_at TEXT NOT NULL, deadline_at TEXT NOT NULL, ended_at TEXT,
        outcome TEXT NOT NULL DEFAULT 'active' CHECK(outcome IN ('active','solved','abandoned','timeout','invalidated')),
        reason TEXT, familiarity TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
        verified_at TEXT, last_observed_at TEXT, uncertain INTEGER NOT NULL DEFAULT 0)`);
      // One shared Juice Shop instance means one active attempt across all sessions.
      await run("CREATE UNIQUE INDEX one_active_attempt ON attempts((1)) WHERE outcome='active'");
      await run('CREATE UNIQUE INDEX unique_client_event ON telemetry_events(client_event_id) WHERE client_event_id IS NOT NULL');
      await run('CREATE INDEX events_by_attempt ON telemetry_events(attempt_id)');
      await run(`CREATE TABLE ai_interactions (
        id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES attempts(id),
        model TEXT NOT NULL, prompt TEXT NOT NULL, dom_context TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','interrupted')),
        requested_at TEXT NOT NULL, completed_at TEXT, response TEXT, error TEXT)`);
      await run("CREATE UNIQUE INDEX one_pending_ai ON ai_interactions(attempt_id) WHERE status='pending'");
      await run('PRAGMA user_version = 1');
      await run('COMMIT');
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  }
  await run("UPDATE ai_interactions SET status='interrupted', error='Backend restarted during the provider request', completed_at=? WHERE status='pending'", [new Date().toISOString()]);
  // Completion during a backend outage cannot be timed reliably.
  await run("UPDATE attempts SET uncertain=1 WHERE outcome='active'");
})();

module.exports = { db, ready, run, get, all };
