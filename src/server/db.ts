import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

export interface DbConnection {
  db: Database.Database;
  dbPath: string;
  close: () => void;
}

export function initDatabase(customDbPath?: string): DbConnection {
  const envDb = process.env.DATABASE_PATH?.trim();
  const validEnvDb =
    envDb && (envDb === ':memory:' || envDb.includes('/') || envDb.includes('\\') || envDb.endsWith('.db') || envDb.endsWith('.sqlite'))
      ? envDb
      : undefined;
  const dbPath = customDbPath || validEnvDb || './data/jamal-frozen-food.db';
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  ensureDefaultSettings(db);

  return {
    db,
    dbPath,
    close: () => db.close(),
  };
}

export function runMigrations(db: Database.Database): void {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found at ${migrationsDir}`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const getApplied = db.prepare('SELECT version FROM schema_migrations WHERE version = ?');
  const markApplied = db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)');

  for (const file of files) {
    const existing = getApplied.get(file) as { version: string } | undefined;
    if (existing) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const applyMigration = db.transaction(() => {
      db.exec(sql);
      markApplied.run(file, new Date().toISOString());
    });
    applyMigration();
  }
}

export function ensureDefaultSettings(db: Database.Database): void {
  const existing = db.prepare('SELECT id FROM business_settings WHERE id = 1').get();
  if (!existing) {
    db.prepare(
      `INSERT INTO business_settings (
        id, business_name, address, phone, receipt_footer, receipt_paper_size,
        currency, default_display_mode, default_low_stock_threshold, allow_oversell, updated_at
      ) VALUES (1, 'Jamal Frozen Food', '', '', 'Thank you for shopping at Jamal Frozen Food.', '80mm', 'PKR', 'grid', 5, 0, ?)`
    ).run(new Date().toISOString());
  }
}

