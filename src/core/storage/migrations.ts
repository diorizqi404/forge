import type { SqliteDatabase } from './sqlite-adapter.ts';
import { runInTransaction } from './sqlite-adapter.ts';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_forge_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        root_path TEXT NOT NULL UNIQUE,
        active_packages_json TEXT NOT NULL DEFAULT '["proposal"]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        model_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        reasoning TEXT,
        model_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS packages (
        name TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        description TEXT NOT NULL,
        source_path TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        loaded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        package_name TEXT NOT NULL REFERENCES packages(name) ON DELETE CASCADE,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        description TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        loaded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_definitions (
        id TEXT PRIMARY KEY,
        package_name TEXT NOT NULL,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        definition_json TEXT NOT NULL,
        loaded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        workflow_name TEXT NOT NULL,
        workflow_version TEXT NOT NULL,
        status TEXT NOT NULL,
        selected_model TEXT,
        input_snapshot_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_steps (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        step_id TEXT NOT NULL,
        name TEXT NOT NULL,
        step_type TEXT NOT NULL,
        skill_name TEXT,
        skill_version TEXT,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        model_id TEXT,
        output_summary TEXT,
        output_artifacts_json TEXT NOT NULL DEFAULT '[]',
        error_message TEXT,
        error_category TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(run_id, step_id)
      );

      CREATE TABLE IF NOT EXISTS step_attempts (
        id TEXT PRIMARY KEY,
        workflow_step_row_id TEXT NOT NULL REFERENCES workflow_steps(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        step_id TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        status TEXT NOT NULL,
        model_id TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error_message TEXT,
        output_summary TEXT
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT,
        step_id TEXT,
        relative_path TEXT NOT NULL,
        staging_path TEXT,
        status TEXT NOT NULL CHECK(status IN ('staged', 'promoted', 'superseded', 'rejected')),
        content_hash TEXT NOT NULL,
        mime_type TEXT NOT NULL DEFAULT 'text/plain',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT,
        step_id TEXT,
        action_type TEXT NOT NULL,
        description TEXT NOT NULL,
        reason TEXT NOT NULL,
        target_path TEXT NOT NULL,
        staging_path TEXT,
        diff_preview TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'edited')),
        decision_rationale TEXT,
        decided_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_executions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        run_id TEXT,
        step_id TEXT,
        tool_name TEXT NOT NULL,
        input_summary TEXT NOT NULL,
        output_summary TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS model_selections (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        scope TEXT NOT NULL,
        model_id TEXT NOT NULL,
        source_precedence TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        provenance TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('proposed', 'approved', 'superseded')),
        rationale TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_runs_project ON workflow_runs(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_steps_run ON workflow_steps(run_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_approvals_project ON approvals(project_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id, relative_path);
      CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_events(project_id, created_at DESC);
    `,
  },
  {
    version: 2,
    name: 'add_workflow_run_package_name',
    sql: `
      ALTER TABLE workflow_runs ADD COLUMN package_name TEXT NOT NULL DEFAULT 'proposal';
    `,
  },
];

export function applyMigrations(db: SqliteDatabase): number[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all();
  const appliedSet = new Set(appliedRows.map((r) => Number(r.version)));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedSet.has(migration.version)) {
      continue;
    }
    runInTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    newlyApplied.push(migration.version);
  }

  return newlyApplied;
}
