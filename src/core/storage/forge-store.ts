import crypto from 'node:crypto';
import type {
  ApprovalRecord,
  ApprovalStatus,
  ArtifactRecord,
  AuditEventRecord,
  MessageRecord,
  PackageManifest,
  ProjectRecord,
  SessionRecord,
  SkillManifest,
  StepAttemptRecord,
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowRunStatus,
  WorkflowStepRecord,
  WorkflowStepStatus,
} from '../types.ts';
import { redactSecrets } from '../security/redact.ts';
import { applyMigrations } from './migrations.ts';
import { openSqliteDatabase, runInTransaction, type SqliteDatabase } from './sqlite-adapter.ts';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export class ForgeStore {
  public readonly db: SqliteDatabase;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = openSqliteDatabase(dbPath);
    applyMigrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  // --- Projects ---

  upsertProject(input: {
    id?: string;
    slug: string;
    name: string;
    description: string;
    rootPath: string;
    activePackages: string[];
  }): ProjectRecord {
    const existing = this.getProjectBySlug(input.slug);
    const ts = nowIso();
    if (existing) {
      this.db
        .prepare(
          `UPDATE projects SET name = ?, description = ?, root_path = ?, active_packages_json = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          input.name,
          input.description,
          input.rootPath,
          JSON.stringify(input.activePackages),
          ts,
          existing.id,
        );
      return this.getProjectById(existing.id)!;
    }

    const id = input.id ?? newId('prj');
    this.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, root_path, active_packages_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.slug,
        input.name,
        input.description,
        input.rootPath,
        JSON.stringify(input.activePackages),
        ts,
        ts,
      );
    return this.getProjectById(id)!;
  }

  getProjectById(id: string): ProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    return row ? this.mapProject(row) : null;
  }

  getProjectBySlug(slug: string): ProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug);
    return row ? this.mapProject(row) : null;
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all();
    return rows.map((r) => this.mapProject(r));
  }

  private mapProject(row: Record<string, unknown>): ProjectRecord {
    return {
      id: String(row.id),
      slug: String(row.slug),
      name: String(row.name),
      description: String(row.description ?? ''),
      rootPath: String(row.root_path),
      activePackages: JSON.parse(String(row.active_packages_json ?? '["proposal"]')) as string[],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // --- Sessions & Messages ---

  createSession(projectId: string, title: string, modelId: string | null): SessionRecord {
    const id = newId('ses');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO sessions (id, project_id, title, model_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, projectId, title, modelId, ts, ts);
    return this.getSessionById(id, projectId)!;
  }

  getSessionById(sessionId: string, projectId: string): SessionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE id = ? AND project_id = ?')
      .get(sessionId, projectId);
    return row ? this.mapSession(row) : null;
  }

  getLatestSession(projectId: string): SessionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(projectId);
    return row ? this.mapSession(row) : null;
  }

  listSessions(projectId: string): SessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM sessions WHERE project_id = ? ORDER BY updated_at DESC')
      .all(projectId);
    return rows.map((r) => this.mapSession(r));
  }

  updateSessionModel(sessionId: string, projectId: string, modelId: string): void {
    this.db
      .prepare('UPDATE sessions SET model_id = ?, updated_at = ? WHERE id = ? AND project_id = ?')
      .run(modelId, nowIso(), sessionId, projectId);
  }

  appendMessage(input: {
    sessionId: string;
    projectId: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    reasoning?: string | null;
    modelId: string | null;
  }): MessageRecord {
    const id = newId('msg');
    const ts = nowIso();
    const safeContent = redactSecrets(input.content);
    const safeReasoning = input.reasoning ? redactSecrets(input.reasoning) : null;
    runInTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO messages (id, session_id, project_id, role, content, reasoning, model_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.sessionId,
          input.projectId,
          input.role,
          safeContent,
          safeReasoning,
          input.modelId,
          ts,
        );
      this.db
        .prepare('UPDATE sessions SET updated_at = ? WHERE id = ? AND project_id = ?')
        .run(ts, input.sessionId, input.projectId);
    });
    return {
      id,
      sessionId: input.sessionId,
      projectId: input.projectId,
      role: input.role,
      content: safeContent,
      reasoning: safeReasoning,
      modelId: input.modelId,
      createdAt: ts,
    };
  }

  listMessages(sessionId: string, projectId: string, limit = 100): MessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages WHERE session_id = ? AND project_id = ? ORDER BY created_at ASC LIMIT ?`,
      )
      .all(sessionId, projectId, limit);
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      projectId: String(r.project_id),
      role: r.role as 'user' | 'assistant' | 'system',
      content: String(r.content),
      reasoning: r.reasoning ? String(r.reasoning) : null,
      modelId: r.model_id ? String(r.model_id) : null,
      createdAt: String(r.created_at),
    }));
  }

  private mapSession(row: Record<string, unknown>): SessionRecord {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title),
      modelId: row.model_id ? String(row.model_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // --- Packages, Skills, Workflow Definitions ---

  upsertPackage(pkg: PackageManifest, sourcePath: string): void {
    this.db
      .prepare(
        `INSERT INTO packages (name, version, description, source_path, manifest_json, loaded_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET version=excluded.version, description=excluded.description,
         source_path=excluded.source_path, manifest_json=excluded.manifest_json, loaded_at=excluded.loaded_at`,
      )
      .run(pkg.name, pkg.version, pkg.description, sourcePath, JSON.stringify(pkg), nowIso());
  }

  upsertSkill(skill: SkillManifest): void {
    const id = `${skill.packageName}.${skill.name}`;
    this.db
      .prepare(
        `INSERT INTO skills (id, package_name, name, version, description, manifest_json, loaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET version=excluded.version, description=excluded.description,
         manifest_json=excluded.manifest_json, loaded_at=excluded.loaded_at`,
      )
      .run(
        id,
        skill.packageName,
        skill.name,
        skill.version,
        skill.description,
        JSON.stringify(skill),
        nowIso(),
      );
  }

  upsertWorkflowDefinition(def: WorkflowDefinition): void {
    const id = `${def.packageName}.${def.name}@${def.version}`;
    this.db
      .prepare(
        `INSERT INTO workflow_definitions (id, package_name, name, version, definition_json, loaded_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET definition_json=excluded.definition_json, loaded_at=excluded.loaded_at`,
      )
      .run(id, def.packageName, def.name, def.version, JSON.stringify(def), nowIso());
  }

  // --- Workflow Runs & Steps ---

  createWorkflowRun(input: {
    projectId: string;
    definition: WorkflowDefinition;
    selectedModel: string | null;
    inputSnapshot: Record<string, unknown>;
    skillVersions: Record<string, string>;
  }): { run: WorkflowRunRecord; steps: WorkflowStepRecord[] } {
    const runId = newId('run');
    const ts = nowIso();
    runInTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO workflow_runs (id, project_id, package_name, workflow_name, workflow_version, status, selected_model, input_snapshot_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        )
        .run(
          runId,
          input.projectId,
          input.definition.packageName,
          input.definition.name,
          input.definition.version,
          input.selectedModel,
          JSON.stringify(input.inputSnapshot),
          ts,
          ts,
        );

      for (const step of input.definition.steps) {
        const rowId = newId('stp');
        const initialStatus: WorkflowStepStatus = step.depends_on.length === 0 ? 'ready' : 'pending';
        this.db
          .prepare(
            `INSERT INTO workflow_steps (id, run_id, project_id, step_id, name, step_type, skill_name, skill_version, status, attempt_count, model_id, output_artifacts_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '[]', ?, ?)`,
          )
          .run(
            rowId,
            runId,
            input.projectId,
            step.id,
            step.name,
            step.type,
            step.skill ?? null,
            step.skill ? (input.skillVersions[step.skill] ?? '1.0.0') : null,
            initialStatus,
            input.selectedModel,
            ts,
            ts,
          );
      }
    });

    return {
      run: this.getWorkflowRun(runId, input.projectId)!,
      steps: this.listWorkflowSteps(runId, input.projectId),
    };
  }

  getWorkflowRun(runId: string, projectId: string): WorkflowRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM workflow_runs WHERE id = ? AND project_id = ?')
      .get(runId, projectId);
    return row ? this.mapWorkflowRun(row) : null;
  }

  getLatestWorkflowRun(projectId: string): WorkflowRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM workflow_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(projectId);
    return row ? this.mapWorkflowRun(row) : null;
  }

  listWorkflowRuns(projectId: string): WorkflowRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM workflow_runs WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId);
    return rows.map((r) => this.mapWorkflowRun(r));
  }

  updateWorkflowRunStatus(
    runId: string,
    projectId: string,
    status: WorkflowRunStatus,
    selectedModel?: string | null,
  ): void {
    const ts = nowIso();
    if (selectedModel !== undefined) {
      this.db
        .prepare(
          'UPDATE workflow_runs SET status = ?, selected_model = ?, updated_at = ? WHERE id = ? AND project_id = ?',
        )
        .run(status, selectedModel, ts, runId, projectId);
    } else {
      this.db
        .prepare(
          'UPDATE workflow_runs SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?',
        )
        .run(status, ts, runId, projectId);
    }
  }

  listWorkflowSteps(runId: string, projectId: string): WorkflowStepRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM workflow_steps WHERE run_id = ? AND project_id = ? ORDER BY rowid ASC')
      .all(runId, projectId);
    return rows.map((r) => this.mapWorkflowStep(r));
  }

  getWorkflowStep(runId: string, projectId: string, stepId: string): WorkflowStepRecord | null {
    const row = this.db
      .prepare('SELECT * FROM workflow_steps WHERE run_id = ? AND project_id = ? AND step_id = ?')
      .get(runId, projectId, stepId);
    return row ? this.mapWorkflowStep(row) : null;
  }

  beginStepAttempt(input: {
    runId: string;
    projectId: string;
    stepId: string;
    modelId: string | null;
    isRetry?: boolean;
  }): StepAttemptRecord {
    const step = this.getWorkflowStep(input.runId, input.projectId, input.stepId);
    if (!step) {
      throw new Error(`Workflow step "${input.stepId}" not found in run "${input.runId}"`);
    }
    const nextAttempt = step.attemptCount + 1;
    const attemptId = newId('att');
    const ts = nowIso();
    const stepStatus: WorkflowStepStatus = input.isRetry ? 'retrying' : 'running';

    runInTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE workflow_steps SET status = ?, attempt_count = ?, model_id = ?, error_message = NULL, error_category = NULL, updated_at = ?
           WHERE id = ? AND project_id = ?`,
        )
        .run(stepStatus, nextAttempt, input.modelId, ts, step.id, input.projectId);

      if (input.isRetry) {
        this.db
          .prepare(`UPDATE workflow_steps SET status = 'running', updated_at = ? WHERE id = ?`)
          .run(ts, step.id);
      }

      this.db
        .prepare(
          `INSERT INTO step_attempts (id, workflow_step_row_id, run_id, project_id, step_id, attempt_number, status, model_id, started_at)
           VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
        )
        .run(
          attemptId,
          step.id,
          input.runId,
          input.projectId,
          input.stepId,
          nextAttempt,
          input.modelId,
          ts,
        );
    });

    return {
      id: attemptId,
      workflowStepRowId: step.id,
      runId: input.runId,
      projectId: input.projectId,
      stepId: input.stepId,
      attemptNumber: nextAttempt,
      status: 'running',
      modelId: input.modelId,
      startedAt: ts,
      finishedAt: null,
      errorMessage: null,
      outputSummary: null,
    };
  }

  finishStepAttempt(input: {
    attemptId: string;
    runId: string;
    projectId: string;
    stepId: string;
    status: WorkflowStepStatus;
    outputSummary?: string | null;
    outputArtifacts?: string[];
    errorMessage?: string | null;
    errorCategory?: 'model_failure' | 'tool_failure' | 'validation_failure' | 'user_rejection' | null;
  }): void {
    const ts = nowIso();
    const safeError = input.errorMessage ? redactSecrets(input.errorMessage) : null;
    const safeSummary = input.outputSummary ? redactSecrets(input.outputSummary) : null;

    runInTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE workflow_steps
           SET status = ?, output_summary = COALESCE(?, output_summary),
               output_artifacts_json = COALESCE(?, output_artifacts_json),
               error_message = ?, error_category = ?, updated_at = ?
           WHERE run_id = ? AND project_id = ? AND step_id = ?`,
        )
        .run(
          input.status,
          safeSummary,
          input.outputArtifacts ? JSON.stringify(input.outputArtifacts) : null,
          safeError,
          input.errorCategory ?? null,
          ts,
          input.runId,
          input.projectId,
          input.stepId,
        );

      this.db
        .prepare(
          `UPDATE step_attempts SET status = ?, finished_at = ?, error_message = ?, output_summary = ? WHERE id = ?`,
        )
        .run(input.status, ts, safeError, safeSummary, input.attemptId);
    });
  }

  setStepStatus(
    runId: string,
    projectId: string,
    stepId: string,
    status: WorkflowStepStatus,
    extra?: {
      outputSummary?: string | null;
      outputArtifacts?: string[];
      errorMessage?: string | null;
      errorCategory?: 'model_failure' | 'tool_failure' | 'validation_failure' | 'user_rejection' | null;
    },
  ): void {
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE workflow_steps
         SET status = ?,
             output_summary = COALESCE(?, output_summary),
             output_artifacts_json = COALESCE(?, output_artifacts_json),
             error_message = ?,
             error_category = ?,
             updated_at = ?
         WHERE run_id = ? AND project_id = ? AND step_id = ?`,
      )
      .run(
        status,
        extra?.outputSummary ? redactSecrets(extra.outputSummary) : null,
        extra?.outputArtifacts ? JSON.stringify(extra.outputArtifacts) : null,
        extra?.errorMessage ? redactSecrets(extra.errorMessage) : null,
        extra?.errorCategory ?? null,
        ts,
        runId,
        projectId,
        stepId,
      );
  }

  listStepAttempts(runId: string, projectId: string, stepId?: string): StepAttemptRecord[] {
    const rows = stepId
      ? this.db
          .prepare(
            'SELECT * FROM step_attempts WHERE run_id = ? AND project_id = ? AND step_id = ? ORDER BY attempt_number ASC',
          )
          .all(runId, projectId, stepId)
      : this.db
          .prepare(
            'SELECT * FROM step_attempts WHERE run_id = ? AND project_id = ? ORDER BY started_at ASC',
          )
          .all(runId, projectId);
    return rows.map((r) => ({
      id: String(r.id),
      workflowStepRowId: String(r.workflow_step_row_id),
      runId: String(r.run_id),
      projectId: String(r.project_id),
      stepId: String(r.step_id),
      attemptNumber: Number(r.attempt_number),
      status: r.status as WorkflowStepStatus,
      modelId: r.model_id ? String(r.model_id) : null,
      startedAt: String(r.started_at),
      finishedAt: r.finished_at ? String(r.finished_at) : null,
      errorMessage: r.error_message ? String(r.error_message) : null,
      outputSummary: r.output_summary ? String(r.output_summary) : null,
    }));
  }

  private mapWorkflowRun(row: Record<string, unknown>): WorkflowRunRecord {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      packageName: row.package_name ? String(row.package_name) : 'proposal',
      workflowName: String(row.workflow_name),
      workflowVersion: String(row.workflow_version),
      status: row.status as WorkflowRunStatus,
      selectedModel: row.selected_model ? String(row.selected_model) : null,
      inputSnapshotJson: String(row.input_snapshot_json ?? '{}'),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapWorkflowStep(row: Record<string, unknown>): WorkflowStepRecord {
    return {
      id: String(row.id),
      runId: String(row.run_id),
      projectId: String(row.project_id),
      stepId: String(row.step_id),
      name: String(row.name),
      stepType: row.step_type as 'skill' | 'approval_gate' | 'tool',
      skillName: row.skill_name ? String(row.skill_name) : null,
      skillVersion: row.skill_version ? String(row.skill_version) : null,
      status: row.status as WorkflowStepStatus,
      attemptCount: Number(row.attempt_count ?? 0),
      modelId: row.model_id ? String(row.model_id) : null,
      outputSummary: row.output_summary ? String(row.output_summary) : null,
      outputArtifactsJson: String(row.output_artifacts_json ?? '[]'),
      errorMessage: row.error_message ? String(row.error_message) : null,
      errorCategory: row.error_category
        ? (String(row.error_category) as WorkflowStepRecord['errorCategory'])
        : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // --- Artifacts & Approvals ---

  recordArtifact(input: {
    projectId: string;
    runId?: string | null;
    stepId?: string | null;
    relativePath: string;
    stagingPath?: string | null;
    status: ArtifactRecord['status'];
    content: string | Buffer;
    mimeType?: string;
  }): ArtifactRecord {
    const id = newId('art');
    const ts = nowIso();
    const contentHash = crypto.createHash('sha256').update(input.content).digest('hex');
    const mimeType = input.mimeType ?? 'text/plain';

    this.db
      .prepare(
        `INSERT INTO artifacts (id, project_id, run_id, step_id, relative_path, staging_path, status, content_hash, mime_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.runId ?? null,
        input.stepId ?? null,
        input.relativePath,
        input.stagingPath ?? null,
        input.status,
        contentHash,
        mimeType,
        ts,
        ts,
      );

    return {
      id,
      projectId: input.projectId,
      runId: input.runId ?? null,
      stepId: input.stepId ?? null,
      relativePath: input.relativePath,
      stagingPath: input.stagingPath ?? null,
      status: input.status,
      contentHash,
      mimeType,
      createdAt: ts,
      updatedAt: ts,
    };
  }

  updateArtifactStatus(
    projectId: string,
    relativePath: string,
    status: ArtifactRecord['status'],
    runId?: string | null,
  ): void {
    const ts = nowIso();
    if (runId) {
      this.db
        .prepare(
          `UPDATE artifacts SET status = ?, updated_at = ? WHERE project_id = ? AND relative_path = ? AND run_id = ?`,
        )
        .run(status, ts, projectId, relativePath, runId);
    } else {
      this.db
        .prepare(`UPDATE artifacts SET status = ?, updated_at = ? WHERE project_id = ? AND relative_path = ?`)
        .run(status, ts, projectId, relativePath);
    }
  }

  listArtifacts(projectId: string): ArtifactRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM artifacts WHERE project_id = ? ORDER BY updated_at DESC')
      .all(projectId);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      runId: r.run_id ? String(r.run_id) : null,
      stepId: r.step_id ? String(r.step_id) : null,
      relativePath: String(r.relative_path),
      stagingPath: r.staging_path ? String(r.staging_path) : null,
      status: r.status as ArtifactRecord['status'],
      contentHash: String(r.content_hash),
      mimeType: String(r.mime_type),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  createApproval(input: {
    projectId: string;
    runId?: string | null;
    stepId?: string | null;
    actionType: ApprovalRecord['actionType'];
    description: string;
    reason: string;
    targetPath: string;
    stagingPath?: string | null;
    diffPreview: string;
  }): ApprovalRecord {
    const id = newId('apr');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO approvals (id, project_id, run_id, step_id, action_type, description, reason, target_path, staging_path, diff_preview, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        id,
        input.projectId,
        input.runId ?? null,
        input.stepId ?? null,
        input.actionType,
        input.description,
        input.reason,
        input.targetPath,
        input.stagingPath ?? null,
        redactSecrets(input.diffPreview),
        ts,
      );
    return this.getApprovalById(id, input.projectId)!;
  }

  getApprovalById(approvalId: string, projectId: string): ApprovalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM approvals WHERE id = ? AND project_id = ?')
      .get(approvalId, projectId);
    return row ? this.mapApproval(row) : null;
  }

  listApprovals(projectId: string, status?: ApprovalStatus): ApprovalRecord[] {
    const rows = status
      ? this.db
          .prepare(
            'SELECT * FROM approvals WHERE project_id = ? AND status = ? ORDER BY created_at DESC',
          )
          .all(projectId, status)
      : this.db
          .prepare('SELECT * FROM approvals WHERE project_id = ? ORDER BY created_at DESC')
          .all(projectId);
    return rows.map((r) => this.mapApproval(r));
  }

  decideApproval(
    approvalId: string,
    projectId: string,
    status: Exclude<ApprovalStatus, 'pending'>,
    rationale?: string | null,
  ): ApprovalRecord {
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE approvals SET status = ?, decision_rationale = ?, decided_at = ? WHERE id = ? AND project_id = ?`,
      )
      .run(status, rationale ?? null, ts, approvalId, projectId);
    return this.getApprovalById(approvalId, projectId)!;
  }

  private mapApproval(row: Record<string, unknown>): ApprovalRecord {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      runId: row.run_id ? String(row.run_id) : null,
      stepId: row.step_id ? String(row.step_id) : null,
      actionType: row.action_type as ApprovalRecord['actionType'],
      description: String(row.description),
      reason: String(row.reason),
      targetPath: String(row.target_path),
      stagingPath: row.staging_path ? String(row.staging_path) : null,
      diffPreview: String(row.diff_preview),
      status: row.status as ApprovalStatus,
      decisionRationale: row.decision_rationale ? String(row.decision_rationale) : null,
      decidedAt: row.decided_at ? String(row.decided_at) : null,
      createdAt: String(row.created_at),
    };
  }

  // --- Tool Executions, Model Selections, Audit Events ---

  recordToolExecution(input: {
    projectId: string;
    runId?: string | null;
    stepId?: string | null;
    toolName: string;
    inputSummary: string;
    outputSummary?: string | null;
    status: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO tool_executions (id, project_id, run_id, step_id, tool_name, input_summary, output_summary, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId('tlx'),
        input.projectId,
        input.runId ?? null,
        input.stepId ?? null,
        input.toolName,
        redactSecrets(input.inputSummary),
        input.outputSummary ? redactSecrets(input.outputSummary) : null,
        input.status,
        nowIso(),
      );
  }

  recordModelSelection(input: {
    projectId: string;
    scope: string;
    modelId: string;
    sourcePrecedence: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO model_selections (id, project_id, scope, model_id, source_precedence, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(newId('mdl'), input.projectId, input.scope, input.modelId, input.sourcePrecedence, nowIso());
  }

  recordAuditEvent(input: {
    projectId: string | null;
    eventType: string;
    actor: string;
    summary: string;
    metadata?: Record<string, unknown>;
  }): AuditEventRecord {
    const id = newId('aud');
    const ts = nowIso();
    const safeSummary = redactSecrets(input.summary);
    const safeMetadata = redactSecrets(JSON.stringify(input.metadata ?? {}));
    this.db
      .prepare(
        `INSERT INTO audit_events (id, project_id, event_type, actor, summary, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.projectId, input.eventType, input.actor, safeSummary, safeMetadata, ts);
    return {
      id,
      projectId: input.projectId,
      eventType: input.eventType,
      actor: input.actor,
      summary: safeSummary,
      metadataJson: safeMetadata,
      createdAt: ts,
    };
  }

  listAuditEvents(projectId: string | null, limit = 100): AuditEventRecord[] {
    const rows = projectId
      ? this.db
          .prepare('SELECT * FROM audit_events WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(projectId, limit)
      : this.db
          .prepare('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT ?')
          .all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      eventType: String(r.event_type),
      actor: String(r.actor),
      summary: String(r.summary),
      metadataJson: String(r.metadata_json ?? '{}'),
      createdAt: String(r.created_at),
    }));
  }

  recordKnowledgeItem(input: {
    projectId: string;
    title: string;
    relativePath: string;
    provenance: string;
    status: 'proposed' | 'approved' | 'superseded';
    rationale: string;
  }): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO knowledge_items (id, project_id, title, relative_path, provenance, status, rationale, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId('knw'),
        input.projectId,
        input.title,
        input.relativePath,
        input.provenance,
        input.status,
        input.rationale,
        ts,
        ts,
      );
  }
}
